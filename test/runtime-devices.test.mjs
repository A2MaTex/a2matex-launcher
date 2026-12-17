import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { createRuntimeSession } from "../src/main/services/runtime/runtime-session.mjs";
import { createProductRunService } from "../src/main/services/runtime/product-run-service.mjs";
import { encodePackageDirectory } from "../src/main/services/runtime/product-run-http.mjs";
import { parseProductAuthorization, parseProductSnapshot } from "../src/main/services/runtime/product-run-view.mjs";
import { useDeviceInventory } from "../src/renderer/src/features/tools/device-inventory.mjs";

const apiBaseUrl = "http://127.0.0.1:6810/api/v1";

async function useConnectionFile(t) {
  const tempDirectory = path.resolve(tmpdir());
  const root = await mkdtemp(path.join(tempDirectory, "launcher-runtime-"));
  assert.equal(path.dirname(path.resolve(root)), tempDirectory);
  const variable = process.platform === "win32" ? "LOCALAPPDATA" : "XDG_RUNTIME_DIR";
  const previous = process.env[variable];
  process.env[variable] = root;
  t.after(async () => {
    if (previous === undefined) delete process.env[variable];
    else process.env[variable] = previous;
    await rm(root, { recursive: true, force: true });
  });

  const directory = process.platform === "win32"
    ? path.join(root, "A2MaTeX", "Runtime") : path.join(root, "a2matex");
  await mkdir(directory, { recursive: true });
  return (sessionToken) => writeFile(
    path.join(directory, "runtime-connection.json"),
    JSON.stringify({ apiBaseUrl, sessionToken }),
  );
}

test("device requests share Runtime auth with schema inspection and send no body", async (t) => {
  const writeConnection = await useConnectionFile(t);
  const initialToken = "a".repeat(43);
  const nextToken = "b".repeat(43);
  await writeConnection(initialToken);

  const schema = { package: {}, inputSchema: { type: "object" }, requiredCapabilities: ["android.device.control"] };
  const requests = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith("/input-schema")) return Response.json(schema);
    if (options.method === "POST" && options.headers.Authorization === "Bearer " + initialToken) {
      return new Response(null, { status: 401 });
    }
    return Response.json({ devices: [
      { adbSerial: "emulator-5554", status: "READY" },
      { adbSerial: "192.0.2.10:5555", status: "UNAVAILABLE" },
    ] });
  });

  const runtime = createRuntimeSession();
  const expected = [{ id: "emulator-5554", usable: true }, { id: "192.0.2.10:5555", usable: false }];
  assert.deepEqual(await runtime.getDevices(), expected);
  await writeConnection(nextToken);
  assert.deepEqual(await runtime.inspectPackage("package root", "product/package.a2m", "1.0.0"), schema);
  assert.deepEqual(await runtime.refreshDevices(), expected);

  const [getDevices, inspect, ...refreshes] = requests.mock.calls;
  const [schemaUrl, schemaRequest] = inspect.arguments;
  assert.equal(schemaUrl, apiBaseUrl + "/product-packages/input-schema");
  assert.equal(schemaRequest.headers.Authorization, "Bearer " + initialToken);
  assert.equal(schemaRequest.headers["X-A2MaTeX-Package-Directory"], "package%20root");
  assert.deepEqual(JSON.parse(schemaRequest.body), { packageRef: "product/package.a2m", launcherVersion: "1.0.0" });

  assert.deepEqual([getDevices, ...refreshes].map(({ arguments: [url, options] }) => {
    assert.equal(options.body, undefined);
    assert.equal(options.redirect, "error");
    return [url, options.method, options.headers];
  }), [
    [apiBaseUrl + "/devices", "GET", { Authorization: "Bearer " + initialToken }],
    [apiBaseUrl + "/devices/refresh", "POST", { Authorization: "Bearer " + initialToken }],
    [apiBaseUrl + "/devices/refresh", "POST", { Authorization: "Bearer " + nextToken }],
  ]);
});

test("package inspection distinguishes no required permissions from an older Runtime", async (t) => {
  await (await useConnectionFile(t))("a".repeat(43));
  const schema = { package: {}, inputSchema: { type: "object" } };
  const response = t.mock.method(globalThis, "fetch", async () => Response.json(schema));
  const runtime = createRuntimeSession();
  const inspect = () => runtime.inspectPackage("package root", "product/package.a2m", "1.0.0");
  await assert.rejects(inspect, /Update Runtime/);
  response.mock.mockImplementation(async () => Response.json({ ...schema, requiredCapabilities: [] }));
  assert.deepEqual((await inspect()).requiredCapabilities, []);
  response.mock.mockImplementation(async () => Response.json({ ...schema, requiredCapabilities: null }));
  await assert.rejects(inspect, /invalid tool permissions/);
  const requirements = { capabilities: ["network.http.request"], network: { } };
  response.mock.mockImplementation(async () => Response.json({ ...schema, requirements }));
  assert.deepEqual(await inspect(), { ...schema, requirements, requiredCapabilities: requirements.capabilities });
  response.mock.mockImplementation(async () => Response.json({ ...schema, requirements, requiredCapabilities: [] }));
  await assert.rejects(inspect, /conflicting tool permissions/);
  response.mock.mockImplementation(async () => Response.json({ ...schema, requirements: { capabilities: ["bad"] } }));
  await assert.rejects(inspect, /invalid tool permissions/);
});

test("non-network inspection reads permissions only from the archive hashed by Runtime", async (t) => {
  await (await useConnectionFile(t))("a".repeat(43));
  const root = await mkdtemp(path.join(tmpdir(), "launcher-permissions-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const productId = randomUUID();
  const ref = productId + "/package.a2m";
  await mkdir(path.join(root, productId));
  // ZIP containing manifest.json with requiredCapabilities: ["android.device.control"].
  const bytes = Buffer.from("UEsDBBQAAAAIAEJSkV0LnFrbNQAAADMAAAANAAAAbWFuaWZlc3QuanNvbqtWKkotLM0sSk1xTixITMrMySzJTC1WsopWSsxLKcrPTNFLSS3LTE7VS87PKynKz1GKrQUAUEsBAhQAFAAAAAgAQlKRXQucWts1AAAAMwAAAA0AAAAAAAAAAAAAAAAAAAAAAG1hbmlmZXN0Lmpzb25QSwUGAAAAAAEAAQA7AAAAYAAAAAAA", "base64");
  await writeFile(path.join(root, ref), bytes);
  const pkg = { productId, releaseId: randomUUID(), version: "1.0.0", packageHash: createHash("sha256").update(bytes).digest("hex") };
  t.mock.method(globalThis, "fetch", async () => Response.json({ package: pkg, inputSchema: { type: "object" } }));
  const inspect = () => createRuntimeSession().inspectPackage(root, ref, "1.0.0");
  assert.deepEqual((await inspect()).requiredCapabilities, ["android.device.control"]);
  pkg.packageHash = "0".repeat(64);
  await assert.rejects(inspect, /Could not verify tool permissions/);
});

test("a device refresh is sent once when its response is lost", async (t) => {
  const writeConnection = await useConnectionFile(t);
  await writeConnection("a".repeat(43));
  const requests = t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fetch failed");
  });
  await assert.rejects(createRuntimeSession().refreshDevices(), /Could not connect/);
  assert.equal(requests.mock.callCount(), 1);
});

test("startup loads once and the picker retains the last snapshot when refresh fails", async (t) => {
  const initial = [{ id: "emulator-5554", usable: true }];
  const updated = [{ id: "emulator-5556", usable: true }];
  const read = t.mock.fn(async () => initial);
  const refresh = t.mock.fn(async () => updated);
  globalThis.window = { a2matexRuntime: { getDevices: read, refreshDevices: refresh } };
  t.after(() => {
    delete globalThis.window;
    useDeviceInventory.setState(useDeviceInventory.getInitialState(), true);
  });

  const state = useDeviceInventory.getState;
  await Promise.all([state().load(), state().load()]);
  await state().load();
  assert.equal(read.mock.callCount(), 1);
  assert.equal(refresh.mock.callCount(), 0);
  assert.deepEqual(state().devices, initial);

  await state().refresh();
  assert.equal(refresh.mock.callCount(), 1);
  assert.deepEqual(state().devices, updated);

  refresh.mock.mockImplementation(async () => { throw new Error("ADB unavailable"); });
  await state().refresh();
  assert.deepEqual(state().devices, updated);
  assert.match(state().deviceError, /Try refreshing/);
  assert.equal(state().scanning, false);
});

const identity = {
  productId: "11111111-1111-4111-8111-111111111111",
  releaseId: "22222222-2222-4222-8222-222222222222",
  version: "1.0.0",
  packageHash: "a".repeat(64),
};
const executionId = "33333333-3333-4333-8333-333333333333";
const runtimeSessionId = "44444444-4444-4444-8444-444444444444";
const leaseFamilyId = "77777777-7777-4777-8777-777777777777";
const runtimeBearer = "r".repeat(43);
const customerBearer = "customer.access.token";
const timestamp = "2026-11-29T12:00:00.000Z";
const leaseExpiry = "2026-11-29T12:01:00.000Z";
const root = "C:\\User's Documents\\tiếng Việt\\products";
const backendUrl = "https://backend.example/custom/api/v3/";
const intent = { package: identity, devices: [
  { adbSerial: "emulator-5554", inputs: { delay: 0 } },
  { adbSerial: "192.0.2.10:5555", inputs: { delay: 500 } },
] };
const spki = Buffer.from("test-public-key");
const thumbprint = createHash("sha256").update(spki).digest("hex");
const keyEnvelope = {
  releaseId: identity.releaseId, algorithm: "RSA-OAEP-SHA256",
  runtimeSessionId, runtimeKeyThumbprint: thumbprint, encryptedKey: "A".repeat(512),
};
const initialClaims = {
  leaseId: "88888888-8888-4888-8888-888888888888", leaseFamilyId, executionId, sequence: 1, runtimeSessionId,
  runtimeKeyThumbprint: thumbprint, productId: identity.productId, releaseId: identity.releaseId, packageHash: identity.packageHash,
  userId: "99999999-9999-4999-8999-999999999999", entitlementId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  issuedAt: Date.parse(timestamp) / 1000 - 30, notBefore: Date.parse(timestamp) / 1000 - 30,
  refreshAfter: Date.parse(timestamp) / 1000, expiresAt: Date.parse(leaseExpiry) / 1000,
};
const compactLease = claims => "e30." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".test-signature";
const authorization = { lease: compactLease(initialClaims), keyEnvelope, serverTime: timestamp };
const authorizationView = {
  executionId, state: "ACTIVE", runtimeSessionId, leaseFamilyId, sequence: 1, refreshAfter: timestamp, expiresAt: leaseExpiry,
};
const runtimeInfo = { runtimeVersion: "0.3.0", runtimeIrFormatVersions: [1] };

test("Product reads probe readiness with the same Runtime generation and local credential", async (t) => {
  let connection = { apiBaseUrl, sessionToken: runtimeBearer, generation: 1 };
  const runtime = createRuntimeSession({ readConnection: async () => connection });
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.method, "GET");
    assert.deepEqual(options.headers, { Authorization: "Bearer " + runtimeBearer });
    assert.equal(options.body, undefined);
    if (url.endsWith("/runtime-info")) return Response.json(runtimeInfo);
    if (url.endsWith("/authorization")) return Response.json(authorizationView);
    return new Response(null, { status: 404 });
  });

  const info = await runtime.readRuntimeInfo();
  assert.deepEqual(info, { ...runtimeInfo, generation: 1 });
  const access = await runtime.openProductRun(root);
  const active = await runtime.readActiveProductRun();
  assert.equal(active.generation, info.generation);
  assert.equal(active.response.status, 404);
  const auth = await runtime.readProductAuthorization(executionId);
  assert.equal(auth.generation, info.generation);
  assert.deepEqual(parseProductAuthorization(auth.data, executionId), authorizationView);

  connection = { ...connection, generation: 2 }; // Same address and credential, different child.
  await assert.rejects(access.verifyReady(), { code: "RUNTIME_SESSION_CHANGED" });
  assert.equal((await runtime.readRuntimeInfo()).generation, 2);
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [url] }) => url.slice(apiBaseUrl.length)), [
    "/runtime-info", "/runtime-info", "/runtime-info", "/product-runs/active", "/runtime-info",
    "/product-runs/" + executionId + "/authorization", "/runtime-info",
  ]);
});

test("Product reads stop on invalid readiness and drop a late response after the child exits", async (t) => {
  const owner = new AbortController();
  const runtime = createRuntimeSession({
    readConnection: async () => ({ apiBaseUrl, sessionToken: runtimeBearer, generation: 1, closed: owner.signal }),
  });
  const unauthorized = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));
  await assert.rejects(runtime.readActiveProductRun(), { code: "RUNTIME_SESSION_CHANGED", status: 401 });
  assert.equal(unauthorized.mock.callCount(), 1);

  unauthorized.mock.mockImplementation(async () => Response.json({ runtimeVersion: "0.3.0" }));
  await assert.rejects(runtime.readActiveProductRun(), { code: "INVALID_RUNTIME_RESPONSE" });
  assert.equal(unauthorized.mock.callCount(), 2);

  unauthorized.mock.mockImplementation(async (url, options) => {
    if (url.endsWith("/runtime-info")) return Response.json(runtimeInfo);
    owner.abort();
    assert.equal(options.signal.aborted, true);
    return Response.json(authorizationView);
  });
  await assert.rejects(runtime.readProductAuthorization(executionId), { code: "RUNTIME_SESSION_CHANGED" });
  assert.equal(unauthorized.mock.callCount(), 4);
});

function productFixture(t, {
  privateStore,
  backend = backendUrl, responseEnvelope = keyEnvelope, prepareStatus = 201, startStatus = 201, startCode = "RUNTIME_BUSY",
  unavailable = false, onAuthorize, onConfirm, onStart, onRead, onProfile, onAction, onEvents,
  onRenewBackend, onRenewRuntime, onAuthorizationRead, onRefresh, stopOwnedRuntime, onProbe, actionPollDelays = [1, 1],
  renewalClock = { now: () => 0, setTimer: () => undefined, clearTimer: () => {} }, initialServerTime = timestamp,
} = {}) {
  const requests = [];
  const probes = [];
  const profiles = [];
  const views = [];
  const rotations = [];
  const sender = {};
  const record = { ...identity, relativeFilePath: "products/" + identity.productId + "/package.a2m" };
  const state = { status: "RUNNING", snapshot: null, cursor: "9007199254740993" };
  let startRequestId;
  let initiallyAttached = false;
  const inspected = t.mock.fn(async () => ({ status: unavailable ? "corrupt" : "valid", record }));
  const runtime = createRuntimeSession();
  if (!onEvents) delete runtime.openProductEventStream;
  const service = createProductRunService({
    store: { inspectInstalled: inspected, productsDirectory: async () => root },
    privateStore,
    runtime,
    backendBaseUrl: backend,
    launcherVersion: "1.4.0",
    requestConfirmation: (owner, id) => {
      if (onConfirm) onConfirm(service, owner, id);
      else service.confirm(owner, id, customerBearer);
    },
    notifyView: (owner, id, view) => views.push({ owner, id, view }),
    notifyCredentials: (owner, previous, credentials) => rotations.push({ owner, previous, credentials }),
    stopOwnedRuntime,
    renewalClock,
    actionPollDelays,
    observationOptions: { retryDelays: [1, 1], refreshDelay: 2_000 },
  });
  if (onEvents) t.after(() => service.clearCustomerSession(sender));
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (String(url).endsWith("/profiles/me")) {
      profiles.push({ url: String(url), ...options });
      const response = await onProfile?.(options);
      if (response) return response;
      const id = options.headers.Authorization === "Bearer different.token" ? identity.releaseId : identity.productId;
      return Response.json({ data: { id, email: "private@example.test" } });
    }
    if (String(url).endsWith("/runtime-info")) {
      probes.push({ beforeRequest: requests.length, authorization: options.headers.Authorization });
      await onProbe?.();
      return Response.json(runtimeInfo);
    }
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url: String(url), headers: options.headers, method: options.method ?? "GET",
      body, redirect: options.redirect });
    if (String(url).endsWith("/authorization/renew")) return onRenewRuntime(body, state, options.signal);
    if (String(url).endsWith("/renew")) return onRenewBackend(body, state, options.signal, options.headers);
    if (String(url).endsWith("/auth/refresh-token")) return onRefresh(body, options);
    if (String(url).endsWith("/authorization")) return onAuthorizationRead(state, options.signal);
    if (String(url).endsWith("/product-sessions")) {
      if (prepareStatus !== 201) {
        return Response.json({ error: { code: "INTERNAL_ERROR" } }, { status: prepareStatus });
      }
      return Response.json({
        requestId: body.requestId, purpose: "START", executionId, runtimeSessionId,
        package: identity, previousLeaseFamilyId: null, runtimePublicKey: spki.toString("base64"),
        runtimeKeyThumbprint: thumbprint, expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }, { status: 201 });
    }
    if (String(url).endsWith("/execution-authorizations")) {
      const response = await onAuthorize?.(body, options.signal);
      if (response) return response;
      return Response.json({ data: {
        requestId: body.requestId, executionId,
        authorization: { ...authorization, keyEnvelope: responseEnvelope, serverTime: initialServerTime },
      }, statusCode: 201 }, { status: 201 });
    }
    if (String(url).endsWith("/actions")) return onAction(body, state, options.signal);
    if (String(url).endsWith("/product-events")) return onEvents(options.headers["Last-Event-ID"]);
    const start = options.method === "POST";
    if (start) {
      startRequestId = body.requestId;
      await onStart?.();
    }
    if (!start) {
      const response = await onRead?.(String(url), state);
      if (response) return response;
    }
    if (start && !startStatus) throw new Error("connection lost");
    if (start && startStatus !== 201) {
      return Response.json({ error: { code: startCode, message: "private error details" } }, { status: startStatus });
    }
    state.snapshot = {
      cursor: state.cursor,
      runGroup: { id: executionId, requestId: startRequestId, status: state.status, createdAt: timestamp, finishedAt: null,
        summary: { total: 2, queued: 0, running: 2, paused: 0, succeeded: 0, failed: 0, cancelled: 0, interrupted: 0 } },
      product: { ...identity, privateField: "should be dropped" },
      deviceExecutions: [
        { id: "55555555-5555-4555-8555-555555555555", adbSerial: intent.devices[0].adbSerial, status: "RUNNING",
          createdAt: timestamp, startedAt: timestamp, finishedAt: null, terminalError: null },
        { id: "66666666-6666-4666-8666-666666666666", adbSerial: intent.devices[1].adbSerial, status: "RUNNING",
          createdAt: timestamp, startedAt: timestamp, finishedAt: null, terminalError: null },
      ],
      authorization: { ...authorizationView, lease: authorization.lease },
    };
    return Response.json(state.snapshot, { status: start ? 201 : 200 });
  });
  return { service: {
    ...service,
    attachView: (owner, token, id = randomUUID()) => service.attachView(owner, token, id),
    async start(owner, request, token, id = randomUUID()) {
      if (owner === sender && !initiallyAttached) {
        const attached = await service.attachView(owner, token, randomUUID());
        if (!attached.ok) return attached;
        initiallyAttached = true;
      }
      return service.start(owner, request, token, id);
    },
  }, sender, requests, probes, profiles, views, rotations, inspected, state, runtime };
}

test("private runs verify both selections in share-products and keep channel out of the Runtime API", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const directory = root.replace(/products$/, "share-products");
  const privateStore = {
    productsDirectory: async () => directory,
    inspectInstalled: t.mock.fn(async () => ({ status: "valid", record: {
      ...identity, relativeFilePath: "share-products/" + identity.productId + "/package.a2m",
    } })),
  };
  const { service, sender, requests, inspected } = productFixture(t, { privateStore });
  const result = await service.start(sender, { ...intent, channel: "PRIVATE" }, customerBearer);
  assert.equal(result.ok, true);
  assert.equal(inspected.mock.callCount(), 0);
  assert.equal(privateStore.inspectInstalled.mock.callCount(), 2);
  assert.equal(requests[0].body.package.packageRef, identity.productId + "/package.a2m");
  for (const request of [requests[0], requests[2]]) {
    assert.equal(request.headers["X-A2MaTeX-Package-Directory"], encodePackageDirectory(directory));
    assert.equal(Object.hasOwn(request.body, "channel"), false);
  }
});

test("Product Run prepares, authorizes, and starts using separate credentials and projects IPC data", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const { service, sender, requests, probes, profiles, inspected, state } = productFixture(t);
  const result = await service.start(sender, intent, customerBearer);
  assert.equal(result.ok, true);
  assert.equal(result.snapshot.runGroup.id, executionId);
  assert.deepEqual(result.snapshot.product, identity);
  assert.deepEqual(result.snapshot.authorization, { state: "ACTIVE", refreshAfter: timestamp, expiresAt: leaseExpiry });
  assert.equal(Object.hasOwn(result.snapshot, "cursor"), false);
  assert.equal(Object.hasOwn(result.snapshot.runGroup, "requestId"), false);
  assert.equal(profiles[0].url, backendUrl + "profiles/me");
  assert.equal(profiles[0].headers.Authorization, "Bearer " + customerBearer);
  assert.equal(profiles[0].method, "GET");
  assert.equal(inspected.mock.calls[0].arguments[0], identity.productId);
  assert.deepEqual(requests.map((request) => request.url), [
    apiBaseUrl + "/product-sessions", backendUrl + "execution-authorizations", apiBaseUrl + "/product-runs",
  ]);
  const [prepare, authorize, start] = requests;
  assert.equal(new Set(requests.map(({ body }) => body.requestId)).size, 3);
  assert.deepEqual(prepare.body.package, {
    packageRef: identity.productId + "/package.a2m", packageHash: identity.packageHash, launcherVersion: "1.4.0",
  });
  assert.equal(authorize.body.executionId, executionId);
  assert.equal(authorize.body.runtimeKeyThumbprint, thumbprint);
  assert.deepEqual(start.body, { requestId: start.body.requestId, runtimeSessionId, authorization, devices: intent.devices });
  assert.equal(authorize.headers.Authorization, "Bearer " + customerBearer);
  assert.equal(authorize.headers["X-A2MaTeX-Package-Directory"], undefined);
  for (const request of [prepare, start]) {
    assert.equal(request.headers.Authorization, "Bearer " + runtimeBearer);
    assert.equal(request.headers["X-A2MaTeX-Package-Directory"], encodePackageDirectory(root));
    assert.equal(request.redirect, "error");
  }
  assert.equal((await service.read({}, executionId, customerBearer)).ok, false);
  assert.equal((await service.read(sender, executionId, "different.token")).ok, false);
  assert.equal(requests.length, 3);
  assert.deepEqual(await service.read(sender, executionId, customerBearer), result);
  assert.equal(requests[3].url, apiBaseUrl + "/product-runs/" + executionId);
  assert.equal(requests[3].headers.Authorization, "Bearer " + runtimeBearer);
  assert.equal(requests[3].body, null);
  assert.deepEqual(probes, [0, 2, 3].map(beforeRequest => ({ beforeRequest, authorization: "Bearer " + runtimeBearer })));
  const snapshot = parseProductSnapshot(state.snapshot);
  assert.equal(snapshot.cursor, "9007199254740993");
  assert.deepEqual(snapshot.authorization, authorizationView);
  assert.equal(parseProductSnapshot({ ...state.snapshot, cursor: "9223372036854775808" }), null);
  assert.equal(parseProductSnapshot({ ...state.snapshot, authorization: { ...authorizationView, sequence: 0 } }), null);
});

test("Product Run stops before start if Backend returns a different session binding", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const { service, sender, requests } = productFixture(t, { responseEnvelope: { ...keyEnvelope, runtimeSessionId: executionId } });
  assert.deepEqual(await service.start(sender, intent, customerBearer),
    { ok: false, error: { phase: "authorize", code: "INVALID_BACKEND_RESPONSE" } });
  assert.equal(requests.length, 2);
});

test("Runtime prepare HTTP 503 is reported as product preparation failure without calling Backend", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const { service, sender, requests } = productFixture(t, { prepareStatus: 503 });
  assert.deepEqual(await service.start(sender, intent, customerBearer), {
    ok: false, error: { phase: "prepare", code: "PRODUCT_PREPARATION_UNAVAILABLE", status: 503 },
  });
  assert.deepEqual(requests.map(({ url }) => url), [apiBaseUrl + "/product-sessions"]);
});

test("Product Run never resends an uncertain start and reconciles the known group after Runtime replacement", async (t) => {
  const writeConnection = await useConnectionFile(t);
  await writeConnection(runtimeBearer);
  const { service, sender, requests, state } = productFixture(t, { startStatus: 0 });
  assert.deepEqual(await service.start(sender, intent, customerBearer),
    { ok: false, error: { phase: "start", code: "START_UNCERTAIN", runGroupId: executionId } });
  assert.equal(requests.length, 3);
  const nextToken = "s".repeat(43);
  await writeConnection(nextToken);
  assert.equal((await service.read(sender, executionId, customerBearer)).error.code, "RUNTIME_SESSION_CHANGED");
  assert.equal(requests[3].headers.Authorization, "Bearer " + nextToken);
  await assert.rejects(service.withPackageChange(identity.productId, async () => {}), /active or unconfirmed run/);
  state.status = "INTERRUPTED";
  state.cursor = "9007199254740994";
  assert.equal((await service.read(sender, executionId, customerBearer)).snapshot.runGroup.status, "INTERRUPTED");
  assert.equal(await service.withPackageChange(identity.productId, async () => "installed"), "installed");
});

test("Product Run does not replay a prepared start after Runtime rejects the pinned credential", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const { service, sender, requests } = productFixture(t, { startStatus: 401 });
  const result = await service.start(sender, intent, customerBearer);
  assert.equal(result.ok, false);
  assert.equal(result.error.status, 401);
  assert.equal(result.error.code, "RUNTIME_SESSION_CHANGED");
  assert.equal(requests.length, 3);
});

test("Product Run stops before admission if the standalone Runtime changes during authorization", async (t) => {
  const writeConnection = await useConnectionFile(t);
  await writeConnection(runtimeBearer);
  const { service, sender, requests } = productFixture(t, { onAuthorize: () => writeConnection("s".repeat(43)) });
  assert.deepEqual(await service.start(sender, intent, customerBearer),
    { ok: false, error: { phase: "start", code: "RUNTIME_SESSION_CHANGED" } });
  assert.deepEqual(requests.map(({ url }) => url), [apiBaseUrl + "/product-sessions", backendUrl + "execution-authorizations"]);
});

test("Product Run does not send a Customer token over remote plain HTTP", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const { service, sender, requests } = productFixture(t, { backend: "http://backend.example/api/v1" });
  assert.deepEqual(await service.start(sender, intent, customerBearer),
    { ok: false, error: { phase: "authorize", code: "BACKEND_AUTHORIZATION_FAILED" } });
  assert.equal(requests.length, 0);
});

test("a pending intent blocks other windows and package replacement through admission", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const waiting = Promise.withResolvers();
  const authorization = Promise.withResolvers();
  t.after(() => authorization.resolve());
  const { service, sender, requests, state } = productFixture(t, {
    onAuthorize: () => { waiting.resolve(); return authorization.promise; },
  });
  const started = service.start(sender, intent, customerBearer);
  await waiting.promise;
  assert.equal((await service.start({}, intent, customerBearer)).error.code, "CUSTOMER_SIGN_IN_REQUIRED");
  assert.equal((await service.start(sender, intent, customerBearer)).error.code, "RUNTIME_BUSY");
  const replace = t.mock.fn(async () => "installed");
  await assert.rejects(service.withPackageChange(identity.productId, replace), /prepared to run/);
  authorization.resolve();
  assert.equal((await started).ok, true);
  assert.equal(requests.filter(({ url }) => url.endsWith("/product-runs")).length, 1);
  await assert.rejects(service.withPackageChange(identity.productId, replace), /active or unconfirmed run/);
  assert.equal(replace.mock.callCount(), 0);
  state.status = "SUCCEEDED";
  state.cursor = "9007199254740994";
  assert.equal((await service.read(sender, executionId, customerBearer)).ok, true);
  assert.equal(await service.withPackageChange(identity.productId, replace), "installed");
});

test("authorization retries use the same Backend receipt and denial never sends Start", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  let attempt = 0;
  const { service, sender, requests } = productFixture(t, {
    onAuthorize: () => new Response(null, { status: ++attempt === 1 ? 503 : 403 }),
  });
  assert.deepEqual(await service.start(sender, intent, customerBearer),
    { ok: false, error: { phase: "authorize", code: "AUTHORIZATION_DENIED", status: 403 } });
  assert.equal(requests.length, 3);
  assert.equal(requests[1].url, requests[2].url);
  assert.deepEqual(requests[1].body, requests[2].body);
});

test("changing accounts during authorization cancels the intent before Start", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const waiting = Promise.withResolvers();
  const authorization = Promise.withResolvers();
  t.after(() => authorization.resolve());
  const { service, sender, requests } = productFixture(t, {
    onAuthorize: (_body, signal) => {
      waiting.resolve(signal);
      return authorization.promise;
    },
  });
  const id = randomUUID();
  const started = service.start(sender, intent, customerBearer, id);
  const signal = await waiting.promise;
  service.cancel({}, id);
  assert.equal(signal.aborted, false);
  service.cancel(sender, id);
  assert.equal(signal.aborted, true);
  authorization.resolve();
  assert.equal((await started).error.code, "INTENT_CHANGED");
  assert.equal(requests.length, 2);
});

test("a missing confirmation times out without sending Start or accepting a late reply", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  let lateReply;
  const { service, sender, requests } = productFixture(t, {
    onConfirm: (client, owner, id) => {
      lateReply = () => client.confirm(owner, id, customerBearer);
    },
  });
  const result = await service.start(sender, intent, customerBearer);
  assert.deepEqual(result.error, { phase: "start", code: "RUN_CONFIRMATION_TIMEOUT" });
  lateReply();
  assert.equal(requests.length, 2);
});

test("undeliverable confirmation is distinguished from a changed run configuration", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const { service, sender, requests } = productFixture(t, {
    onConfirm: () => { throw new Error("Window closed"); },
  });
  const result = await service.start(sender, intent, customerBearer);
  assert.deepEqual(result.error, { phase: "start", code: "RUN_CONFIRMATION_UNAVAILABLE" });
  assert.equal(requests.length, 2);
});

test("Start requires a fresh account confirmation and rechecks the installed package", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const { service, sender, requests, inspected } = productFixture(t, {
    onConfirm: (client, owner, id) => client.confirm(owner, id, "different.token"),
  });
  assert.equal((await service.start(sender, intent, customerBearer)).error.code, "INTENT_CHANGED");
  assert.equal(requests.length, 2);
  assert.equal(inspected.mock.callCount(), 2);
  inspected.mock.mockImplementationOnce(async () => ({ status: "corrupt" }), 3);
  assert.equal((await service.start(sender, intent, customerBearer)).error.code, "PACKAGE_NOT_READY");
  assert.equal(requests.length, 4);
});

test("losing a selected device at Runtime preflight leaves the group unadmitted", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const { service, sender, requests } = productFixture(t, { startStatus: 422, startCode: "DEVICE_OFFLINE" });
  assert.deepEqual(await service.start(sender, intent, customerBearer),
    { ok: false, error: { phase: "start", code: "DEVICE_OFFLINE", status: 422 } });
  assert.deepEqual(requests[2].body.devices, intent.devices);
  assert.equal((await service.read(sender, executionId, customerBearer)).error.code, "RESOURCE_NOT_FOUND");
  assert.equal(await service.withPackageChange(identity.productId, async () => "installed"), "installed");
});

test("leaving after Start was sent preserves its outcome and owning credentials", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const waiting = Promise.withResolvers();
  const response = Promise.withResolvers();
  t.after(() => response.resolve());
  const { service, sender } = productFixture(t, {
    onStart: () => { waiting.resolve(); return response.promise; },
  });
  const id = randomUUID();
  const started = service.start(sender, intent, customerBearer, id);
  await waiting.promise;
  service.cancel(sender, id);
  response.resolve();
  assert.equal((await started).ok, true);
  assert.equal((await service.read(sender, executionId, "different.token")).ok, false);
  assert.equal((await service.read(sender, executionId, customerBearer)).ok, true);
});

test("a verified account can reattach on reload and token rotation while other accounts receive an empty view", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const { service, sender, views } = productFixture(t);
  const result = await service.start(sender, intent, customerBearer);
  assert.equal(result.ok, true);
  assert.equal(views[0].view.current.snapshot, null);
  assert.ok(views[1].view.revision > views[0].view.revision);

  service.detachView(sender);
  const reloadedSender = {};
  const rotatedToken = "same.account.rotated";
  const reloaded = await service.attachView(reloadedSender, rotatedToken);
  assert.deepEqual(reloaded.view, views[1].view);
  assert.deepEqual(reloaded.view.current.snapshot, result.snapshot);
  assert.equal((await service.read(sender, executionId, customerBearer)).error.code, "RESOURCE_NOT_FOUND");
  assert.equal((await service.read(reloadedSender, executionId, rotatedToken)).ok, true);

  const different = await service.attachView(reloadedSender, "different.token");
  assert.equal(different.view.current, null);
  assert.equal((await service.read(reloadedSender, executionId, "different.token")).error.code, "RESOURCE_NOT_FOUND");
  assert.equal((await service.attachView(reloadedSender, rotatedToken)).view.current, null);
  await assert.rejects(service.withPackageChange(identity.productId, async () => {}), /active or unconfirmed run/);
});

test("renderer reload during submission can reconcile the same intent without a second Start", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const waiting = Promise.withResolvers();
  const response = Promise.withResolvers();
  t.after(() => response.resolve());
  const { service, sender, requests, views } = productFixture(t, {
    startStatus: 0,
    onStart: () => { waiting.resolve(); return response.promise; },
  });
  const started = service.start(sender, intent, customerBearer);
  await waiting.promise;
  service.detachView(sender);
  const reloaded = {};
  const viewId = randomUUID();
  const attached = await service.attachView(reloaded, customerBearer, viewId);
  assert.deepEqual(attached.view.current, { runGroupId: executionId, productId: identity.productId, snapshot: null });
  await assert.rejects(service.withPackageChange(identity.productId, async () => {}), /reserved|being prepared/);
  response.resolve();
  assert.equal((await started).error.code, "INTENT_CHANGED");
  const read = await service.read(reloaded, executionId, customerBearer);
  assert.equal(read.snapshot.runGroup.status, "RUNNING");
  assert.equal(views.at(-1).owner, reloaded);
  assert.equal(views.at(-1).id, viewId);
  assert.ok(views.at(-1).view.revision > attached.view.revision);
  assert.equal(requests.filter(({ method, url }) => method === "POST" && url.endsWith("/product-runs")).length, 1);
});

test("logout fences a late profile response and a later login starts a new account session", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const waiting = Promise.withResolvers();
  const response = Promise.withResolvers();
  t.after(() => response.resolve());
  const { service, sender } = productFixture(t, {
    onProfile: ({ headers }) => {
      if (headers.Authorization === "Bearer delayed.token") {
        waiting.resolve();
        return response.promise;
      }
    },
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  const binding = service.attachView(sender, "delayed.token");
  await waiting.promise;
  service.clearCustomerSession(sender);
  response.resolve(Response.json({ data: { id: identity.productId } }));
  assert.equal((await binding).error.code, "INTENT_CHANGED");
  assert.equal((await service.attachView(sender, customerBearer)).view.current, null);
  assert.equal((await service.read(sender, executionId, customerBearer)).error.code, "RESOURCE_NOT_FOUND");
});

test("a late successful Start does not publish its snapshot to a different account", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const waiting = Promise.withResolvers();
  const response = Promise.withResolvers();
  t.after(() => response.resolve());
  const { service, sender, views } = productFixture(t, {
    onStart: () => { waiting.resolve(); return response.promise; },
  });
  const started = service.start(sender, intent, customerBearer);
  await waiting.promise;
  const viewId = randomUUID();
  assert.equal((await service.attachView(sender, "different.token", viewId)).view.current, null);
  response.resolve();
  assert.equal((await started).error.code, "INTENT_CHANGED");
  assert.equal(views.at(-1).id, viewId);
  assert.equal(views.at(-1).view.current, null);
  assert.equal((await service.read(sender, executionId, "different.token")).error.code, "RESOURCE_NOT_FOUND");
  await assert.rejects(service.withPackageChange(identity.productId, async () => {}), /active or unconfirmed run/);
});

test("a late read from the previous Runtime cannot update the current view", async (t) => {
  const writeConnection = await useConnectionFile(t);
  await writeConnection(runtimeBearer);
  const waiting = Promise.withResolvers();
  const response = Promise.withResolvers();
  t.after(() => response.resolve());
  const { service, sender, state, runtime, views } = productFixture(t, {
    onRead: () => { waiting.resolve(); return response.promise; },
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  const read = service.read(sender, executionId, customerBearer);
  await waiting.promise;
  await writeConnection("n".repeat(43));
  assert.equal((await runtime.readRuntimeInfo()).generation, 2);
  state.status = "SUCCEEDED";
  state.cursor = "9007199254740994";
  response.resolve();
  assert.equal((await read).error.code, "RUNTIME_SESSION_CHANGED");
  assert.equal(views.at(-1).view.current.snapshot.runGroup.status, "RUNNING");
  state.status = "INTERRUPTED";
  assert.equal((await service.read(sender, executionId, customerBearer)).snapshot.runGroup.status, "INTERRUPTED");
});

test("invalid installation and oversized intents never call either service", async (t) => {
  const { service, sender, requests } = productFixture(t, { unavailable: true });
  assert.equal((await service.start(sender, intent, customerBearer)).error.code, "PACKAGE_NOT_READY");
  const inputs = Object.fromEntries(Array.from({ length: 100 }, (_, index) => ["field" + index, "é".repeat(10_000)]));
  const oversized = { ...intent, devices: [0, 1, 2].map((index) => ({ adbSerial: "device-" + index, inputs })) };
  assert.equal((await service.start(sender, oversized, customerBearer)).error.code, "PAYLOAD_TOO_LARGE");
  assert.equal(requests.length, 0);
});

function actionSnapshot(state, status, cursor, authorizationState = state.snapshot.authorization.state) {
  return {
    ...state.snapshot,
    cursor,
    runGroup: { ...state.snapshot.runGroup, status },
    authorization: { ...state.snapshot.authorization, state: authorizationState },
  };
}

test("group Pause waits for the first target snapshot and Resume accepts HTTP 200", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const readStarted = Promise.withResolvers();
  const readResponse = Promise.withResolvers();
  t.after(() => readResponse.resolve());
  const { service, sender, requests, views, state } = productFixture(t, {
    onAction: ({ action }, state) => action === "PAUSE"
      ? Response.json(state.snapshot, { status: 202 })
      : Response.json(actionSnapshot(state, "RUNNING", "9007199254740995")),
    onRead: () => { readStarted.resolve(); return readResponse.promise; },
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  assert.equal((await service.act({}, executionId, "PAUSE", customerBearer)).error.code, "RESOURCE_NOT_FOUND");
  assert.equal((await service.act(sender, identity.productId, "PAUSE", customerBearer)).error.code, "RESOURCE_NOT_FOUND");
  assert.equal((await service.act(sender, executionId, "pause", customerBearer)).error.code, "INVALID_REQUEST");
  const accepted = await service.act(sender, executionId, "PAUSE", customerBearer);
  assert.equal(accepted.status, 202);
  assert.equal(accepted.snapshot.runGroup.status, "RUNNING");
  assert.deepEqual(views.at(-1).view.current.pendingAction, { action: "PAUSE", state: "PENDING" });
  assert.equal((await service.act(sender, executionId, "PAUSE", customerBearer)).error.code, "ACTION_IN_PROGRESS");
  assert.equal((await service.act(sender, executionId, "RESUME", customerBearer)).error.code, "ACTION_IN_PROGRESS");
  await readStarted.promise;
  readResponse.resolve(Response.json(actionSnapshot(state, "PAUSED", "9007199254740994")));
  const settled = await service.read(sender, executionId, customerBearer);
  assert.equal(settled.snapshot.runGroup.status, "PAUSED");
  assert.equal(views.at(-1).view.current.pendingAction, undefined);
  const resumed = await service.act(sender, executionId, "RESUME", customerBearer);
  assert.equal(resumed.status, 200);
  assert.equal(resumed.snapshot.runGroup.status, "RUNNING");
  assert.equal(views.at(-1).view.current.pendingAction, undefined);
  const actions = requests.filter(({ url }) => url.endsWith("/actions"));
  assert.deepEqual(actions, ["PAUSE", "RESUME"].map(action => ({
    url: apiBaseUrl + "/product-runs/" + executionId + "/actions", method: "POST", redirect: "error",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + runtimeBearer }, body: { action },
  })));
});

test("an expired authorization conflict updates the safe snapshot and still permits group Cancel", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const { service, sender, views, requests } = productFixture(t, {
    onAction: ({ action }, state) => action === "CANCEL"
      ? Response.json(actionSnapshot(state, "CANCELLED", "9007199254740996", "ENDED"), { status: 202 })
      : Response.json({ error: { code: "AUTHORIZATION_EXPIRED", message: "private" },
        snapshot: actionSnapshot(state, "PAUSED", "9007199254740994", "EXPIRED") }, { status: 409 }),
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  assert.deepEqual(await service.act(sender, executionId, "RESUME", customerBearer),
    { ok: false, error: { phase: "action", code: "AUTHORIZATION_EXPIRED", status: 409 } });
  assert.equal(views.at(-1).view.current.snapshot.authorization.state, "EXPIRED");
  assert.equal(views.at(-1).view.current.pendingAction, undefined);
  assert.equal((await service.act(sender, executionId, "RESUME", customerBearer)).error.code, "AUTHORIZATION_EXPIRED");
  assert.equal((await service.act(sender, executionId, "CANCEL", customerBearer)).snapshot.runGroup.status, "CANCELLED");
  assert.equal(views.at(-1).view.current.pendingAction, undefined);
  assert.equal(await service.withPackageChange(identity.productId, async () => "installed"), "installed");
  assert.deepEqual(requests.filter(({ url }) => url.endsWith("/actions")).map(({ body }) => body.action), ["RESUME", "CANCEL"]);
});

test("a Resume HTTP 200 can leave the group paused under a renewal hold", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const { service, sender, views } = productFixture(t, {
    onAction: (_body, state) => Response.json(actionSnapshot(state, "PAUSED", "9007199254740994", "RENEWAL_REQUIRED")),
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  const resumed = await service.act(sender, executionId, "RESUME", customerBearer);
  assert.equal(resumed.status, 200);
  assert.equal(resumed.snapshot.runGroup.status, "PAUSED");
  assert.equal(resumed.snapshot.authorization.state, "RENEWAL_REQUIRED");
  assert.equal(views.at(-1).view.current.pendingAction, undefined);
});

for (const status of [null, 500, 503]) {
  test("uncertain group action reconciles before any explicit retry (" + (status ?? "lost response") + ")", async (t) => {
    await (await useConnectionFile(t))(runtimeBearer);
    let posts = 0;
    let allowRead = false;
    const { service, sender, requests, views } = productFixture(t, {
      actionPollDelays: [],
      onRead: () => allowRead ? undefined : new Response(null, { status: 503 }),
      onAction: (_body, state) => {
        if (++posts > 1) return Response.json(actionSnapshot(state, "PAUSED", "9007199254740994"));
        if (status) return new Response(null, { status });
        throw new TypeError("connection lost");
      },
    });
    assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
    assert.equal((await service.act(sender, executionId, "PAUSE", customerBearer)).error.code, "ACTION_UNCERTAIN");
    assert.deepEqual(views.at(-1).view.current.pendingAction, { action: "PAUSE", state: "UNCERTAIN" });
    assert.equal((await service.act(sender, executionId, "PAUSE", customerBearer)).error.code, "ACTION_UNCERTAIN");
    assert.equal(posts, 1);
    allowRead = true;
    const retried = await service.act(sender, executionId, "PAUSE", customerBearer);
    assert.equal(retried.snapshot.runGroup.status, "PAUSED");
    assert.equal(posts, 2);
    assert.equal(requests.at(-2).method, "GET");
    assert.equal(requests.at(-2).url, apiBaseUrl + "/product-runs/" + executionId);
  });
}

test("Cancel supersedes an in-flight Pause and ignores its later snapshot", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const started = Promise.withResolvers();
  const pauseResponse = Promise.withResolvers();
  t.after(() => pauseResponse.resolve());
  const { service, sender, state, views } = productFixture(t, {
    onAction: ({ action }, state, signal) => {
      if (action === "PAUSE") {
        started.resolve(signal);
        return pauseResponse.promise;
      }
      return Response.json(actionSnapshot(state, "CANCELLED", "9007199254740995", "ENDED"), { status: 202 });
    },
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  const pausing = service.act(sender, executionId, "PAUSE", customerBearer);
  const pauseSignal = await started.promise;
  const cancelled = await service.act(sender, executionId, "CANCEL", customerBearer);
  assert.equal(pauseSignal.aborted, true);
  assert.equal(cancelled.snapshot.runGroup.status, "CANCELLED");
  pauseResponse.resolve(Response.json(actionSnapshot(state, "PAUSED", "9007199254740996"), { status: 202 }));
  assert.equal((await pausing).error.code, "ACTION_SUPERSEDED");
  assert.equal(views.at(-1).view.current.snapshot.runGroup.status, "CANCELLED");
});

test("a Cancel that settles while a Pause retry is reading still supersedes that retry", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const readStarted = Promise.withResolvers();
  const readResponse = Promise.withResolvers();
  t.after(() => readResponse.resolve());
  const { service, sender, state, requests } = productFixture(t, {
    actionPollDelays: [],
    onRead: () => { readStarted.resolve(); return readResponse.promise; },
    onAction: ({ action }, state) => action === "PAUSE" ? new Response(null, { status: 503 }) :
      Response.json({ error: { code: "INVALID_EXECUTION_STATE" }, snapshot: state.snapshot }, { status: 409 }),
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  assert.equal((await service.act(sender, executionId, "PAUSE", customerBearer)).error.code, "ACTION_UNCERTAIN");
  await readStarted.promise;
  const retry = service.act(sender, executionId, "PAUSE", customerBearer);
  assert.equal((await service.act(sender, executionId, "CANCEL", customerBearer)).error.code, "INVALID_EXECUTION_STATE");
  readResponse.resolve(Response.json(state.snapshot));
  assert.equal((await retry).error.code, "ACTION_SUPERSEDED");
  assert.deepEqual(requests.filter(({ url }) => url.endsWith("/actions")).map(({ body }) => body.action), ["PAUSE", "CANCEL"]);
});

test("an action 404 reconciles by group and active read without adopting another group", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const activeRead = Promise.withResolvers();
  const { service, sender, requests, views } = productFixture(t, {
    actionPollDelays: [],
    onAction: () => new Response(null, { status: 404 }),
    onRead: (url, state) => {
      if (!url.endsWith("/active")) return new Response(null, { status: 404 });
      activeRead.resolve();
      return Response.json({ ...state.snapshot, runGroup: { ...state.snapshot.runGroup, id: identity.productId } });
    },
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  assert.equal((await service.act(sender, executionId, "PAUSE", customerBearer)).error.code, "RESOURCE_NOT_FOUND");
  await activeRead.promise;
  await service.read(sender, executionId, customerBearer);
  assert.deepEqual(requests.slice(-2).map(({ url }) => url), [
    apiBaseUrl + "/product-runs/" + executionId, apiBaseUrl + "/product-runs/active",
  ]);
  assert.equal(views.at(-1).view.current.runGroupId, executionId);
  assert.deepEqual(views.at(-1).view.current.pendingAction, { action: "PAUSE", state: "UNCERTAIN" });
});

test("group actions do not send a mutation to a replacement Runtime", async (t) => {
  const writeConnection = await useConnectionFile(t);
  await writeConnection(runtimeBearer);
  const { service, sender, requests } = productFixture(t);
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  await writeConnection("r".repeat(42) + "s");
  assert.equal((await service.act(sender, executionId, "CANCEL", customerBearer)).error.code, "RUNTIME_SESSION_CHANGED");
  assert.equal(requests.filter(({ url }) => url.endsWith("/actions")).length, 0);
});

test("encoding a package directory matches Runtime rules on Windows and Linux", () => {
  assert.equal(encodePackageDirectory(root), "C%3A%5CUser%27s%20Documents%5Cti%E1%BA%BFng%20Vi%E1%BB%87t%5Cproducts");
  assert.equal(encodePackageDirectory("/home/a (test)!/products"), "%2Fhome%2Fa%20%28test%29%21%2Fproducts");
  assert.throws(() => encodePackageDirectory("é".repeat(700)), /Invalid package directory/);
});

function eventFeed() {
  let controller;
  const body = new ReadableStream({ start(value) { controller = value; } });
  return {
    response: new Response(body, { headers: { "Content-Type": "text/event-stream" } }),
    send(event) { controller.enqueue(Buffer.from(`id: ${event.cursor}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)); },
    end() { controller.close(); },
  };
}

const eventCursor = (offset) => String(9_007_199_254_740_993n + BigInt(offset));
const groupEvent = (offset, status, groupId = executionId) => ({
  cursor: eventCursor(offset), type: "RUN_GROUP_STATE_CHANGED", occurredAt: timestamp, runGroupId: groupId, payload: { status },
});
const messageEvent = (offset) => ({
  ...groupEvent(offset, "RUNNING"), type: "PUBLISHER_MESSAGE", deviceExecutionId: "55555555-5555-4555-8555-555555555555",
  payload: { outcome: "SUCCESS", message: "Step done" },
});

async function eventually(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await wait(10);
  }
  assert.fail("Expected observer state was not reached");
}

test("observer starts after admission and replays messages through a newer snapshot without regressing state", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const startSent = Promise.withResolvers();
  const startReply = Promise.withResolvers();
  t.after(() => startReply.resolve());
  const first = eventFeed();
  const second = eventFeed();
  const cursors = [];
  const { service, sender, state, views } = productFixture(t, {
    onStart: () => { startSent.resolve(); return startReply.promise; },
    onEvents: after => { cursors.push(after); return cursors.length === 1 ? first.response : second.response; },
  });
  const start = service.start(sender, intent, customerBearer);
  await startSent.promise;
  assert.deepEqual(await service.read(sender, executionId, customerBearer), { ok: true, snapshot: null });
  assert.deepEqual(cursors, []);
  startReply.resolve();
  assert.equal((await start).ok, true);
  await eventually(() => cursors.length === 1);
  assert.deepEqual(cursors, [eventCursor(0)]);
  state.cursor = eventCursor(5);
  state.status = "PAUSED";
  await service.read(sender, executionId, customerBearer);
  first.send(groupEvent(1, "RUNNING"));
  first.send(messageEvent(2));
  first.send(messageEvent(2));
  first.send(messageEvent(3));
  first.send(groupEvent(4, "CANCELLED", identity.productId));
  const latest = () => views.at(-1).view.current;
  await eventually(() => latest().messages.length === 2);
  assert.equal(latest().snapshot.runGroup.status, "PAUSED");
  assert.deepEqual(latest().messages.map(({ cursor, message }) => [cursor, message]), [
    [eventCursor(2), "Step done"], [eventCursor(3), "Step done"],
  ]);
  first.end();
  await eventually(() => cursors.length === 2);
  assert.equal(cursors[1], eventCursor(4));
  second.send(groupEvent(7, "RUNNING"));
  await eventually(() => latest().snapshot.runGroup.status === "RUNNING");
  state.cursor = eventCursor(6);
  assert.equal((await service.read(sender, executionId, customerBearer)).snapshot.runGroup.status, "RUNNING");
  second.send({ ...groupEvent(8, "FAILED"), type: "DEVICE_EXECUTION_STATE_CHANGED",
    deviceExecutionId: messageEvent(8).deviceExecutionId,
    payload: { status: "FAILED", error: { code: "DEVICE_DISCONNECTED", message: "device disconnected", retryable: false } } });
  second.send({ ...groupEvent(9, "RUNNING"), type: "AUTHORIZATION_RENEWAL_REQUIRED",
    payload: { reason: "SCHEDULED", authorization: { ...authorizationView, state: "RENEWAL_REQUIRED" } } });
  for (let offset = 10; offset < 111; offset++) second.send(messageEvent(offset));
  await eventually(() => latest().messages.at(-1)?.cursor === eventCursor(110));
  assert.equal(latest().messages.length, 100);
  assert.equal(latest().messages[0].cursor, eventCursor(11));
  assert.equal(latest().messagesTruncated, true);
  assert.equal(latest().historyGap, false);
  assert.deepEqual(latest().messages[0], {
    cursor: eventCursor(11), occurredAt: timestamp, deviceExecutionId: messageEvent(11).deviceExecutionId,
    adbSerial: intent.devices[0].adbSerial, outcome: "SUCCESS", message: "Step done",
  });
  assert.deepEqual(latest().snapshot.deviceExecutions[0].terminalError, { code: "DEVICE_DISCONNECTED" });
  assert.equal(latest().snapshot.authorization.state, "RENEWAL_REQUIRED");
});

test("410 rebases using a full snapshot and Runtime replacement fences the old stream", async (t) => {
  const writeConnection = await useConnectionFile(t);
  await writeConnection(runtimeBearer);
  const first = eventFeed();
  const second = eventFeed();
  const cursors = [];
  const { service, state, sender, views, runtime, requests } = productFixture(t, {
    onEvents: after => {
      cursors.push(after);
      if (cursors.length === 1) return first.response;
      if (cursors.length === 2) {
        state.cursor = eventCursor(10);
        return new Response(null, { status: 410 });
      }
      return second.response;
    },
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  await eventually(() => cursors.length === 1);
  first.send(messageEvent(1));
  const latest = () => views.at(-1).view.current;
  await eventually(() => latest().messages.length === 1);
  first.end();
  await eventually(() => cursors.length === 3 && latest().historyGap);
  assert.deepEqual(cursors, [eventCursor(0), eventCursor(1), eventCursor(10)]);
  assert.equal(latest().messages.length, 1);
  assert.ok(requests.some(({ url, method }) => method === "GET" && url.endsWith("/product-runs/" + executionId)));
  state.cursor = eventCursor(11);
  state.status = "INTERRUPTED";
  await writeConnection("z".repeat(43));
  assert.equal((await runtime.readRuntimeInfo()).generation, 2);
  await eventually(() => latest().snapshot.runGroup.status === "INTERRUPTED" && latest().connection === "UNAVAILABLE");
  assert.equal(cursors.length, 3);
});

test("uncertain admission opens live after a missing active read and rereads without losing buffered events", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const stream = eventFeed();
  const order = [];
  const { service, sender, views } = productFixture(t, {
    startStatus: 0,
    onRead: url => {
      order.push(url.endsWith("/active") ? "active" : "group");
      if (!order.includes("live")) return new Response(null, { status: 404 });
    },
    onEvents: after => {
      assert.equal(after, undefined);
      order.push("live");
      stream.send(messageEvent(1));
      return stream.response;
    },
  });
  assert.equal((await service.start(sender, intent, customerBearer)).error.code, "START_UNCERTAIN");
  await eventually(() => views.at(-1).view.current?.messages?.length === 1);
  assert.deepEqual(order, ["group", "active", "live", "group"]);
  assert.equal(views.at(-1).view.current.snapshot.runGroup.id, executionId);
});

test("repeated invalid frames exhaust automatic retries without skipping the cursor, and refresh can reconnect", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const cursors = [];
  const recovered = eventFeed();
  const { service, sender, views } = productFixture(t, {
    onEvents: after => {
      cursors.push(after);
      if (cursors.length > 3) return recovered.response;
      const feed = eventFeed();
      feed.send({ ...messageEvent(1), nodeId: "invalid private field" });
      return feed.response;
    },
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  const latest = () => views.at(-1).view.current;
  await eventually(() => latest().connection === "UNAVAILABLE");
  assert.deepEqual(cursors, Array(3).fill(eventCursor(0)));
  assert.equal(latest().historyGap, false);
  assert.equal((await service.read(sender, executionId, customerBearer)).ok, true);
  await eventually(() => cursors.length === 4);
  assert.equal(cursors.at(-1), eventCursor(0));
  recovered.send(messageEvent(1));
  await eventually(() => latest().messages.length === 1);
});

const renewedClaims = {
  ...initialClaims, leaseId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", sequence: 2,
  issuedAt: initialClaims.issuedAt + 30, notBefore: initialClaims.notBefore + 30,
  refreshAfter: initialClaims.refreshAfter + 30, expiresAt: initialClaims.expiresAt + 30,
};
const renewedAuthorization = { lease: compactLease(renewedClaims), serverTime: timestamp };
const renewedView = { ...authorizationView, sequence: 2, refreshAfter: new Date(renewedClaims.refreshAfter * 1000).toISOString(),
  expiresAt: new Date(renewedClaims.expiresAt * 1000).toISOString() };
function renewalGrant(body, status = 201, authorization = renewedAuthorization) {
  return Response.json({ data: { requestId: body.requestId, executionId, authorization }, statusCode: status }, { status });
}

test("renew retries lost responses with two fixed UUIDs, tolerates local GET 503 and keeps a paused group paused", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  let backendCalls = 0;
  let localCalls = 0;
  const { service, sender, requests, state, views } = productFixture(t, {
    onRenewBackend: body => {
      if (++backendCalls === 1) throw new TypeError("Backend response lost");
      return renewalGrant(body, 200);
    },
    onRenewRuntime: () => {
      if (++localCalls === 1) throw new TypeError("local acknowledgment lost");
      return Response.json(renewedView);
    },
    onAuthorizationRead: () => new Response(null, { status: 503 }),
    onRead: () => localCalls > 1 ? Response.json({ ...state.snapshot, cursor: eventCursor(2),
      runGroup: { ...state.snapshot.runGroup, status: "PAUSED" }, authorization: renewedView }) : undefined,
  });
  state.status = "PAUSED";
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  const result = await service.renew(sender, executionId, customerBearer);
  assert.deepEqual(result, { ok: true, authorization: renewedView });
  assert.equal((await service.read(sender, executionId, customerBearer)).snapshot.runGroup.status, "PAUSED");
  const backend = requests.filter(x => x.url === backendUrl + `execution-authorizations/${leaseFamilyId}/renew`);
  const local = requests.filter(x => x.url === apiBaseUrl + `/product-runs/${executionId}/authorization/renew`);
  assert.equal(backend.length, 2);
  assert.equal(local.length, 2);
  assert.deepEqual(backend[0], backend[1]);
  assert.deepEqual(local[0], local[1]);
  assert.notEqual(backend[0].body.requestId, local[0].body.requestId);
  assert.deepEqual(backend[0].body, { requestId: backend[0].body.requestId, executionId, runtimeSessionId,
    currentLeaseId: initialClaims.leaseId, sequence: 1 });
  assert.deepEqual(local[0].body, { requestId: local[0].body.requestId, runtimeSessionId, authorization: renewedAuthorization });
  assert.deepEqual(backend[0].headers, { "Content-Type": "application/json", Authorization: "Bearer " + customerBearer });
  assert.deepEqual(local[0].headers, { "Content-Type": "application/json", Authorization: "Bearer " + runtimeBearer });
  assert.equal(requests.filter(x => x.url.endsWith("/actions")).length, 0);
  assert.equal(JSON.stringify(views).includes(renewedAuthorization.lease), false);
  assert.deepEqual(Object.keys(views.at(-1).view.current.snapshot.authorization), ["state", "refreshAfter", "expiresAt"]);
});

test("an accepted authorization GET settles the saved submission and the next renewal uses the new base", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  let backendCalls = 0;
  const { service, sender, requests } = productFixture(t, {
    onRenewBackend: body => ++backendCalls === 1 ? renewalGrant(body) :
      Response.json({ message: "Error.AuthorizationRequestConflict" }, { status: 409 }),
    onRenewRuntime: () => new Response(null, { status: 503 }),
    onAuthorizationRead: () => Response.json(renewedView),
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  const [a, b] = await Promise.all([service.renew(sender, executionId, customerBearer), service.renew(sender, executionId, customerBearer)]);
  assert.deepEqual(a, { ok: true, authorization: renewedView });
  assert.deepEqual(b, a);
  await service.read(sender, executionId, customerBearer);
  assert.equal(requests.filter(x => x.url.endsWith("/authorization/renew")).length, 1);
  assert.equal((await service.renew(sender, executionId, customerBearer)).error.code, "IDEMPOTENCY_CONFLICT");
  const backend = requests.filter(x => x.url.startsWith(backendUrl) && x.url.endsWith("/renew"));
  assert.equal(backend[1].body.currentLeaseId, renewedClaims.leaseId);
  assert.equal(backend[1].body.sequence, 2);
  assert.notEqual(backend[1].body.requestId, backend[0].body.requestId);
  assert.equal((await service.renew(sender, executionId, customerBearer)).error.code, "IDEMPOTENCY_CONFLICT");
  assert.equal(backendCalls, 2);
});

test("matching Product SSE authorization confirms renewal even when the local acknowledgement is lost", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const stream = eventFeed();
  const opened = Promise.withResolvers();
  const { service, sender, requests, views } = productFixture(t, {
    onEvents: () => { opened.resolve(); return stream.response; },
    onRenewBackend: body => renewalGrant(body),
    onRenewRuntime: async () => {
      stream.send({ ...groupEvent(1, "RUNNING"), type: "AUTHORIZATION_STATE_CHANGED", payload: renewedView });
      await eventually(() => views.at(-1).view.current.snapshot.authorization.expiresAt === renewedView.expiresAt);
      throw new TypeError("local acknowledgement lost");
    },
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  await opened.promise;
  assert.deepEqual(await service.renew(sender, executionId, customerBearer), { ok: true, authorization: renewedView });
  await service.read(sender, executionId, customerBearer);
  assert.equal(requests.filter(x => x.url.endsWith("/authorization/renew")).length, 1);
  assert.equal(requests.filter(x => x.url.endsWith("/authorization")).length, 0);
});

test("exhausted local retry preserves the issued grant across a later renewal trigger", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  let accepts = false;
  const { service, sender, requests } = productFixture(t, {
    onRenewBackend: body => renewalGrant(body),
    onRenewRuntime: () => accepts ? Response.json(renewedView) : new Response(null, { status: 500 }),
    onAuthorizationRead: () => Response.json(authorizationView),
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  assert.equal((await service.renew(sender, executionId, customerBearer)).error.code, "RENEWAL_UNCERTAIN");
  accepts = true;
  assert.equal((await service.renew(sender, executionId, customerBearer)).ok, true);
  await service.read(sender, executionId, customerBearer);
  const local = requests.filter(x => x.url.endsWith("/authorization/renew"));
  assert.equal(local.length, 3);
  assert.deepEqual(local[0], local[1]);
  assert.deepEqual(local[0], local[2]);
  assert.equal(requests.filter(x => x.url.startsWith(backendUrl) && x.url.endsWith("/renew")).length, 1);
});

for (const [name, claims] of [["nonadvancing deadline", { ...renewedClaims, expiresAt: initialClaims.expiresAt }],
  ["changed customer binding", { ...renewedClaims, userId: identity.productId }]]) {
  test(`renew refuses a grant with a ${name} and preserves the original deadline`, async (t) => {
    await (await useConnectionFile(t))(runtimeBearer);
    const { service, sender, requests } = productFixture(t, {
      onRenewBackend: body => renewalGrant(body, 201, { ...renewedAuthorization, lease: compactLease(claims) }),
    });
    assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
    assert.equal((await service.renew(sender, executionId, customerBearer)).error.code, "INVALID_BACKEND_RESPONSE");
    assert.equal((await service.renew(sender, executionId, customerBearer)).error.code, "INVALID_BACKEND_RESPONSE");
    assert.equal((await service.read(sender, executionId, customerBearer)).snapshot.authorization.expiresAt, leaseExpiry);
    assert.equal(requests.filter(x => x.url.endsWith("/authorization/renew")).length, 0);
    assert.equal(requests.filter(x => x.url.startsWith(backendUrl) && x.url.endsWith("/renew")).length, 1);
  });
}

test("renew preserves a Backend 401 intent for a verified same-account credential update", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  let first = true;
  const { service, sender, requests } = productFixture(t, {
    onRenewBackend: body => {
      if (first) { first = false; return new Response(null, { status: 401 }); }
      return renewalGrant(body);
    },
    onRenewRuntime: () => Response.json(renewedView),
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  assert.equal((await service.renew(sender, executionId, customerBearer)).error.code, "CUSTOMER_SIGN_IN_REQUIRED");
  assert.equal((await service.attachView(sender, "new.customer.token")).ok, true);
  assert.equal((await service.renew(sender, executionId, "new.customer.token")).ok, true);
  await service.read(sender, executionId, "new.customer.token");
  const backend = requests.filter(x => x.url.startsWith(backendUrl) && x.url.endsWith("/renew"));
  assert.deepEqual(backend[0].body, backend[1].body);
  assert.equal(backend[1].headers.Authorization, "Bearer new.customer.token");
});

test("renew never submits a grant after the owned Runtime is replaced", async (t) => {
  const writeConnection = await useConnectionFile(t);
  await writeConnection(runtimeBearer);
  const { service, sender, requests } = productFixture(t, {
    onRenewBackend: async body => {
      await writeConnection("z".repeat(43));
      return renewalGrant(body);
    },
  });
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  assert.equal((await service.renew(sender, executionId, customerBearer)).error.code, "RUNTIME_SESSION_CHANGED");
  assert.equal(requests.filter(x => x.url.endsWith("/authorization/renew")).length, 0);
});

const savedCustomer = { accessToken: customerBearer, refreshToken: "customer.refresh.token" };
const rotatedCustomer = { accessToken: "new.customer.token", refreshToken: "new.refresh.token" };
const rotatedCredentials = () => Response.json({ data: rotatedCustomer });

test("native renewal shares one rotation with Axios and replays the same request across renderer reload", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const refresh = Promise.withResolvers();
  const { service, sender, requests, rotations } = productFixture(t, {
    onRefresh: () => refresh.promise,
    onRenewBackend: (body, _state, _signal, headers) => headers.Authorization === "Bearer " + customerBearer
      ? new Response(null, { status: 401 }) : renewalGrant(body),
    onRenewRuntime: () => Response.json(renewedView),
  });
  assert.equal((await service.syncCustomer(sender, savedCustomer)).ok, true);
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  const renewal = service.renewCurrentRun(executionId);
  await eventually(() => requests.some(x => x.url.endsWith("/auth/refresh-token")));
  const axiosRefresh = service.syncCustomer(sender, savedCustomer, true);
  service.detachView(sender);
  refresh.resolve(rotatedCredentials());
  assert.deepEqual(await axiosRefresh, { ok: true, credentials: rotatedCustomer });
  assert.deepEqual(await renewal, { ok: true, authorization: renewedView });
  assert.deepEqual(rotations, [{ owner: sender, previous: savedCustomer, credentials: rotatedCustomer }]);
  assert.deepEqual(await service.syncCustomer(sender, savedCustomer), { ok: true, credentials: rotatedCustomer });
  const attached = await service.attachView(sender, rotatedCustomer.accessToken);
  assert.equal(attached.view.current.runGroupId, executionId);
  const backend = requests.filter(x => x.url.startsWith(backendUrl) && x.url.endsWith("/renew"));
  assert.deepEqual(backend.map(x => x.body), [backend[0].body, backend[0].body]);
  const refreshes = requests.filter(x => x.url.endsWith("/auth/refresh-token"));
  assert.equal(refreshes.length, 1);
  assert.deepEqual(refreshes[0].body, { refreshToken: savedCustomer.refreshToken });
  assert.equal(refreshes[0].headers.Authorization, undefined);
  assert.equal(JSON.stringify(attached).includes(rotatedCustomer.refreshToken), false);
});

test("startup with an expired Bearer refreshes once and verifies the resulting profile", async (t) => {
  const { service, sender, requests, profiles } = productFixture(t, {
    onProfile: (options) => options.headers.Authorization === "Bearer " + customerBearer
      ? new Response(null, { status: 401 }) : null,
    onRefresh: rotatedCredentials,
  });
  const initialized = await Promise.all([service.syncCustomer(sender, savedCustomer), service.syncCustomer(sender, savedCustomer)]);
  assert.deepEqual(initialized, [0, 1].map(() => ({ ok: true, credentials: rotatedCustomer })));
  assert.equal(requests.filter(x => x.url.endsWith("/auth/refresh-token")).length, 1);
  assert.deepEqual(profiles.map(x => x.headers.Authorization), [customerBearer, rotatedCustomer.accessToken].map(x => "Bearer " + x));
});

test("profile verification retry uses the rotated pair after a transient profile read failure", async (t) => {
  let profileFailure = true;
  const { service, sender, requests } = productFixture(t, {
    onProfile: (options) => {
      if (options.headers.Authorization !== "Bearer " + rotatedCustomer.accessToken || !profileFailure) return null;
      profileFailure = false;
      return new Response(null, { status: 503 });
    },
    onRefresh: rotatedCredentials,
  });
  await service.syncCustomer(sender, savedCustomer);
  assert.equal((await service.syncCustomer(sender, savedCustomer, true)).error.code, "CUSTOMER_REFRESH_UNAVAILABLE");
  assert.deepEqual(await service.syncCustomer(sender, savedCustomer, true), { ok: true, credentials: rotatedCustomer });
  assert.equal(requests.filter(x => x.url.endsWith("/auth/refresh-token")).length, 1);
});

test("refresh from a different verified profile requires sign-in and preserves the live lease", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const { service, sender, requests, rotations } = productFixture(t, {
    onRefresh: () => Response.json({ data: { ...rotatedCustomer, accessToken: "different.token" } }),
    onRenewBackend: (body, _state, _signal, headers) => headers.Authorization === "Bearer " + rotatedCustomer.accessToken
      ? renewalGrant(body) : new Response(null, { status: 401 }),
    onRenewRuntime: () => Response.json(renewedView),
  });
  await service.syncCustomer(sender, savedCustomer);
  assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
  assert.equal((await service.renewCurrentRun(executionId)).error.code, "CUSTOMER_SIGN_IN_REQUIRED");
  const { view } = await service.attachView(sender, customerBearer);
  assert.equal(view.current.signInRequired, true);
  assert.equal(view.current.snapshot.authorization.expiresAt, leaseExpiry);
  assert.equal(requests.filter(x => x.url.endsWith("/authorization/renew")).length, 0);
  assert.deepEqual(rotations, []);
  assert.equal((await service.syncCustomer(sender, rotatedCustomer)).ok, true);
  assert.equal((await service.renewCurrentRun(executionId)).ok, true);
  const backend = requests.filter(x => x.url.startsWith(backendUrl) && x.url.endsWith("/renew"));
  assert.deepEqual(backend[0].body, backend[1].body);
  assert.equal((await service.attachView(sender, rotatedCustomer.accessToken)).view.current.signInRequired, undefined);
});

for (const exit of ["logout", "account switch", "Runtime replacement"]) {
  test(`${exit} fences a pending renewal when credential rotation completes late`, async (t) => {
    const writeConnection = await useConnectionFile(t);
    await writeConnection(runtimeBearer);
    const refresh = Promise.withResolvers();
    let refreshSignal;
    const stopOwnedRuntime = t.mock.fn(async () => {});
    const { service, sender, requests, rotations } = productFixture(t, {
      onRefresh: (_body, options) => {
        refreshSignal = options.signal;
        return refresh.promise;
      },
      onRenewBackend: () => new Response(null, { status: 401 }),
      stopOwnedRuntime,
    });
    await service.syncCustomer(sender, savedCustomer);
    assert.equal((await service.start(sender, intent, customerBearer)).ok, true);
    const renewal = service.renewCurrentRun(executionId);
    await eventually(() => Boolean(refreshSignal));
    if (exit === "logout") service.clearCustomerSession(sender);
    if (exit === "account switch") {
      assert.equal((await service.syncCustomer(sender, { accessToken: "different.token", refreshToken: "different.refresh" })).ok, true);
    }
    if (exit === "Runtime replacement") await writeConnection("z".repeat(43));
    else assert.equal(refreshSignal.aborted, true);
    refresh.resolve(rotatedCredentials());
    assert.equal((await renewal).error.code, exit === "Runtime replacement" ? "RUNTIME_SESSION_CHANGED" : "INTENT_CHANGED");
    assert.equal(requests.filter(x => x.url.endsWith("/renew")).length, 1);
    if (exit !== "Runtime replacement") assert.deepEqual(rotations, []);
    assert.equal(stopOwnedRuntime.mock.callCount(), exit === "Runtime replacement" ? 0 : 1);
  });
}

function fakeRenewalClock() {
  let time = 0;
  const timers = new Map();
  const clock = {
    now: () => time,
    setTimer(callback, delay) {
      const id = Symbol();
      timers.set(id, { callback, due: time + delay });
      return id;
    },
    clearTimer: id => timers.delete(id),
  };
  function runTimers() {
    for (const [id, { callback, due }] of [...timers]) {
      if (due <= time && timers.delete(id)) callback();
    }
  }
  return {
    clock, runTimers,
    advance(ms, run = true) {
      time += ms;
      if (run) runTimers();
    },
    next: () => Math.min(...[...timers.values()].map(({ due }) => due)),
  };
}

async function scheduledRun(t, options = {}) {
  const writeConnection = await useConnectionFile(t);
  await writeConnection(runtimeBearer);
  const time = fakeRenewalClock();
  const fixture = productFixture(t, {
    ...options, renewalClock: time.clock,
    initialServerTime: new Date(Date.parse(timestamp) - (options.refreshDelayMs ?? 10_000)).toISOString(),
  });
  t.after(() => fixture.service.shutdown());
  assert.equal((await fixture.service.syncCustomer(fixture.sender, savedCustomer)).ok, true);
  assert.equal((await fixture.service.start(fixture.sender, intent, customerBearer)).ok, true);
  return { ...fixture, time, writeConnection };
}

const backendRenewals = (requests) => requests.filter(({ url }) => url.startsWith(backendUrl) && url.endsWith("/renew"));
const runtimeRenewals = (requests) => requests.filter(({ url }) => url.endsWith("/authorization/renew"));
const requiredView = { ...authorizationView, state: "RENEWAL_REQUIRED" };
const requiredEvent = (offset, reason) => ({ ...groupEvent(offset, "RUNNING"), type: "AUTHORIZATION_RENEWAL_REQUIRED",
  payload: { authorization: requiredView, reason } });

test("timer and authorization SSE coalesce and only Runtime confirmation advances a paused batch deadline", async (t) => {
  const stream = eventFeed();
  const ack = Promise.withResolvers();
  const thirdClaims = { ...renewedClaims, sequence: 3, leaseId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    refreshAfter: renewedClaims.refreshAfter + 30, expiresAt: renewedClaims.expiresAt + 30 };
  const thirdView = { ...renewedView, sequence: 3, refreshAfter: new Date(thirdClaims.refreshAfter * 1000).toISOString(),
    expiresAt: new Date(thirdClaims.expiresAt * 1000).toISOString() };
  const { service, sender, time, requests, views } = await scheduledRun(t, {
    onEvents: () => stream.response,
    onRead: (_url, state) => state.snapshot && Response.json({ ...state.snapshot, cursor: eventCursor(2 + (state.accepted?.sequence ?? 1)),
      runGroup: { ...state.snapshot.runGroup, status: "PAUSED" }, authorization: state.accepted ?? requiredView }),
    onRenewBackend: body => renewalGrant(body, 201, body.sequence === 1 ? renewedAuthorization
      : { lease: compactLease(thirdClaims), serverTime: renewedView.refreshAfter }),
    onRenewRuntime: async (body, state) => {
      await ack.promise;
      state.accepted = body.authorization.lease === renewedAuthorization.lease ? renewedView : thirdView;
      return Response.json(state.accepted);
    },
  });
  t.after(() => ack.resolve());
  const latest = () => views.at(-1).view.current;
  await eventually(() => latest().connection === "CONNECTED");
  assert.equal(time.next(), 10_000);
  stream.send(groupEvent(1, "PAUSED"));
  stream.send(requiredEvent(2, "SCHEDULED"));
  time.advance(10_000);
  await eventually(() => runtimeRenewals(requests).length === 1);
  await eventually(() => latest().snapshot.runGroup.status === "PAUSED");
  assert.equal(backendRenewals(requests).length, 1);
  assert.equal(latest().snapshot.authorization.expiresAt, leaseExpiry);
  ack.resolve();
  stream.send({ ...groupEvent(3, "PAUSED"), type: "AUTHORIZATION_STATE_CHANGED", payload: renewedView });
  await eventually(() => latest().snapshot.authorization.expiresAt === renewedView.expiresAt && time.next() === 40_000);
  service.detachView(sender);
  time.advance(29_999);
  assert.equal(backendRenewals(requests).length, 1);
  time.advance(1);
  await eventually(() => runtimeRenewals(requests).length === 2 && time.next() === 70_000);
  await service.attachView(sender, customerBearer);
  const { snapshot } = await service.read(sender, executionId, customerBearer);
  assert.equal(snapshot.runGroup.status, "PAUSED");
  assert.equal(snapshot.authorization.expiresAt, thirdView.expiresAt);
  assert.equal(backendRenewals(requests)[1].body.currentLeaseId, renewedClaims.leaseId);
  assert.equal(requests.some(({ url }) => url.endsWith("/actions")), false);
});

test("an early budget SSE signal triggers renewal and a newer terminal SSE cancels the schedule", async (t) => {
  const stream = eventFeed();
  const { time, requests, views } = await scheduledRun(t, {
    onEvents: () => stream.response,
    onRenewBackend: body => renewalGrant(body),
    onRenewRuntime: () => Response.json(renewedView),
  });
  await eventually(() => views.at(-1).view.current.connection === "CONNECTED");
  stream.send(requiredEvent(1, "ATTEMPT_BUDGET"));
  await eventually(() => time.next() === 0);
  time.runTimers();
  await eventually(() => runtimeRenewals(requests).length === 1 && time.next() === 30_000);
  stream.send(groupEvent(2, "SUCCEEDED"));
  await eventually(() => time.next() === Infinity && views.at(-1).view.current.snapshot.runGroup.status === "SUCCEEDED");
  time.advance(120_000);
  assert.equal(backendRenewals(requests).length, 1);
});

test("a reconciled RENEWAL_REQUIRED snapshot triggers before refreshAfter after an SSE reconnect", async (t) => {
  const first = eventFeed();
  const second = eventFeed();
  let connections = 0;
  const { time, requests, views } = await scheduledRun(t, {
    onEvents: () => ++connections === 1 ? first.response : second.response,
    onRead: (_url, state) => Response.json({ ...state.snapshot, cursor: eventCursor(3), authorization: requiredView }),
    onRenewBackend: body => renewalGrant(body),
    onRenewRuntime: () => Response.json(renewedView),
  });
  await eventually(() => views.at(-1).view.current.connection === "CONNECTED");
  first.end();
  await eventually(() => connections === 2 && time.next() === 0);
  time.runTimers();
  await eventually(() => runtimeRenewals(requests).length === 1);
});

test("a transient Backend failure retries the saved intent after backoff", async (t) => {
  let calls = 0;
  const { time, requests, views } = await scheduledRun(t, {
    onRenewBackend: body => ++calls <= 2 ? new Response(null, { status: 503 }) : renewalGrant(body),
    onRenewRuntime: () => Response.json(renewedView),
  });
  time.advance(10_000);
  await eventually(() => views.at(-1).view.current.renewalStatus === "RETRYING" && time.next() === 11_000);
  time.advance(999);
  assert.equal(calls, 2);
  time.advance(1);
  await eventually(() => runtimeRenewals(requests).length === 1);
  assert.deepEqual(backendRenewals(requests).map(({ body }) => body), Array(3).fill(backendRenewals(requests)[0].body));
});

test("a wake past the deadline polls Runtime and keeps Cancel available on confirmed expiry", async (t) => {
  let reads = 0;
  const { service, sender, time, requests, views } = await scheduledRun(t, {
    onRead: (_url, state) => ++reads === 1 ? new Response(null, { status: 503 }) : Response.json({
      ...state.snapshot, cursor: eventCursor(reads), runGroup: { ...state.snapshot.runGroup, status: "PAUSED" },
      authorization: { ...authorizationView, state: reads === 2 ? "EXPIRING" : "EXPIRED" },
    }),
    onAction: ({ action }, state) => {
      assert.equal(action, "CANCEL");
      return Response.json(actionSnapshot(state, "CANCELLED", eventCursor(4), "ENDED"), { status: 202 });
    },
  });
  time.advance(90_000, false);
  service.wake();
  time.runTimers();
  const latest = () => views.at(-1).view.current;
  await eventually(() => reads === 1 && time.next() === 92_000);
  assert.equal(latest().snapshot.authorization.state, "ACTIVE");
  assert.equal(latest().renewalStatus, "CHECKING_EXPIRY");
  time.advance(2_000);
  await eventually(() => latest().snapshot.authorization.state === "EXPIRING" && time.next() === 94_000);
  time.advance(2_000);
  await eventually(() => latest().snapshot.authorization.state === "EXPIRED" && time.next() === Infinity);
  assert.equal(backendRenewals(requests).length, 0);
  assert.equal((await service.act(sender, executionId, "RESUME", customerBearer)).error.code, "AUTHORIZATION_EXPIRED");
  assert.equal((await service.act(sender, executionId, "CANCEL", customerBearer)).ok, true);
});

test("a Backend grant delayed past expiry never reaches the local mutation", async (t) => {
  const response = Promise.withResolvers();
  const { time, requests, views } = await scheduledRun(t, {
    onRenewBackend: body => response.promise.then(() => renewalGrant(body)),
    onRead: (_url, state) => Response.json({ ...state.snapshot, cursor: eventCursor(2),
      authorization: { ...authorizationView, state: "EXPIRED" } }),
  });
  t.after(() => response.resolve());
  time.advance(10_000);
  await eventually(() => backendRenewals(requests).length === 1);
  time.advance(60_000);
  response.resolve();
  await eventually(() => views.at(-1).view.current.snapshot.authorization.state === "EXPIRED");
  assert.equal(runtimeRenewals(requests).length, 0);
});

test("Runtime readiness delay is checked again before sending the renewal mutation", async (t) => {
  const probe = Promise.withResolvers();
  let blockProbe = false;
  let waiting = false;
  const { time, requests } = await scheduledRun(t, {
    onRenewBackend: body => {
      blockProbe = true;
      return renewalGrant(body);
    },
    onProbe: () => {
      if (!blockProbe) return;
      blockProbe = false;
      waiting = true;
      return probe.promise;
    },
    onAuthorizationRead: () => Response.json(authorizationView),
  });
  t.after(() => probe.resolve());
  time.advance(10_000);
  await eventually(() => waiting);
  time.advance(60_000, false);
  probe.resolve();
  await eventually(() => requests.some(({ url }) => url.endsWith("/authorization")));
  assert.equal(runtimeRenewals(requests).length, 0);
});

test("a permanent denial holds the original deadline without generating fresh requests", async (t) => {
  const stream = eventFeed();
  const { time, requests, views } = await scheduledRun(t, {
    onEvents: () => stream.response,
    onRenewBackend: () => new Response(null, { status: 403 }),
  });
  await eventually(() => views.at(-1).view.current.connection === "CONNECTED");
  time.advance(10_000);
  await eventually(() => views.at(-1).view.current.renewalStatus === "FAILED");
  stream.send(requiredEvent(1, "ATTEMPT_BUDGET"));
  await eventually(() => views.at(-1).view.current.snapshot.authorization.state === "RENEWAL_REQUIRED");
  time.advance(30_000);
  assert.equal(backendRenewals(requests).length, 1);
  assert.equal(views.at(-1).view.current.snapshot.authorization.expiresAt, leaseExpiry);
});

test("logout clears the renewal timer and a subsequent wake does not restart it", async (t) => {
  const { service, sender, time, requests } = await scheduledRun(t, {
    refreshDelayMs: 180_000,
  });
  assert.equal(time.next(), 60_000);
  time.advance(60_000);
  assert.equal(time.next(), 120_000);
  service.clearCustomerSession(sender);
  assert.equal(time.next(), Infinity);
  time.advance(300_000, false);
  service.wake();
  time.runTimers();
  assert.equal(time.next(), Infinity);
  assert.equal(backendRenewals(requests).length, 0);
});
