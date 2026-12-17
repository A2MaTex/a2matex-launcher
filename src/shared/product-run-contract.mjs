import { hasFields, isPackageIdentity } from "./package-contract.mjs";

const activeRunStatuses = new Set(["QUEUED", "RUNNING", "PAUSED"]);

export function isProductRunAction(action) {
  return action === "PAUSE" || action === "RESUME" || action === "CANCEL";
}

export function isActiveProductRun(snapshot) {
  return activeRunStatuses.has(snapshot?.runGroup?.status);
}

export function isADBSerial(serial) {
  return typeof serial === "string" && serial.length > 0 &&
    !/[\s\p{Cc}\p{Cs}]/u.test(serial);
}

export function isProductRunIntent(intent) {
  const fields = intent?.channel === "PRIVATE" ? ["package", "devices", "channel"] : ["package", "devices"];
  if (!hasFields(intent, fields) ||
      !hasFields(intent.package, ["productId", "releaseId", "version", "packageHash"]) ||
      !isPackageIdentity(intent.package) ||
      !Array.isArray(intent.devices) || intent.devices.length === 0) return false;

  const serials = new Set();
  for (const device of intent.devices) {
    if (!hasFields(device, ["adbSerial", "inputs"]) ||
        !isADBSerial(device.adbSerial) || serials.has(device.adbSerial)) return false;
    serials.add(device.adbSerial);

    const { inputs } = device;
    if (!inputs || Object.getPrototypeOf(inputs) !== Object.prototype) return false;
    const entries = Object.entries(inputs);
    if (entries.length > 100 || !entries.every(([name, value]) =>
      /^[a-z][a-zA-Z0-9]{0,99}$/.test(name) &&
      ((typeof value === "string" && value.length <= 10_000) ||
        typeof value === "boolean" || Number.isFinite(value))
    )) return false;
  }
  return true;
}
