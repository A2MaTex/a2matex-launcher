import { hasFields, isProductId, isTimestamp } from "../../../shared/package-contract.mjs";
import { isProductCursor, isProductDeviceErrorCode, parseProductAuthorization } from "./product-run-view.mjs";

const MAX_EVENT_BYTES = 16 * 1024;
const MAX_FRAME_BYTES = 64 * 1024;
const MAX_PUBLISHER_MESSAGE_BYTES = 1024;
const envelopeFields = ["cursor", "type", "occurredAt", "runGroupId", "payload"];
const authorizationFields = ["executionId", "state", "runtimeSessionId", "leaseFamilyId", "sequence", "refreshAfter", "expiresAt"];
const groupStatuses = new Set(["RUNNING", "PAUSED", "SUCCEEDED", "FAILED", "CANCELLED", "INTERRUPTED"]);

export class ProductEventStreamError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function authorization(value, runGroupId) {
  return hasFields(value, authorizationFields) && parseProductAuthorization(value, runGroupId);
}

function parsePayload(type, payload, runGroupId) {
  switch (type) {
    case "RUN_GROUP_STATE_CHANGED": {
      if (hasFields(payload, ["status"]) && groupStatuses.has(payload.status)) return payload;
      break;
    }
    case "DEVICE_EXECUTION_STATE_CHANGED": {
      const { status, error } = payload ?? {};
      if (!groupStatuses.has(status) && status !== "QUEUED") break;
      if (hasFields(payload, ["status"])) return { status };
      if (hasFields(payload, ["status", "error"]) && (status === "FAILED" || status === "INTERRUPTED") &&
          hasFields(error, ["code", "message", "retryable"]) && isProductDeviceErrorCode(error.code) &&
          typeof error.message === "string" && error.message.length > 0 && error.retryable === false) {
        return { status, error: { code: error.code } };
      }
      break;
    }
    case "PUBLISHER_MESSAGE": {
      const { outcome, message } = payload ?? {};
      if (hasFields(payload, ["outcome", "message"]) && (outcome === "SUCCESS" || outcome === "FAILURE") &&
          typeof message === "string" && message.length > 0 && message.isWellFormed() && !message.includes("\0") &&
          Buffer.byteLength(message) <= MAX_PUBLISHER_MESSAGE_BYTES) return payload;
      break;
    }
    case "AUTHORIZATION_STATE_CHANGED": {
      const view = authorization(payload, runGroupId);
      if (view && ["ACTIVE", "EXPIRED", "ENDED"].includes(view.state)) return view;
      break;
    }
    case "AUTHORIZATION_RENEWAL_REQUIRED": {
      if (!hasFields(payload, ["authorization", "reason"])) break;
      const view = authorization(payload.authorization, runGroupId);
      if (view?.state === "RENEWAL_REQUIRED" && (payload.reason === "SCHEDULED" || payload.reason === "ATTEMPT_BUDGET")) {
        return { authorization: view, reason: payload.reason };
      }
      break;
    }
  }
  throw new ProductEventStreamError("INVALID_PRODUCT_EVENT");
}

function parseFrame(text) {
  const lines = text.split(/\r?\n/, 5);
  const [idLine, eventLine, dataLine] = lines;
  if (lines.length === 2 && idLine.startsWith(":")) return null;
  if (lines.length !== 4 || !idLine.startsWith("id: ") || !eventLine.startsWith("event: ") || !dataLine.startsWith("data: ")) {
    throw new ProductEventStreamError("INVALID_PRODUCT_EVENT");
  }

  const json = dataLine.slice(6);
  if (Buffer.byteLength(json) > MAX_EVENT_BYTES) throw new ProductEventStreamError("EVENT_STREAM_LIMIT");
  const event = JSON.parse(json);
  const { cursor, type, occurredAt, runGroupId, deviceExecutionId, payload } = event ?? {};
  const isDeviceEvent = type === "DEVICE_EXECUTION_STATE_CHANGED" || type === "PUBLISHER_MESSAGE";
  const fields = isDeviceEvent ? [...envelopeFields, "deviceExecutionId"] : envelopeFields;
  if (!hasFields(event, fields) || !isProductCursor(cursor) || cursor !== idLine.slice(4) || type !== eventLine.slice(7) ||
      !isTimestamp(occurredAt) || !isProductId(runGroupId) || (isDeviceEvent && !isProductId(deviceExecutionId))) {
    throw new ProductEventStreamError("INVALID_PRODUCT_EVENT");
  }
  return { ...event, payload: parsePayload(type, payload, runGroupId) };
}

async function* readEvents(reader, signal, onActivity) {
  const frame = Buffer.allocUnsafe(MAX_FRAME_BYTES);
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let length = 0;
  let lineStart = 0;
  while (!signal.aborted) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    for (let offset = 0; offset < chunk.length;) {
      signal.throwIfAborted();
      const lf = chunk.indexOf(10, offset);
      const end = lf < 0 ? chunk.length : lf + 1;
      if (length + end - offset > frame.length) throw new ProductEventStreamError("EVENT_STREAM_LIMIT");
      frame.set(chunk.subarray(offset, end), length);
      length += end - offset;
      offset = end;
      if (lf < 0) continue;
      const lineEnd = length - (frame[length - 2] === 13 ? 2 : 1);
      if (lineEnd !== lineStart) {
        lineStart = length;
        continue;
      }
      if (lineStart > 0) {
        let event;
        try {
          // Buffer UTF-8 bytes across reads until the entire frame is available.
          event = parseFrame(decoder.decode(frame.subarray(0, lineStart)));
        } catch (error) {
          if (error instanceof ProductEventStreamError) throw error;
          throw new ProductEventStreamError("INVALID_PRODUCT_EVENT");
        }
        onActivity();
        // Pull one event at a time so replay cannot build up a queue of parsed frames.
        if (event) yield event;
      }
      length = 0;
      lineStart = 0;
    }
  }
  signal.throwIfAborted();
  if (length) throw new ProductEventStreamError("INVALID_PRODUCT_EVENT");
  throw new ProductEventStreamError("EVENT_STREAM_DISCONNECTED");
}

export async function connectProductEventStream(connection, after, controller, { openMs = 5000, idleMs = 45_000 } = {}) {
  const { signal } = controller;
  const close = () => controller.abort(new ProductEventStreamError("EVENT_STREAM_CLOSED"));
  const headers = { Authorization: "Bearer " + connection.sessionToken, Accept: "text/event-stream" };
  if (after !== undefined) headers["Last-Event-ID"] = after;
  const opening = setTimeout(() => controller.abort(new ProductEventStreamError("EVENT_STREAM_OPEN_TIMEOUT")), openMs);
  let response;
  try {
    response = await fetch(connection.apiBaseUrl + "/product-events", { method: "GET", headers, redirect: "error", signal });
  } catch {
    signal.throwIfAborted();
    throw new ProductEventStreamError("EVENT_STREAM_DISCONNECTED");
  } finally {
    clearTimeout(opening);
  }

  if (signal.aborted || response.status !== 200 || !response.body ||
      response.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase() !== "text/event-stream") {
    await response.body?.cancel().catch(() => {});
    signal.throwIfAborted();
    const codes = { 400: "INVALID_EVENT_CURSOR", 401: "RUNTIME_SESSION_CHANGED", 410: "EVENT_CURSOR_EXPIRED" };
    const status = response.status;
    throw new ProductEventStreamError(codes[status] ?? (status === 200 ? "INVALID_EVENT_STREAM" : "PRODUCT_EVENTS_UNAVAILABLE"), status);
  }

  const reader = response.body.getReader();
  const watchdog = setTimeout(() => controller.abort(new ProductEventStreamError("EVENT_STREAM_IDLE")), idleMs);
  signal.addEventListener("abort", () => {
    clearTimeout(watchdog);
    void reader.cancel().catch(() => {}).finally(() => reader.releaseLock());
  }, { once: true });

  async function* events() {
    try {
      yield* readEvents(reader, signal, () => watchdog.refresh());
    } catch (error) {
      const failure = signal.aborted ? signal.reason : error instanceof ProductEventStreamError
        ? error : new ProductEventStreamError("EVENT_STREAM_DISCONNECTED");
      controller.abort(failure);
      if (failure.code !== "EVENT_STREAM_CLOSED") throw failure;
    } finally {
      close();
    }
  }
  return { generation: connection.generation, events: events(), close };
}
