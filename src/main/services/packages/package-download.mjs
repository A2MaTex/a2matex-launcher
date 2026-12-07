import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { httpsUrl } from "../../../shared/package-contract.mjs";

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export function storageOrigins(config = "") {
  return new Set(config.split(",").map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const url = httpsUrl(entry);
    if (!url || url.pathname !== "/" || url.search) {
      throw new Error("Configure package storage as a list of HTTPS origins.");
    }
    return url.origin;
  }));
}

export async function downloadPackage({ authorization, file, origins, signal, fetchFile, report }) {  
  let url = httpsUrl(authorization.downloadUrl);
  
  let response;
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (!url) throw new Error("Package storage returned an invalid HTTPS URL.");
    if (!origins.has(url.origin)) {
      throw new Error(`Package storage origin is not configured for this Launcher: ${url.origin}`);
    }
    if (Date.parse(authorization.expiresAt) <= Date.now()) {
      throw new Error("The download authorization expired. Try again for a fresh link.");
    }
    try {
      response = await fetchFile(url, { redirect: "manual", credentials: "omit", signal });
    } catch {
      signal.throwIfAborted();
      throw new Error("Could not connect to package storage.");
    }
    if (!REDIRECTS.has(response.status)) break;

    const target = response.headers.get("location");
    await response.body?.cancel().catch(() => {});
    url = target && URL.canParse(target, url) ? httpsUrl(new URL(target, url).href) : null;
    response = null;
  }

  if (response?.status !== 200 || !response.body) {
    await response?.body?.cancel().catch(() => {});
    throw new Error(response?.status === 403
      ? "Package storage denied the download. Try again for a fresh link."
      : "Package storage could not provide the download.");
  }

  const expected = Number(authorization.packageSizeBytes);
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) !== expected)) {
    await response.body.cancel().catch(() => {});
    throw new Error("The download size differs from the authorized size.");
  }

  let received = 0;
  let lastUpdate = 0;
  const hash = createHash("sha256");
  for await (const chunk of Readable.fromWeb(response.body, { signal })) {
    signal.throwIfAborted();
    received += chunk.length;
    if (received > expected) throw new Error("The download exceeded the authorized size.");
    await file.writeFile(chunk);
    hash.update(chunk);
    if (received === expected || Date.now() - lastUpdate >= 100) {
      lastUpdate = Date.now();
      report("DOWNLOADING", received);
    }
  }

  report("VERIFYING", received);
  if (received !== expected || hash.digest("hex") !== authorization.package.packageHash) {
    throw new Error("The downloaded package failed its size or SHA-256 check.");
  }
  await file.sync();
}
