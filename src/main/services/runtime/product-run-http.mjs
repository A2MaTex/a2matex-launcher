export const PRODUCT_RUN_BODY_LIMIT = 4 * 1024 * 1024;

export function encodePackageDirectory(directory) {
  const encoded = encodeURIComponent(directory).replace(/[!'()*]/g,
    (character) => "%" + character.charCodeAt(0).toString(16).toUpperCase());
  if (encoded.length === 0 || encoded.length > 4096) throw new Error("Invalid package directory.");
  return encoded;
}

export function boundedJSON(value, limit) {
  const body = JSON.stringify(value);
  if (Buffer.byteLength(body) > limit) throw new RangeError("Product run payload is too large.");
  return body;
}
