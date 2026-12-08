import { ProductEventStreamError } from "./product-event-stream.mjs";

export function applyProductRunSnapshot(run, snapshot) {
  const cursor = BigInt(snapshot.cursor);
  if (run.snapshotStateCursor !== undefined && cursor < BigInt(run.snapshotStateCursor)) return false;
  if (run.snapshot && cursor <= BigInt(run.snapshot.cursor)) return false;
  run.snapshot = snapshot;
  run.snapshotStateCursor = snapshot.cursor;
  return true;
}

export function applyProductRunEvent(run, event) {
  const ignored = { changed: false, refresh: false, advanced: false };
  const { cursor, type, payload, deviceExecutionId, occurredAt } = event;
  if (run.processedCursor !== undefined && BigInt(cursor) <= BigInt(run.processedCursor)) return ignored;
  const result = { ...ignored, advanced: true };
  if (event.runGroupId === run.executionId) {
    const snapshot = run.snapshot;
    if (!snapshot) throw new ProductEventStreamError("PRODUCT_SNAPSHOT_UNAVAILABLE");
    if (type === "PUBLISHER_MESSAGE") {
      const device = snapshot.deviceExecutions.find(({ id }) => id === deviceExecutionId);
      if (!device) throw new ProductEventStreamError("INVALID_PRODUCT_EVENT");
      const messages = run.messages ?? [];
      if (messages.length === 100) run.messagesTruncated = true;
      run.messages = [...messages.slice(-99), { cursor, occurredAt, deviceExecutionId, adbSerial: device.adbSerial, ...payload }];
      result.changed = true;
    } else if (BigInt(cursor) > BigInt(run.snapshotStateCursor)) {
      switch (type) {
        case "RUN_GROUP_STATE_CHANGED":
          run.snapshot = { ...snapshot, runGroup: { ...snapshot.runGroup, status: payload.status } };
          result.refresh = true;
          break;
        case "DEVICE_EXECUTION_STATE_CHANGED": {
          const index = snapshot.deviceExecutions.findIndex(({ id }) => id === deviceExecutionId);
          if (index < 0) throw new ProductEventStreamError("INVALID_PRODUCT_EVENT");
          const devices = snapshot.deviceExecutions.slice();
          devices[index] = { ...devices[index], status: payload.status, terminalError: payload.error ?? null };
          run.snapshot = { ...snapshot, deviceExecutions: devices };
          result.refresh = true;
          break;
        }
        case "AUTHORIZATION_STATE_CHANGED":
        case "AUTHORIZATION_RENEWAL_REQUIRED": {
          const authorization = type === "AUTHORIZATION_STATE_CHANGED" ? payload : payload.authorization;
          if (authorization.runtimeSessionId !== snapshot.authorization.runtimeSessionId ||
              authorization.leaseFamilyId !== snapshot.authorization.leaseFamilyId) {
            throw new ProductEventStreamError("INVALID_PRODUCT_EVENT");
          }
          run.snapshot = { ...snapshot, authorization };
          break;
        }
      }
      run.snapshotStateCursor = cursor;
      result.changed = true;
    }
  }
  run.processedCursor = cursor;
  return result;
}
