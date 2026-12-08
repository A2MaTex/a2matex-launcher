import { isADBSerial } from "../../../shared/product-run-contract.mjs";
import { isPackageIdentity, isProductId, isTimestamp, samePackageIdentity } from "../../../shared/package-contract.mjs";

const statuses = new Set(["QUEUED", "RUNNING", "PAUSED", "SUCCEEDED", "FAILED", "TIMED_OUT", "CANCELLED", "INTERRUPTED"]);
const authorizationStates = new Set(["ACTIVE", "RENEWAL_REQUIRED", "EXPIRING", "EXPIRED", "ENDED"]);
const terminalCodes = new Set([
  "DEVICE_NOT_FOUND", "DEVICE_OFFLINE", "DEVICE_UNAUTHORIZED", "DEVICE_NOT_READY",
  "DEVICE_DISCONNECTED", "EXECUTION_INTERRUPTED", "COMMAND_FAILED",
]);
const summaryFields = ["total", "queued", "running", "paused", "succeeded", "failed", "cancelled", "interrupted"];
const isOptionalTimestamp = (value) => value === null || isTimestamp(value);

export function isProductDeviceErrorCode(code) {
  return terminalCodes.has(code);
}

export function isProductCursor(value) {
  return typeof value === "string" && /^[1-9][0-9]{0,18}$/.test(value) &&
    BigInt(value) <= 9_223_372_036_854_775_807n;
}

export function parseProductAuthorization(value, runGroupId) {
  const { executionId, state, runtimeSessionId, leaseFamilyId, sequence, refreshAfter, expiresAt } = value ?? {};
  if (!isProductId(executionId) || executionId !== runGroupId || !authorizationStates.has(state) ||
      !isProductId(runtimeSessionId) || !isProductId(leaseFamilyId) ||
      !Number.isInteger(sequence) || sequence < 1 || sequence > 2_147_483_647 ||
      !isTimestamp(refreshAfter) || !isTimestamp(expiresAt) || expiresAt <= refreshAfter) return null;
  return { executionId, state, runtimeSessionId, leaseFamilyId, sequence, refreshAfter, expiresAt };
}

export function parseProductSnapshot(value, runGroupId, expectedPackage) {
  const { cursor, runGroup, deviceExecutions, authorization, product } = value ?? {};
  if (!isProductCursor(cursor) || !isProductId(runGroup?.id) ||
      (runGroupId !== undefined && runGroup.id !== runGroupId) ||
      !isProductId(runGroup.requestId) || !statuses.has(runGroup.status) ||
      !isTimestamp(runGroup.createdAt) || !isOptionalTimestamp(runGroup.finishedAt) ||
      !isPackageIdentity(product) || (expectedPackage !== undefined && !samePackageIdentity(product, expectedPackage)) ||
      !Array.isArray(deviceExecutions) ||
      !summaryFields.every((field) => Number.isSafeInteger(runGroup.summary?.[field]) && runGroup.summary[field] >= 0)) {
    return null;
  }
  const auth = parseProductAuthorization(authorization, runGroup.id);
  if (!auth) return null;
  const devices = [];
  for (const device of deviceExecutions) {
    if (!isProductId(device?.id) || !isADBSerial(device.adbSerial) || !statuses.has(device.status) ||
        !isTimestamp(device.createdAt) || !isOptionalTimestamp(device.startedAt) ||
        !isOptionalTimestamp(device.finishedAt)) return null;
    const { id, adbSerial, status, createdAt, startedAt, finishedAt, terminalError } = device;
    const code = isProductDeviceErrorCode(terminalError?.code) ? terminalError.code : "COMMAND_FAILED";
    devices.push({ id, adbSerial, status, createdAt, startedAt, finishedAt, terminalError: terminalError ? { code } : null });
  }
  const { productId, releaseId, version, packageHash } = product;
  return {
    cursor,
    runGroup: {
      id: runGroup.id,
      requestId: runGroup.requestId,
      status: runGroup.status,
      createdAt: runGroup.createdAt,
      finishedAt: runGroup.finishedAt,
      summary: Object.fromEntries(summaryFields.map((field) => [field, runGroup.summary[field]])),
    },
    product: { productId, releaseId, version, packageHash },
    deviceExecutions: devices,
    authorization: auth,
  };
}

export function projectProductRun(snapshot) {
  const { id, status, createdAt, finishedAt, summary } = snapshot.runGroup;
  const { state, refreshAfter, expiresAt } = snapshot.authorization;
  return {
    runGroup: { id, status, createdAt, finishedAt, summary },
    product: snapshot.product,
    deviceExecutions: snapshot.deviceExecutions,
    authorization: { state, refreshAfter, expiresAt },
  };
}
