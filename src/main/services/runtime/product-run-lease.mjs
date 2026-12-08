import { hasFields, isPackageHash, isProductId, isTimestamp } from "../../../shared/package-contract.mjs";

const identityFields = ["leaseFamilyId", "executionId", "entitlementId", "userId", "productId", "releaseId", "runtimeSessionId"];
const hashFields = ["packageHash", "runtimeKeyThumbprint"];
const timeFields = ["issuedAt", "notBefore", "refreshAfter", "expiresAt"];
const claimsFields = ["leaseId", "sequence", ...identityFields, ...hashFields, ...timeFields];

// These claims are metadata from an authenticated Backend response. Runtime verifies the signature.
export function readLeaseMetadata(authorization, sampledAt) {
  const { lease, serverTime } = authorization ?? {};
  if (typeof lease !== "string" || lease.length > 8192 || !isTimestamp(serverTime) ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(lease)) return null;

  const encoded = lease.split(".")[1];
  const decoded = Buffer.from(encoded, "base64url");
  if (decoded.toString("base64url") !== encoded) return null;
  let claims;
  try {
    claims = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decoded));
  } catch {
    return null;
  }
  if (!hasFields(claims, claimsFields) || !isProductId(claims.leaseId) ||
      !identityFields.every(field => isProductId(claims[field])) || !hashFields.every(field => isPackageHash(claims[field])) ||
      !Number.isInteger(claims.sequence) || claims.sequence < 1 || claims.sequence > 2_147_483_647 ||
      !timeFields.every(field => Number.isSafeInteger(claims[field]) && claims[field] >= 0 && claims[field] <= 253_402_300_799) ||
      claims.issuedAt > claims.notBefore || claims.notBefore >= claims.refreshAfter || claims.refreshAfter >= claims.expiresAt) return null;
  return { claims, serverTimeMs: Date.parse(serverTime), sampledAt };
}

export function leaseRemaining(lease, deadline, now) {
  return lease.claims[deadline] * 1000 - lease.serverTimeMs - Math.max(0, now - lease.sampledAt);
}

export function isInitialProductLease(lease, prepared) {
  const claims = lease?.claims;
  return claims?.sequence === 1 && claims.executionId === prepared.executionId &&
    claims.runtimeSessionId === prepared.runtimeSessionId && claims.runtimeKeyThumbprint === prepared.runtimeKeyThumbprint &&
    claims.productId === prepared.package.productId && claims.releaseId === prepared.package.releaseId &&
    claims.packageHash === prepared.package.packageHash;
}

export function isAdvancingProductLease(lease, base) {
  const claims = lease?.claims;
  return claims && claims.leaseId !== base.leaseId && claims.sequence > base.sequence &&
    claims.refreshAfter > base.refreshAfter && claims.expiresAt > base.expiresAt &&
    [...identityFields, ...hashFields].every(field => claims[field] === base[field]);
}

export function authorizationMatchesLease(view, claims) {
  return view?.executionId === claims.executionId && view.runtimeSessionId === claims.runtimeSessionId &&
    view.leaseFamilyId === claims.leaseFamilyId && view.sequence === claims.sequence &&
    Date.parse(view.refreshAfter) === claims.refreshAfter * 1000 && Date.parse(view.expiresAt) === claims.expiresAt * 1000;
}
