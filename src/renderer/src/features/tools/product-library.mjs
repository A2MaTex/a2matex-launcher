import { isInstallRecord, isPackageHash, isProductId, isTimestamp } from "../../../../shared/package-contract.mjs";

export function readLibrary(value, channel = "PUBLIC") {
  if (!Array.isArray(value?.items)) throw new Error("The server returned an invalid product library.");
  const ids = new Set();
  return value.items.map((item) => {
    const beta = channel === "PRIVATE";
    const release = beta ? item?.currentBeta : item?.currentRelease;
    const owner = beta && item?.accessSource === "OWNER";
    const entitlement = item?.entitlement;
    const validAccess = owner ? entitlement === null :
      (!beta || item?.accessSource === "INVITATION") && isTimestamp(entitlement?.startsAt) &&
      (entitlement.expiresAt === null || isTimestamp(entitlement.expiresAt));
    if (!isProductId(item?.productId) || ids.has(item.productId) ||
        (item.name !== null && typeof item.name !== "string") ||
        (item.shortDescription !== null && typeof item.shortDescription !== "string") ||
        (item.thumbnailUrl !== null && typeof item.thumbnailUrl !== "string") ||
        typeof item.publisherDisplayName !== "string" ||
        !validAccess || !isProductId(release?.id) || typeof release.version !== "string" ||
        !isPackageHash(release.packageHash) || !isTimestamp(release.publishedAt)) {
      throw new Error("The server returned an invalid product library.");
    }
    ids.add(item.productId);
    return beta ? { ...item, channel, currentRelease: release } : item;
  });
}

export function canUseProduct(product, now = Date.now()) {
  if (product.channel === "PRIVATE" && product.accessSource === "OWNER") return true;
  const { startsAt, expiresAt } = product.entitlement;
  return Date.parse(startsAt) <= now && (expiresAt === null || Date.parse(expiresAt) > now);
}

export function packageAction(product, local) {
  if (local?.status === "busy" || local?.status === "unavailable") return null;
  if (local?.syncPending) return "Sync";
  if (local?.status === "corrupt") return "Repair";
  if (local?.status !== "valid" || !isInstallRecord(local.record, product.productId, product.channel)) return "Download";
  const { id, version, packageHash } = product.currentRelease;
  const installed = local.inspection?.package ?? local.record;
  return installed.releaseId === id && installed.version === version && installed.packageHash === packageHash
    ? "Run Tool"
    : "Update";
}
