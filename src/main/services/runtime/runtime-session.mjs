import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { isProductId } from "../../../shared/package-contract.mjs";
import { packagePermissions } from "../packages/package-permissions.mjs";
import { isProductRunAction } from "../../../shared/product-run-contract.mjs";
import { connectProductEventStream, ProductEventStreamError } from "./product-event-stream.mjs";
import { boundedJSON, encodePackageDirectory, PRODUCT_RUN_BODY_LIMIT } from "./product-run-http.mjs";
import { isProductCursor, validReportQuery } from "./product-run-view.mjs";

async function connectionFile() {
  const { LOCALAPPDATA, XDG_RUNTIME_DIR, XDG_CONFIG_HOME } = process.env;
  if (process.platform === "win32") {
    if (!LOCALAPPDATA || !path.isAbsolute(LOCALAPPDATA)) throw new Error("Local AppData is unavailable.");
    return path.join(LOCALAPPDATA, "A2MaTeX", "Runtime", "runtime-connection.json");
  }
  if (XDG_RUNTIME_DIR && path.isAbsolute(XDG_RUNTIME_DIR) &&
      (await stat(XDG_RUNTIME_DIR).catch(() => null))?.isDirectory()) {
    return path.join(XDG_RUNTIME_DIR, "a2matex", "runtime-connection.json");
  }
  const config = XDG_CONFIG_HOME && path.isAbsolute(XDG_CONFIG_HOME)
    ? XDG_CONFIG_HOME : path.join(homedir(), ".config");
  return path.join(config, "a2matex", "runtime", "runtime-connection.json");
}

async function standaloneConnection() {
  try {
    const { apiBaseUrl, sessionToken } = JSON.parse(await readFile(await connectionFile(), "utf8"));
    return { apiBaseUrl, sessionToken };
  } catch {
    throw new Error("Start the local Runtime to inspect installed packages and read Android devices.");
  }
}

export class RuntimeReadinessError extends Error {
  constructor(code, status) {
    super("Could not confirm Runtime readiness.");
    this.code = code;
    this.status = status;
  }
}

export function createRuntimeSession({ readConnection = standaloneConnection, productEventTimeouts } = {}) {
  let session;
  let latestConnection;
  let productStream;
  let generation = 0;

  async function readSession() {
    const { apiBaseUrl, sessionToken, generation: childGeneration, closed } = await readConnection();
    const url = new URL(apiBaseUrl);
    const loopback = /^127\.(\d+\.){2}\d+$/.test(url.hostname) || url.hostname === "[::1]";
    if (url.protocol !== "http:" || !loopback ||
        url.pathname !== "/api/v1" || url.username || url.password || url.search || url.hash ||
        typeof sessionToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(sessionToken)) {
      throw new Error("Invalid Runtime connection information.");
    }
    if (closed?.aborted) throw new RuntimeReadinessError("RUNTIME_SESSION_CHANGED");
    if (!latestConnection || latestConnection.apiBaseUrl !== url.href || latestConnection.sessionToken !== sessionToken ||
        latestConnection.childGeneration !== childGeneration) {
      if (productStream?.connection) {
        productStream.controller.abort(new ProductEventStreamError("RUNTIME_SESSION_CHANGED"));
      }
      latestConnection = { apiBaseUrl: url.href, sessionToken, childGeneration, closed, generation: ++generation };
    }
    return latestConnection;
  }

  function getSession() {
    if (readConnection !== standaloneConnection) return readSession();
    session ??= readSession().catch(error => {
      session = undefined;
      throw error;
    });
    return session;
  }

  async function send(pending, route, options, timeoutMs) {
    const { apiBaseUrl, sessionToken, generation, closed } = await pending;
    if (closed?.aborted) return { response: null, data: null, generation };
    const signals = [AbortSignal.timeout(timeoutMs)];
    if (options.signal) signals.push(options.signal);
    if (closed) signals.push(closed);
    const response = await fetch(apiBaseUrl + route, {
      ...options,
      redirect: "error",
      signal: AbortSignal.any(signals),
      headers: {
        ...options.headers,
        Authorization: "Bearer " + sessionToken,
      },
    }).catch(() => null);
    if ((!response || response.status === 401) && !options.signal?.aborted && session === pending) session = undefined;
    if (response?.status === 401) {
      await response.body?.cancel().catch(() => {});
      return { response, data: null, generation };
    }
    const data = await response?.json().catch(() => null);
    return closed?.aborted ? { response: null, data: null, generation } : { response, data, generation };
  }

  async function request(route, options = {}, { timeoutMs = 5000, retryTransport = true } = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await send(getSession(), route, options, timeoutMs);
      if (result.response && result.response.status !== 401) return result;
      if (!result.response && !retryTransport) break;
    }
    throw new Error("Could not connect to or authenticate the local Runtime.");
  }

  async function probe(connection, signal) {
    const { response, data, generation } = await send(connection, "/runtime-info", { method: "GET", signal }, 5000);
    const status = response?.status;
    if (status === 401 || connection.closed?.aborted || latestConnection !== connection) {
      throw new RuntimeReadinessError("RUNTIME_SESSION_CHANGED", status === 401 ? status : undefined);
    }
    if (status !== 200) throw new RuntimeReadinessError("RUNTIME_UNAVAILABLE", status);
    const { runtimeVersion, runtimeIrFormatVersions } = data ?? {};
    if (typeof runtimeVersion !== "string" || runtimeVersion.length === 0 ||
        !Array.isArray(runtimeIrFormatVersions) || runtimeIrFormatVersions.length === 0 ||
        !runtimeIrFormatVersions.every((version) => Number.isSafeInteger(version) && version > 0)) {
      throw new RuntimeReadinessError("INVALID_RUNTIME_RESPONSE", status);
    }
    return { generation, runtimeVersion, runtimeIrFormatVersions };
  }

  async function readProduct(route, { expectedGeneration, signal } = {}) {
    const connection = await readSession();
    if (expectedGeneration !== undefined && expectedGeneration !== connection.generation) {
      throw new RuntimeReadinessError("RUNTIME_SESSION_CHANGED");
    }
    await probe(connection, signal);
    const result = await send(connection, route, { method: "GET", signal }, 5000);
    if (result.response?.status === 401 || connection.closed?.aborted || latestConnection !== connection) {
      throw new RuntimeReadinessError("RUNTIME_SESSION_CHANGED", result.response?.status === 401 ? 401 : undefined);
    }
    return result;
  }

  async function inspectPackage(root, packageRef, launcherVersion) {
    const { response, data } = await request("/product-packages/input-schema", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-A2MaTeX-Package-Directory": encodePackageDirectory(root),
      },
      body: JSON.stringify({ packageRef, launcherVersion }),
    });
    
    if (!response.ok) {
      if (data?.error?.code === "RUNTIME_INCOMPATIBLE") {
        throw new Error("This package requires a compatible Runtime and Launcher version.");
      }
      throw new Error("Runtime could not inspect this package (HTTP " + response.status + ").");
    }
    if (!data?.package || data.inputSchema?.type !== "object") {
      throw new Error("Runtime returned invalid package schema data.");
    }
    return { ...data, requiredCapabilities: await packagePermissions(data, root, packageRef) };
  }

  async function readDevices(pendingResponse) {
    const { response, data } = await pendingResponse;
    if (!response.ok) {
      throw new Error("Runtime could not read Android devices (HTTP " + response.status + ").");
    }
    if (!Array.isArray(data?.devices)) {
      throw new Error("Runtime returned an invalid Android device list.");
    }
    return data.devices.map((device) => {
      if (typeof device?.adbSerial !== "string" || !device.adbSerial ||
          !["READY", "UNAVAILABLE"].includes(device.status)) {
        throw new Error("Runtime returned an invalid Android device.");
      }
      return { id: device.adbSerial, usable: device.status === "READY" };
    });
  }

  async function openProductRun(root, signal) {
    const headers = {
      "Content-Type": "application/json",
      "X-A2MaTeX-Package-Directory": encodePackageDirectory(root),
    };
    const connection = await readSession();
    await probe(connection, signal);
    // Both writes stay bound to this Runtime process. An interrupted start may
    // have committed and must be reconciled before another intent is sent.
    return {
      generation: connection.generation,
      async verifyReady(signal) {
        if (connection.closed?.aborted || (await readSession()).generation !== connection.generation) {
          throw new RuntimeReadinessError("RUNTIME_SESSION_CHANGED");
        }
        await probe(connection, signal);
      },
      prepare: (body, signal) => send(connection, "/product-sessions", {
        method: "POST", headers, body: boundedJSON(body, 4096), signal,
      }, 15_000),
      start: (body) => send(connection, "/product-runs", {
        method: "POST", headers, body: boundedJSON(body, PRODUCT_RUN_BODY_LIMIT),
      }, 30_000),
    };
  }

  async function openProductRunAction(runGroupId, expectedGeneration, signal) {
    if (!isProductId(runGroupId)) throw new Error("Invalid run group ID.");
    const connection = await readSession();
    if (connection.generation !== expectedGeneration) throw new RuntimeReadinessError("RUNTIME_SESSION_CHANGED");
    await probe(connection, signal);
    return async (action) => {
      if (!isProductRunAction(action)) throw new Error("Invalid Product action.");
      const result = await send(connection, "/product-runs/" + runGroupId + "/actions", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }), signal,
      }, 5000);
      return latestConnection === connection ? result : { response: null, data: null };
    };
  }

  async function renewProductRunAuthorization(runGroupId, expectedGeneration, request, signal, canSubmit) {
    if (!isProductId(runGroupId)) throw new Error("Invalid run group ID.");
    const connection = await readSession();
    if (connection.generation !== expectedGeneration) throw new RuntimeReadinessError("RUNTIME_SESSION_CHANGED");
    await probe(connection, signal);
    if (canSubmit && !canSubmit()) throw new RuntimeReadinessError("AUTHORIZATION_EXPIRED");
    const result = await send(connection, "/product-runs/" + runGroupId + "/authorization/renew", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: boundedJSON(request, 32 * 1024), signal,
    }, 5000);
    if (latestConnection !== connection || connection.closed?.aborted) throw new RuntimeReadinessError("RUNTIME_SESSION_CHANGED");
    return result;
  }

  async function openProductEventStream({ after, expectedGeneration, signal } = {}) {
    if (after !== undefined && !isProductCursor(after)) throw new ProductEventStreamError("INVALID_EVENT_CURSOR");
    if (productStream) throw new ProductEventStreamError("EVENT_STREAM_ALREADY_OPEN");

    const controller = new AbortController();
    const stream = { controller };
    const detach = [];
    productStream = stream;
    controller.signal.addEventListener("abort", () => {
      for (const remove of detach) remove();
      if (productStream === stream) productStream = undefined;
    }, { once: true });

    function watch(source, code) {
      if (!source) return;
      const abort = () => controller.abort(new ProductEventStreamError(code));
      if (source.aborted) abort();
      else {
        source.addEventListener("abort", abort, { once: true });
        detach.push(() => source.removeEventListener("abort", abort));
      }
    }

    try {
      watch(signal, "EVENT_STREAM_CLOSED");
      controller.signal.throwIfAborted();
      const connection = await readSession();
      controller.signal.throwIfAborted();
      if (expectedGeneration !== undefined && connection.generation !== expectedGeneration) {
        throw new ProductEventStreamError("RUNTIME_SESSION_CHANGED");
      }
      stream.connection = connection;
      watch(connection.closed, "RUNTIME_SESSION_CHANGED");
      await probe(connection, controller.signal);
      controller.signal.throwIfAborted();
      return await connectProductEventStream(connection, after, controller, productEventTimeouts);
    } catch (error) {
      const known = error instanceof ProductEventStreamError || error instanceof RuntimeReadinessError;
      const failure = controller.signal.aborted ? controller.signal.reason : known ? error : new ProductEventStreamError("PRODUCT_EVENTS_UNAVAILABLE");
      controller.abort();
      throw failure;
    }
  }

  return {
    inspectPackage,
    openProductRun,
    openProductRunAction,
    renewProductRunAuthorization,
    openProductEventStream,
    async readRuntimeInfo(signal) {
      return probe(await readSession(), signal);
    },
    readActiveProductRun: (options) => readProduct("/product-runs/active", options),
    readProductRun(runGroupId, options) {
      if (!isProductId(runGroupId)) throw new Error("Invalid run group ID.");
      return readProduct("/product-runs/" + runGroupId, options);
    },
    readProductReports(runGroupId, options = {}) {
      if (!isProductId(runGroupId) || !validReportQuery(options)) throw new Error("Invalid report query.");
      const { limit = 20, afterOrdinal } = options;
      const query = new URLSearchParams({ limit: String(limit) });
      if (afterOrdinal !== undefined) query.set("afterOrdinal", String(afterOrdinal));
      return readProduct("/product-runs/" + runGroupId + "/reports?" + query, options);
    },
    readProductAuthorization(runGroupId, options) {
      if (!isProductId(runGroupId)) throw new Error("Invalid run group ID.");
      return readProduct("/product-runs/" + runGroupId + "/authorization", options);
    },
    getDevices: () => readDevices(request("/devices", { method: "GET" })),
    refreshDevices: () => readDevices(request("/devices/refresh", { method: "POST" }, {
      // A refresh can spend up to 20 seconds in Runtime. A lost response may
      // come from a completed scan, so only retry on explicit auth rejection.
      timeoutMs: 25_000,
      retryTransport: false,
    })),
  };
}

export let runtimeSession = createRuntimeSession();

export function useManagedRuntimeConnection(readConnection) {
  runtimeSession = createRuntimeSession({ readConnection });
}
