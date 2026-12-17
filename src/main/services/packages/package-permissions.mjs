import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import path from "node:path";
import { json } from "node:stream/consumers";
import { fromBufferPromise } from "yauzl";
import { isPackageIdentity, PACKAGE_SIZE_LIMIT, packageRef } from "../../../shared/package-contract.mjs";

// Runtime omits requirements for packages without network access. Read only
// the manifest from the exact archive snapshot it successfully inspected.
async function manifestCapabilities(root, ref, identity) {
  if (ref !== packageRef(identity.productId)) throw new Error("Invalid package path.");
  const file = await open(path.join(root, ref), "r");
  let bytes;
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > PACKAGE_SIZE_LIMIT) throw new Error("Invalid package size.");
    bytes = Buffer.alloc(info.size);
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset);
      if (!bytesRead) throw new Error("Incomplete package.");
      offset += bytesRead;
    }
  } finally {
    await file.close();
  }
  if (createHash("sha256").update(bytes).digest("hex") !== identity.packageHash) {
    throw new Error("Package changed during inspection.");
  }
  const zip = await fromBufferPromise(bytes, { strictFileNames: true });
  try {
    let manifest;
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName !== "manifest.json") continue;
      if (manifest || entry.uncompressedSize > 2 * 1024 * 1024) throw new Error("Invalid manifest.");
      manifest = entry;
    }
    if (!manifest) throw new Error("Missing manifest.");
    return (await json(await zip.openReadStreamPromise(manifest))).requiredCapabilities;
  } finally {
    zip.close();
  }
}

export async function packagePermissions(data, root, ref) {
  const direct = Object.hasOwn(data, "requiredCapabilities");
  const nested = Object.hasOwn(data, "requirements");
  let capabilities = direct ? data.requiredCapabilities : data.requirements?.capabilities;
  if (!direct && !nested) {
    if (!isPackageIdentity(data.package)) {
      throw new Error("Update Runtime to check the permissions this tool requires.");
    }
    try {
      capabilities = await manifestCapabilities(root, ref, data.package);
    } catch {
      throw new Error("Could not verify tool permissions. Refresh or repair the installation.");
    }
  }
  if (!Array.isArray(capabilities) || !capabilities.every((capability) =>
    typeof capability === "string" && capability.length <= 255 && /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(capability))) {
    throw new Error("Runtime returned invalid tool permissions.");
  }
  if (direct && nested) {
    const other = data.requirements?.capabilities;
    if (!Array.isArray(other) || other.length !== capabilities.length ||
        !other.every((value) => capabilities.includes(value)) || !capabilities.every((value) => other.includes(value))) {
      throw new Error("Runtime returned conflicting tool permissions.");
    }
  }
  return capabilities;
}
