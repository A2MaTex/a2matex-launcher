import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { isProductId } from "../../../shared/package-contract.mjs";
import { boundedJSON, encodePackageDirectory, PRODUCT_RUN_BODY_LIMIT } from "./product-run-http.mjs";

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
    return JSON.parse(await readFile(await connectionFile(), "utf8"));
  } catch {
    throw new Error("Start the local Runtime to inspect installed packages and read Android devices.");
  }
}

export function createRuntimeSession({ readConnection = standaloneConnection } = {}) {
  let session;

  async function readSession() {
    const { apiBaseUrl, sessionToken } = await readConnection();
    const url = new URL(apiBaseUrl);
    const loopback = /^127\.(\d+\.){2}\d+$/.test(url.hostname) || url.hostname === "[::1]";
    if (url.protocol !== "http:" || !loopback ||
        url.pathname !== "/api/v1" || url.username || url.password || url.search || url.hash ||
        !/^[A-Za-z0-9_-]{43}$/.test(sessionToken ?? "")) {
      throw new Error("Invalid Runtime connection information.");
    }
    return { apiBaseUrl: url.href, sessionToken };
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
    const { apiBaseUrl, sessionToken } = await pending;
    const response = await fetch(apiBaseUrl + route, {
      ...options,
      redirect: "error",
      signal: options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs),
      headers: {
        ...options.headers,
        Authorization: "Bearer " + sessionToken,
      },
    }).catch(() => null);
    if ((!response || response.status === 401) && !options.signal?.aborted && session === pending) session = undefined;
    if (response?.status === 401) {
      await response.body?.cancel().catch(() => {});
      return { response, data: null };
    }
    const data = await response?.json().catch(() => null);
    return { response, data };
  }

  async function request(route, options = {}, { timeoutMs = 5000, retryTransport = true } = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await send(getSession(), route, options, timeoutMs);
      if (result.response && result.response.status !== 401) return result;
      if (!result.response && !retryTransport) break;
    }
    throw new Error("Could not connect to or authenticate the local Runtime.");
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
    return data;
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

  async function openProductRun(root) {
    const headers = {
      "Content-Type": "application/json",
      "X-A2MaTeX-Package-Directory": encodePackageDirectory(root),
    };
    const pending = getSession();
    await pending;
    // Both writes stay bound to this Runtime process. An interrupted start may
    // have committed and must be reconciled before another intent is sent.
    return {
      prepare: (body, signal) => send(pending, "/product-sessions", {
        method: "POST", headers, body: boundedJSON(body, 4096), signal,
      }, 15_000),
      start: (body) => send(pending, "/product-runs", {
        method: "POST", headers, body: boundedJSON(body, PRODUCT_RUN_BODY_LIMIT),
      }, 30_000),
    };
  }

  return {
    inspectPackage,
    openProductRun,
    readProductRun(runGroupId) {
      if (!isProductId(runGroupId)) throw new Error("Invalid run group ID.");
      return request("/product-runs/" + runGroupId);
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
