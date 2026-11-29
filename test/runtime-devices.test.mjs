import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createRuntimeSession } from "../src/main/services/runtime/runtime-session.mjs";
import { createProductRunService } from "../src/main/services/runtime/product-run-service.mjs";
import { encodePackageDirectory } from "../src/main/services/runtime/product-run-http.mjs";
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

  const schema = { package: {}, inputSchema: { type: "object" } };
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
const runtimeBearer = "r".repeat(43);
const customerBearer = "customer.access.token";
const timestamp = "2026-11-29T12:00:00.000Z";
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
const authorization = { lease: "test.signed.lease", keyEnvelope, serverTime: timestamp };

function productFixture(t, {
  backend = backendUrl, responseEnvelope = keyEnvelope, prepareStatus = 201, startStatus = 201, startCode = "RUNTIME_BUSY",
  unavailable = false, onAuthorize, onConfirm, onStart,
} = {}) {
  const requests = [];
  const sender = {};
  const record = { ...identity, relativeFilePath: "products/" + identity.productId + "/package.a2m" };
  const state = { status: "RUNNING" };
  const inspected = t.mock.fn(async () => ({ status: unavailable ? "corrupt" : "valid", record }));
  const service = createProductRunService({
    store: { inspectInstalled: inspected, productsDirectory: async () => root },
    runtime: createRuntimeSession(),
    backendBaseUrl: backend,
    launcherVersion: "1.4.0",
    requestConfirmation: (owner, id) => {
      if (onConfirm) onConfirm(service, owner, id);
      else service.confirm(owner, id, customerBearer);
    },
  });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url: String(url), headers: options.headers, method: options.method ?? "GET",
      body, redirect: options.redirect });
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
        authorization: { ...authorization, keyEnvelope: responseEnvelope },
      }, statusCode: 201 }, { status: 201 });
    }
    const start = options.method === "POST";
    if (start) await onStart?.();
    if (start && !startStatus) throw new Error("connection lost");
    if (start && startStatus !== 201) {
      return Response.json({ error: { code: startCode, message: "private error details" } }, { status: startStatus });
    }
    return Response.json({
      runGroup: { id: executionId, requestId: "private-id", status: state.status, createdAt: timestamp, finishedAt: null,
        summary: { total: 2, queued: 0, running: 2, paused: 0, succeeded: 0, failed: 0, cancelled: 0, interrupted: 0 } },
      product: { ...identity, privateField: "should be dropped" },
      deviceExecutions: [
        { id: "55555555-5555-4555-8555-555555555555", adbSerial: intent.devices[0].adbSerial, status: "RUNNING",
          createdAt: timestamp, startedAt: timestamp, finishedAt: null, terminalError: null },
        { id: "66666666-6666-4666-8666-666666666666", adbSerial: intent.devices[1].adbSerial, status: "RUNNING",
          createdAt: timestamp, startedAt: timestamp, finishedAt: null, terminalError: null },
      ],
      authorization: { executionId, state: "ACTIVE", refreshAfter: timestamp, expiresAt: timestamp,
        runtimeSessionId, lease: authorization.lease },
    }, { status: start ? 201 : 200 });
  });
  return { service: {
    ...service,
    start: (owner, request, token, id = randomUUID()) => service.start(owner, request, token, id),
  }, sender, requests, inspected, state };
}

test("Product Run prepares, authorizes, and starts using separate credentials and projects IPC data", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const { service, sender, requests, inspected } = productFixture(t);
  const result = await service.start(sender, intent, customerBearer);
  assert.equal(result.ok, true);
  assert.equal(result.snapshot.runGroup.id, executionId);
  assert.deepEqual(result.snapshot.product, identity);
  assert.deepEqual(result.snapshot.authorization, { state: "ACTIVE", refreshAfter: timestamp, expiresAt: timestamp });
  assert.equal(Object.hasOwn(result.snapshot.runGroup, "requestId"), false);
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

test("Product Run never resends an uncertain start and allows its sender to read the known group", async (t) => {
  const writeConnection = await useConnectionFile(t);
  await writeConnection(runtimeBearer);
  const { service, sender, requests } = productFixture(t, { startStatus: 0 });
  assert.deepEqual(await service.start(sender, intent, customerBearer),
    { ok: false, error: { phase: "start", code: "START_UNCERTAIN", runGroupId: executionId } });
  assert.equal(requests.length, 3);
  const nextToken = "s".repeat(43);
  await writeConnection(nextToken);
  assert.equal((await service.read(sender, executionId, customerBearer)).ok, true);
  assert.equal(requests[3].headers.Authorization, "Bearer " + nextToken);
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

test("Product Run does not send a Customer token over remote plain HTTP", async (t) => {
  await (await useConnectionFile(t))(runtimeBearer);
  const { service, sender, requests } = productFixture(t, { backend: "http://backend.example/api/v1" });
  assert.deepEqual(await service.start(sender, intent, customerBearer),
    { ok: false, error: { phase: "authorize", code: "BACKEND_AUTHORIZATION_FAILED" } });
  assert.deepEqual(requests.map(({ url }) => url), [apiBaseUrl + "/product-sessions"]);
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
  assert.equal((await service.start({}, intent, customerBearer)).error.code, "RUNTIME_BUSY");
  const replace = t.mock.fn(async () => "installed");
  await assert.rejects(service.withPackageChange(identity.productId, replace), /prepared to run/);
  authorization.resolve();
  assert.equal((await started).ok, true);
  assert.equal(requests.filter(({ url }) => url.endsWith("/product-runs")).length, 1);
  await assert.rejects(service.withPackageChange(identity.productId, replace), /active or unconfirmed run/);
  assert.equal(replace.mock.callCount(), 0);
  state.status = "SUCCEEDED";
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

test("invalid installation and oversized intents never call either service", async (t) => {
  const { service, sender, requests } = productFixture(t, { unavailable: true });
  assert.equal((await service.start(sender, intent, customerBearer)).error.code, "PACKAGE_NOT_READY");
  const inputs = Object.fromEntries(Array.from({ length: 100 }, (_, index) => ["field" + index, "é".repeat(10_000)]));
  const oversized = { ...intent, devices: [0, 1, 2].map((index) => ({ adbSerial: "device-" + index, inputs })) };
  assert.equal((await service.start(sender, oversized, customerBearer)).error.code, "PAYLOAD_TOO_LARGE");
  assert.equal(requests.length, 0);
});

test("encoding a package directory matches Runtime rules on Windows and Linux", () => {
  assert.equal(encodePackageDirectory(root), "C%3A%5CUser%27s%20Documents%5Cti%E1%BA%BFng%20Vi%E1%BB%87t%5Cproducts");
  assert.equal(encodePackageDirectory("/home/a (test)!/products"), "%2Fhome%2Fa%20%28test%29%21%2Fproducts");
  assert.throws(() => encodePackageDirectory("é".repeat(700)), /Invalid package directory/);
});
