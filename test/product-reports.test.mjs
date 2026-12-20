import assert from "node:assert/strict";
import { test } from "node:test";
import { createRuntimeSession } from "../src/main/services/runtime/runtime-session.mjs";
import { createProductRunService } from "../src/main/services/runtime/product-run-service.mjs";
import { parseProductReports } from "../src/main/services/runtime/product-run-view.mjs";
import { createReportReader } from "../src/renderer/src/features/tools/product-reports.mjs";

const runGroupId = crypto.randomUUID();
const page = {
  runGroupId, status: "FAILED", nextAfterOrdinal: null,
  columns: [{ name: "Số", type: "number" }, { name: "Passed", type: "boolean" }, { name: "__proto__", type: "string" }],
  devices: [{
    deviceExecutionId: crypto.randomUUID(), adbSerial: "emulator-5554", status: "FAILED",
    report: { updatedAt: "2026-12-18T03:30:00.000Z", values: { Passed: false, ["__proto__"]: "", Số: 0 } },
  }],
};

test("report parser preserves exact scalar values and rejects malformed or private fields", () => {
  assert.deepEqual(parseProductReports(page, runGroupId), page);
  assert.equal(parseProductReports(page, crypto.randomUUID()), null);
  for (const change of [
    p => p.columns.push(p.columns[0]),
    p => p.columns[0].name = " name ",
    p => p.devices[0].report.values.Số = Infinity,
    p => p.devices[0].report.values.Passed = "false",
    p => delete p.devices[0].report.values.__proto__,
    p => p.devices[0].report.updatedAt = "yesterday",
    p => p.devices[0].token = "secret",
    p => p.devices.push(p.devices[0]),
    p => p.nextAfterOrdinal = -1,
    p => p.status = "QUEUED",
  ]) {
    const copy = structuredClone(page);
    change(copy);
    assert.equal(parseProductReports(copy, runGroupId), null);
  }
  const empty = structuredClone(page);
  empty.devices[0].report = null;
  assert.deepEqual(parseProductReports(empty, runGroupId), empty);
  empty.columns = [];
  assert.deepEqual(parseProductReports(empty, runGroupId), empty);
});

test("Runtime report GET uses only local credentials and preserves cursor zero", async t => {
  const apiBaseUrl = "http://127.0.0.1:12345/api/v1";
  const sessionToken = "x".repeat(43);
  const session = createRuntimeSession({ readConnection: async () => ({ apiBaseUrl, sessionToken }) });
  const routes = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.deepEqual(options.headers, { Authorization: "Bearer " + sessionToken });
    assert.equal(options.method, "GET");
    assert.equal(options.body, undefined);
    routes.push(url.slice(apiBaseUrl.length));
    return Response.json(url.endsWith("/runtime-info") ? { runtimeVersion: "1.0.1", runtimeIrFormatVersions: [1] } : page);
  });
  const route = "/product-runs/" + runGroupId + "/reports?";
  await session.readProductReports(runGroupId);
  await session.readProductReports(runGroupId, { limit: 1, afterOrdinal: 0 });
  assert.deepEqual(routes, ["/runtime-info", route + "limit=20", "/runtime-info", route + "limit=1&afterOrdinal=0"]);
  for (const query of [{ limit: 101 }, { limit: 0 }, { afterOrdinal: -1 }, { afterOrdinal: 0.5 }]) {
    assert.throws(() => session.readProductReports(runGroupId, query));
  }
  await assert.rejects(session.readProductReports(runGroupId, { expectedGeneration: 99 }), { code: "RUNTIME_SESSION_CHANGED" });
});

test("historical reads require an attached sender, no live run, and cancel on detach", async t => {
  const profile = t.mock.method(globalThis, "fetch", async () => Response.json({ data: { id: crypto.randomUUID() } }));
  const response = { response: { status: 200 }, data: page };
  const runtime = { readProductReports: async () => response };
  const service = createProductRunService({ backendBaseUrl: "https://api.example.org", runtime });
  const sender = {};
  const query = { requestId: crypto.randomUUID(), runGroupId };
  assert.equal((await service.readReports(sender, query)).ok, false);
  assert.equal((await service.attachView(sender, "customer", crypto.randomUUID())).ok, true);
  assert.equal((await service.readReports({}, query)).ok, false);
  assert.equal((await service.readReports(sender, { ...query, token: "secret" })).ok, false);
  assert.deepEqual(await service.readReports(sender, query), { ok: true, page });
  for (const detach of [false, true]) {
    const pending = Promise.withResolvers();
    let signal;
    runtime.readProductReports = (_, options) => { signal = options.signal; return pending.promise; };
    const reading = service.readReports(sender, query);
    service.cancelReports({}, query);
    assert.equal(signal.aborted, false);
    if (detach) service.detachView(sender);
    else service.cancelReports(sender, query);
    assert.equal(signal.aborted, true);
    pending.resolve(response);
    assert.equal((await reading).ok, false);
  }
  assert.equal(profile.mock.callCount(), 1);
  service.shutdown();
});

test("terminal event coalesces one final read, preserves previous page on retry failure", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = Promise.withResolvers();
  const calls = [];
  const bridge = { readProductReports(query) {
    calls.push(query);
    if (calls.length === 1) return pending.promise;
    if (calls.length === 2) return { ok: true, page };
    return { ok: false, error: { code: "RUNTIME_UNAVAILABLE" } };
  } };
  let state;
  const reader = createReportReader({ bridge, runGroupId, status: "RUNNING", afterOrdinal: 0, publish: s => state = s });
  const first = reader.read();
  reader.finish();
  reader.finish();
  assert.equal(calls.length, 1);
  pending.resolve({ ok: true, page: { ...page, status: "RUNNING" } });
  await first;
  assert.equal(state.page, page);
  t.mock.timers.tick(10000);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].afterOrdinal, 0);
  await reader.read();
  assert.deepEqual(state, { page, error: "RUNTIME_UNAVAILABLE", loading: false });
  reader.dispose();
});

test("paused reads wait two seconds and disposal fences late results", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = Promise.withResolvers();
  let calls = 0;
  let cancelled;
  let state;
  const bridge = {
    readProductReports: () => ++calls === 1 ? { ok: true, page: { ...page, status: "PAUSED" } } : pending.promise,
    cancelProductReports: request => cancelled = request,
  };
  const reader = createReportReader({ bridge, runGroupId, publish: s => state = s });
  await reader.read();
  t.mock.timers.tick(1999);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  assert.equal(calls, 2);
  reader.dispose();
  assert.ok(cancelled.requestId);
  pending.resolve({ ok: true, page });
  await pending.promise;
  assert.equal(state.page.status, "PAUSED");
});
