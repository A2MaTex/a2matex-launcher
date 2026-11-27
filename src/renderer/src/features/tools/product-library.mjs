import { isInstallRecord, isPackageHash, isProductId, isTimestamp } from "../../../../shared/package-contract.mjs";

export function readLibrary(value) {
  if (!Array.isArray(value?.items)) throw new Error("The server returned an invalid product library.");
  const ids = new Set();
  for (const item of value.items) {
    if (!isProductId(item?.productId) || ids.has(item.productId) ||
        (item.name !== null && typeof item.name !== "string") ||
        (item.shortDescription !== null && typeof item.shortDescription !== "string") ||
        (item.thumbnailUrl !== null && typeof item.thumbnailUrl !== "string") ||
        typeof item.publisherDisplayName !== "string" ||
        !isTimestamp(item.entitlement?.startsAt) ||
        (item.entitlement.expiresAt !== null && !isTimestamp(item.entitlement.expiresAt)) ||
        !isProductId(item.currentRelease?.id) || typeof item.currentRelease.version !== "string" ||
        !isPackageHash(item.currentRelease.packageHash) || !isTimestamp(item.currentRelease.publishedAt)) {
      throw new Error("The server returned an invalid product library.");
    }
    ids.add(item.productId);
  }
  return value.items;
}

export function canUseProduct(product, now = Date.now()) {
  const { startsAt, expiresAt } = product.entitlement;
  return Date.parse(startsAt) <= now && (expiresAt === null || Date.parse(expiresAt) > now);
}

export function packageAction(product, local) {
  if (local?.status === "busy" || local?.status === "unavailable") return null;
  if (local?.syncPending) return "Sync";
  if (local?.status === "corrupt") return "Repair";
  if (local?.status !== "valid" || !isInstallRecord(local.record, product.productId)) return "Download";
  const { id, version, packageHash } = product.currentRelease;
  const installed = local.inspection?.package ?? local.record;
  return installed.releaseId === id && installed.version === version && installed.packageHash === packageHash
    ? "Run Tool"
    : "Update";
}
