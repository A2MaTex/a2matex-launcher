export async function fetchExpiredLicenses(get, signal) {
  const expired = new Map();
  let totalPages;
  for (let page = 1; ; page++) {
    signal.throwIfAborted();
    const response = await get("/entitlements/me", { params: { page, limit: 100 }, signal });
    const data = response.data?.data;
    if (!Array.isArray(data?.items) || !Number.isSafeInteger(data.totalPages) || data.totalPages < 0) {
      throw new Error("Invalid entitlements response.");
    }
    for (const item of data.items) {
      if (item.status === "EXPIRED") expired.set(item.id, item);
    }
    totalPages = Math.min(totalPages ?? data.totalPages, data.totalPages);
    if (page >= totalPages) return [...expired.values()];
  }
}

export function licenseRenewalUrl(productId) {
  return `https://a2matex.com/products/${encodeURIComponent(productId)}`;
}
