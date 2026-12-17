export const PACKAGE_SIZE_LIMIT = 4 * 1024 * 1024;
export const PRODUCT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const PACKAGE_HASH = /^[a-f0-9]{64}$/;

const DOWNLOAD_FIELDS = ["package", "fileName", "packageSizeBytes", "downloadUrl", "expiresAt"];
const IDENTITY_FIELDS = ["productId", "releaseId", "version", "packageHash"];
export const RECORD_FIELDS = [...IDENTITY_FIELDS, "packageSizeBytes", "relativeFilePath", "downloadedAt"];

export function hasFields(value, fields) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field));
}

export function isProductId(value) {
  return typeof value === "string" && PRODUCT_ID.test(value);
}

export function isPackageHash(value) {
  return typeof value === "string" && PACKAGE_HASH.test(value);
}

export function isTimestamp(value) {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

function isSize(value) {
  return typeof value === "string" && /^[1-9][0-9]{0,6}$/.test(value) &&
    Number(value) <= PACKAGE_SIZE_LIMIT;
}

export function isPackageIdentity(value) {
  return isProductId(value?.productId) && isProductId(value.releaseId) &&
    typeof value.version === "string" && value.version.length <= 100 &&
    isPackageHash(value.packageHash);
}

export function samePackageIdentity(first, second) {
  return isPackageIdentity(first) && isPackageIdentity(second) &&
    IDENTITY_FIELDS.every((field) => first[field] === second[field]);
}

export function packageFolder(channel = "PUBLIC") {
  if (channel === "PRIVATE") return "share-products";
  if (channel === "PUBLIC") return "products";
  throw new Error("Invalid package channel.");
}

export function packageRef(productId) {
  return productId + "/package.a2m";
}

export function packagePath(productId, channel) {
  return packageFolder(channel) + "/" + packageRef(productId);
}

export function isInstallRecord(value, productId, channel) {
  return hasFields(value, RECORD_FIELDS) && isPackageIdentity(value) && value.productId === productId &&
    isSize(value.packageSizeBytes) && value.relativeFilePath === packagePath(productId, channel) &&
    isTimestamp(value.downloadedAt);
}

export function httpsUrl(value) {
  const url = typeof value === "string" && /^https:\/\//i.test(value) && URL.canParse(value)
    ? new URL(value)
    : null;
  return url && !url.username && !url.password && !url.hash ? url : null;
}

export function validateDownload(value, productId, now = Date.now()) {
  if (!hasFields(value, DOWNLOAD_FIELDS) || !hasFields(value.package, IDENTITY_FIELDS) ||
      !isPackageIdentity(value.package) || value.package.productId !== productId ||
      !isSize(value.packageSizeBytes) || !httpsUrl(value.downloadUrl) || !isTimestamp(value.expiresAt)) {
    throw new Error("The server returned invalid package download details.");
  }
  const name = value.fileName;
  if (typeof name !== "string" || name.length <= 4 || !name.endsWith(".a2m") ||
      /^[ .]/.test(name) || /[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/u.test(name) ||
      /[\uD800-\uDFFF]/u.test(name) || new TextEncoder().encode(name).length > 255 ||
      /^(?:CON|PRN|AUX|NUL|CLOCK\$|COM[0-9¹²³]|LPT[0-9¹²³])(?:[ .]|$)/i.test(name)) {
    throw new Error("The server returned an invalid package filename.");
  }
  if (Date.parse(value.expiresAt) <= now) {
    throw new Error("The download authorization expired. Try again for a fresh link.");
  }
  return value;
}
