import { isADBSerial } from "../../../shared/product-run-contract.mjs";
import { isProductId, isTimestamp, samePackageIdentity } from "../../../shared/package-contract.mjs";

const statuses = new Set(["QUEUED", "RUNNING", "PAUSED", "SUCCEEDED", "FAILED", "TIMED_OUT", "CANCELLED", "INTERRUPTED"]);
const authorizationStates = new Set(["ACTIVE", "RENEWAL_REQUIRED", "EXPIRING", "EXPIRED", "ENDED"]);
const terminalCodes = new Set([
  "DEVICE_NOT_FOUND", "DEVICE_OFFLINE", "DEVICE_UNAUTHORIZED", "DEVICE_NOT_READY",
  "DEVICE_DISCONNECTED", "EXECUTION_INTERRUPTED", "COMMAND_FAILED",
]);
const summaryFields = ["total", "queued", "running", "paused", "succeeded", "failed", "cancelled", "interrupted"];
const isOptionalTimestamp = (value) => value === null || isTimestamp(value);

export function projectProductRun(snapshot, runGroupId, expectedPackage) {
  const { runGroup, deviceExecutions, authorization, product } = snapshot ?? {};
  if (runGroup?.id !== runGroupId || !statuses.has(runGroup.status) ||
      !isTimestamp(runGroup.createdAt) || !isOptionalTimestamp(runGroup.finishedAt) ||
      !samePackageIdentity(product, expectedPackage) || !Array.isArray(deviceExecutions) ||
      !authorizationStates.has(authorization?.state) || !isTimestamp(authorization.refreshAfter) ||
      !isTimestamp(authorization.expiresAt) || authorization.executionId !== runGroupId ||
      !summaryFields.every((field) => Number.isSafeInteger(runGroup.summary?.[field]) && runGroup.summary[field] >= 0)) {
    return null;
  }
  const devices = [];
  for (const device of deviceExecutions) {
    if (!isProductId(device?.id) || !isADBSerial(device.adbSerial) || !statuses.has(device.status) ||
        !isTimestamp(device.createdAt) || !isOptionalTimestamp(device.startedAt) ||
        !isOptionalTimestamp(device.finishedAt)) return null;
    const { id, adbSerial, status, createdAt, startedAt, finishedAt, terminalError } = device;
    const code = terminalCodes.has(terminalError?.code) ? terminalError.code : "COMMAND_FAILED";
    devices.push({ id, adbSerial, status, createdAt, startedAt, finishedAt, terminalError: terminalError ? { code } : null });
  }
  const { productId, releaseId, version, packageHash } = product;
  return {
    runGroup: {
      id: runGroup.id,
      status: runGroup.status,
      createdAt: runGroup.createdAt,
      finishedAt: runGroup.finishedAt,
      summary: Object.fromEntries(summaryFields.map((field) => [field, runGroup.summary[field]])),
    },
    product: { productId, releaseId, version, packageHash },
    deviceExecutions: devices,
    authorization: { state: authorization.state, refreshAfter: authorization.refreshAfter, expiresAt: authorization.expiresAt },
  };
}
