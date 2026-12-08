import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { createRuntimeSession } from "../src/main/services/runtime/runtime-session.mjs";

const apiBaseUrl = "http://127.0.0.1:6810/api/v1";
const sessionToken = "r".repeat(43);
const runGroupId = "11111111-1111-4111-8111-111111111111";
const deviceExecutionId = "22222222-2222-4222-8222-222222222222";
const occurredAt = "2026-12-08T03:00:00.000Z";
const authorization = {
  executionId: runGroupId, state: "ACTIVE", runtimeSessionId: "33333333-3333-4333-8333-333333333333",
  leaseFamilyId: "44444444-4444-4444-8444-444444444444", sequence: 1,
  refreshAfter: occurredAt, expiresAt: "2026-12-08T03:01:00.000Z",
};
const message = (cursor = "9007199254740993") => ({
  cursor, type: "PUBLISHER_MESSAGE", occurredAt, runGroupId, deviceExecutionId,
  payload: { outcome: "SUCCESS", message: "Đã chạy 👋\n<b>literal</b>" },
});
const frame = (event, nl = "\n") => `id: ${event.cursor}${nl}event: ${event.type}${nl}data: ${JSON.stringify(event)}${nl}${nl}`;

function bodyFixture() {
  let controller;
  let cancelled = false;
  const body = new ReadableStream({ start(value) { controller = value; }, cancel() { cancelled = true; } });
  return {
    enqueue: value => controller.enqueue(typeof value === "string" ? Buffer.from(value) : value),
    end: () => controller.close(),
    response: () => new Response(body, { headers: { "Content-Type": "text/event-stream; charset=utf-8" } }),
    get cancelled() { return cancelled; },
  };
}

function runtimeFixture(t, reply, productEventTimeouts) {
  const state = { connection: { apiBaseUrl, sessionToken, generation: 1 } };
  const runtime = createRuntimeSession({ readConnection: async () => state.connection, productEventTimeouts });
  const fetch = t.mock.method(globalThis, "fetch", (url, options) => url.endsWith("/runtime-info")
    ? Promise.resolve(Response.json({ runtimeVersion: "0.3.0", runtimeIrFormatVersions: [1] }))
    : Promise.resolve(reply(options)));
  async function open(options) {
    const stream = await runtime.openProductEventStream(options);
    t.after(stream.close);
    return stream;
  }
  return { state, runtime, fetch, open };
}

test("authenticates Product SSE and parses fragmented UTF-8 and the five public event types", async (t) => {
  const body = bodyFixture();
  const { open, fetch } = runtimeFixture(t, body.response);
  const stream = await open({ after: "9007199254740992", expectedGeneration: 1 });
  assert.equal(stream.generation, 1);
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [url, request] }) => [url, request.method, request.headers, request.body, request.redirect]), [
    [apiBaseUrl + "/runtime-info", "GET", { Authorization: "Bearer " + sessionToken }, undefined, "error"],
    [apiBaseUrl + "/product-events", "GET", {
      Authorization: "Bearer " + sessionToken, Accept: "text/event-stream", "Last-Event-ID": "9007199254740992",
    }, undefined, "error"],
  ]);

  const publisher = message();
  const group = { cursor: "9007199254741000", type: "RUN_GROUP_STATE_CHANGED", occurredAt, runGroupId, payload: { status: "RUNNING" } };
  const device = { ...group, cursor: "9007199254741001", type: "DEVICE_EXECUTION_STATE_CHANGED", deviceExecutionId,
    payload: { status: "FAILED", error: { code: "DEVICE_DISCONNECTED", message: "private text is discarded", retryable: false } } };
  const active = { ...group, cursor: "9007199254741002", type: "AUTHORIZATION_STATE_CHANGED", payload: authorization };
  const renewal = { ...group, cursor: "9223372036854775807", type: "AUTHORIZATION_RENEWAL_REQUIRED",
    payload: { reason: "ATTEMPT_BUDGET", authorization: { ...authorization, state: "RENEWAL_REQUIRED" } } };
  const wire = Buffer.from(": heartbeat\r\n\r\n" + frame(publisher, "\r\n"));
  const split = wire.indexOf(Buffer.from("👋")) + 2;
  const first = stream.events.next();
  body.enqueue(wire.subarray(0, split));
  body.enqueue(wire.subarray(split, -1));
  let yielded = false;
  void first.then(() => { yielded = true; });
  await wait(0);
  assert.equal(yielded, false);
  body.enqueue(wire.subarray(-1));
  body.enqueue([group, device, active, renewal].map(event => frame(event)).join(""));
  assert.deepEqual((await first).value, publisher);
  assert.deepEqual((await stream.events.next()).value, group);
  assert.deepEqual((await stream.events.next()).value, { ...device, payload: { status: "FAILED", error: { code: "DEVICE_DISCONNECTED" } } });
  assert.deepEqual((await stream.events.next()).value, active);
  assert.deepEqual((await stream.events.next()).value, renewal);
  await stream.events.return();
  assert.equal(body.cancelled, true);
});

test("a coalesced replay is pulled one event at a time and EOF signals disconnect", async (t) => {
  const body = bodyFixture();
  const { open, fetch } = runtimeFixture(t, body.response);
  const stream = await open();
  assert.equal(Object.hasOwn(fetch.mock.calls[1].arguments[1].headers, "Last-Event-ID"), false);
  const frames = Array.from({ length: 130 }, (_, index) => message(String(index + 1)));
  body.enqueue(frames.map(event => frame(event)).join(""));
  body.end();
  for (const event of frames) assert.deepEqual((await stream.events.next()).value, event);
  await assert.rejects(stream.events.next(), { code: "EVENT_STREAM_DISCONNECTED" });
});

test("rejects malformed frames, unsafe fields, invalid UTF-8 and oversized parser input", async (t) => {
  let body;
  const { open } = runtimeFixture(t, () => body.response());
  const valid = frame(message());
  const cases = [
    [valid.replace("id: 9007199254740993", "id: 9007199254740994"), "INVALID_PRODUCT_EVENT"],
    [valid.replace("event: PUBLISHER_MESSAGE", "event: RUN_GROUP_STATE_CHANGED"), "INVALID_PRODUCT_EVENT"],
    [frame({ ...message(), nodeId: "private" }), "INVALID_PRODUCT_EVENT"],
    [frame({ ...message(), payload: { ...message().payload, message: "\ud800" } }), "INVALID_PRODUCT_EVENT"],
    [frame({ ...message(), cursor: "9223372036854775808" }), "INVALID_PRODUCT_EVENT"],
    [Buffer.from(valid.replace("Đ", "X")).map(byte => byte === 88 ? 255 : byte), "INVALID_PRODUCT_EVENT"],
    [valid.replace("data: ", "data: " + " ".repeat(16 * 1024)), "EVENT_STREAM_LIMIT"],
    [":" + "x".repeat(64 * 1024), "EVENT_STREAM_LIMIT"],
  ];
  for (const [wire, code] of cases) {
    body = bodyFixture();
    const stream = await open();
    body.enqueue(wire);
    await assert.rejects(stream.events.next(), { code });
    assert.equal(body.cancelled, true);
  }
  body = bodyFixture();
  const partial = await open();
  body.enqueue(valid.slice(0, -1));
  body.end();
  await assert.rejects(partial.events.next(), { code: "INVALID_PRODUCT_EVENT" });
});

test("returns safe HTTP errors and leaves the observer slot free for a new request", async (t) => {
  let response;
  const { open, fetch } = runtimeFixture(t, () => response);
  for (const after of [0, "0", "01", "9223372036854775808"]) {
    await assert.rejects(open({ after }), { code: "INVALID_EVENT_CURSOR" });
  }
  assert.equal(fetch.mock.callCount(), 0);
  for (const [status, code] of [[400, "INVALID_EVENT_CURSOR"], [401, "RUNTIME_SESSION_CHANGED"],
    [410, "EVENT_CURSOR_EXPIRED"], [500, "PRODUCT_EVENTS_UNAVAILABLE"],
    [503, "PRODUCT_EVENTS_UNAVAILABLE"], [200, "INVALID_EVENT_STREAM"]]) {
    response = Response.json({ message: "private" }, { status });
    await assert.rejects(open({ after: "9007199254740993" }), { code, status });
    assert.equal(response.bodyUsed, true);
  }
});

test("single observer is fenced on Runtime replacement and reconnect uses the caller's processed cursor", async (t) => {
  let body = bodyFixture();
  const owner = new AbortController();
  const caller = new AbortController();
  const { open, state, runtime, fetch } = runtimeFixture(t, () => body.response());
  state.connection.closed = owner.signal;
  const stream = await open({ signal: caller.signal });
  await assert.rejects(open(), { code: "EVENT_STREAM_ALREADY_OPEN" });
  const reading = stream.events.next();
  state.connection = { ...state.connection, generation: 2, closed: undefined };
  assert.equal((await runtime.readRuntimeInfo()).generation, 2);
  await assert.rejects(reading, { code: "RUNTIME_SESSION_CHANGED" });
  assert.equal(body.cancelled, true);
  await assert.rejects(open({ after: "42", expectedGeneration: 1 }), { code: "RUNTIME_SESSION_CHANGED" });
  body = bodyFixture();
  const replacement = await open({ after: "9007199254740993", expectedGeneration: 2, signal: caller.signal });
  assert.equal(fetch.mock.calls.at(-1).arguments[1].headers["Last-Event-ID"], "9007199254740993");
  const waiting = replacement.events.next();
  caller.abort(new Error("private"));
  assert.deepEqual(await waiting, { done: true, value: undefined });
  assert.equal(body.cancelled, true);
  body = bodyFixture();
  const child = new AbortController();
  state.connection = { ...state.connection, generation: 3, closed: child.signal };
  const managed = await open();
  const managedRead = managed.events.next();
  child.abort();
  await assert.rejects(managedRead, { code: "RUNTIME_SESSION_CHANGED" });
});

test("opening timeout is separate from the heartbeat watchdog and heartbeats do not yield an event", async (t) => {
  let body;
  const { open } = runtimeFixture(t, ({ signal }) => body ? body.response() : new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }), { openMs: 25, idleMs: 180 });
  await assert.rejects(open(), { code: "EVENT_STREAM_OPEN_TIMEOUT" });
  body = bodyFixture();
  const stream = await open();
  const reading = stream.events.next();
  const send = async () => {
    await wait(100);
    body.enqueue(": heartbeat\n\n");
    await wait(100);
    body.enqueue(frame(message()));
  };
  const [result] = await Promise.all([reading, send()]);
  assert.deepEqual(result.value, message());
  await assert.rejects(stream.events.next(), { code: "EVENT_STREAM_IDLE" });
  assert.equal(body.cancelled, true);
});
