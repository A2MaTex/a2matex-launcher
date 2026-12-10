import { isProductId, isTimestamp } from "../../shared/package-contract.mjs";

const productsUrl = "https://api.a2matex.com/api/v1/marketplace/products/";

export async function readMarketplaceProduct(productId) {
  if (!isProductId(productId)) return { ok: false, code: "INVALID_PRODUCT" };
  try {
    const response = await fetch(productsUrl + productId, {
      headers: { Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return { ok: false, code: response.status === 404 ? "NOT_FOUND" : "UNAVAILABLE" };
    }
    const product = (await response.json())?.data;
    const release = product?.currentRelease;
    if (product?.id !== productId || typeof product.name !== "string" || typeof product.description !== "string" ||
        typeof product.shortDescription !== "string" || typeof product.publisher?.displayName !== "string" ||
        typeof release?.version !== "string" || !isTimestamp(release.publishedAt) ||
        typeof release.minimumLauncherVersion !== "string" || typeof release.minimumRuntimeVersion !== "string") {
      return { ok: false, code: "UNAVAILABLE" };
    }
    const offer = product.minimumSubscriptionOffer;
    return { ok: true, product: {
      name: product.name,
      publisher: product.publisher.displayName,
      description: product.description || product.shortDescription,
      usageInstructions: typeof product.usageInstructions === "string" ? product.usageInstructions : "",
      version: release.version,
      publishedAt: release.publishedAt,
      minimumLauncherVersion: release.minimumLauncherVersion,
      minimumRuntimeVersion: release.minimumRuntimeVersion,
      subscription: typeof offer?.priceAmount === "string" && /^[0-9]{1,19}$/.test(offer.priceAmount) &&
        Number.isSafeInteger(offer.durationDays) && offer.durationDays > 0
        ? { priceAmount: offer.priceAmount, durationDays: offer.durationDays } : null,
    } };
  } catch {
    return { ok: false, code: "UNAVAILABLE" };
  }
}
