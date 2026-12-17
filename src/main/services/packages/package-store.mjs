import path from "node:path";
import { lstat, mkdir, open, readdir, realpath, rename, unlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import { hasFields, isInstallRecord, isProductId, packageFolder, packagePath, RECORD_FIELDS, validateDownload } from "../../../shared/package-contract.mjs";
import { downloadPackage } from "./package-download.mjs";

const METADATA_LIMIT = 4096;

function storageError(error) {
  switch (error.code) {
    case "ENOSPC":
    case "EDQUOT": return new Error("Documents does not have enough free space for the package.");
    case "EBUSY":
    case "EPERM":
    case "EACCES": return new Error("Could not access the package in Documents. Check folder permissions and close any app using the package.");
    default: return error.code ? new Error("Could not read or write the package in Documents.") : error;
  }
}

function inside(directory, target) {
  const relative = path.relative(directory, target);
  return relative !== "" && relative !== ".." && !relative.startsWith(".." + path.sep) &&
    !path.isAbsolute(relative);
}

async function fileInfo(target, parent, directory = false) {
  let info;
  try {
    info = await lstat(target);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  if (info.isSymbolicLink() || !(directory ? info.isDirectory() : info.isFile()) ||
      !inside(parent, await realpath(target))) {
    throw new Error("The package storage contains an unsafe file or directory.");
  }
  return info;
}

function productFiles(dir, channel) {
  return {
    channel,
    dir,
    archive: path.join(dir, "package.a2m"),
    metadata: path.join(dir, "installed.json"),
    metadataTemp: path.join(dir, ".installed.tmp"),
    archiveBackup: path.join(dir, ".package.bak"),
    metadataBackup: path.join(dir, ".installed.bak"),
    journal: path.join(dir, ".install-journal.json"),
    journalTemp: path.join(dir, ".install-journal.tmp"),
  };
}

async function readJson(target, dir) {
  const info = await fileInfo(target, dir);
  if (!info) return null;
  if (info.size > METADATA_LIMIT) return {};
  const file = await open(target, "r");
  try {
    const buffer = Buffer.alloc(METADATA_LIMIT + 1);
    const { bytesRead } = await file.read(buffer);
    if (bytesRead !== info.size) return {};
    try {
      return JSON.parse(buffer.toString("utf8", 0, bytesRead)) ?? {};
    } catch {
      return {};
    }
  } finally {
    await file.close();
  }
}

async function writeJson(target, value) {
  const file = await open(target, "wx");
  try {
    await file.writeFile(JSON.stringify(value));
    await file.sync();
  } finally {
    await file.close();
  }
}

async function removeFile(target, dir) {
  if (await fileInfo(target, dir)) await unlink(target);
}

function sameRecord(a, b) {
  return a && b && RECORD_FIELDS.every((field) => a[field] === b[field]);
}

async function readRecord(files, productId) {
  const metadata = await readJson(files.metadata, files.dir);
  if (!metadata) return null;
  const { schemaVersion, ...record } = metadata;
  return schemaVersion === 1 && isInstallRecord(record, productId, files.channel) ? record : null;
}

async function verifyFile(files, record) {
  const info = await fileInfo(files.archive, files.dir);
  if (!info) return "missing";
  if (!record || info.size !== Number(record.packageSizeBytes)) return "corrupt";
  const file = await open(files.archive, "r");
  try {
    const hash = createHash("sha256");
    const buffer = Buffer.alloc(64 * 1024);
    let total = 0;
    for (;;) {
      const { bytesRead } = await file.read(buffer);
      if (!bytesRead) break;
      total += bytesRead;
      if (total > info.size) return "corrupt";
      hash.update(buffer.subarray(0, bytesRead));
    }
    return total === info.size && hash.digest("hex") === record.packageHash ? "valid" : "corrupt";
  } finally {
    await file.close();
  }
}

async function readJournal(files, productId) {
  const journal = await readJson(files.journal, files.dir);
  if (!journal) return null;
  if (!hasFields(journal, ["operationId", "hadArchive", "hadMetadata", "record"]) ||
      !isProductId(journal.operationId) || typeof journal.hadArchive !== "boolean" ||
      typeof journal.hadMetadata !== "boolean" || !isInstallRecord(journal.record, productId, files.channel)) {
    throw new Error("Could not read the package recovery journal in Documents.");
  }
  return journal;
}

async function restoreFile(target, backup, hadPrevious, dir) {
  if (await fileInfo(backup, dir)) {
    await removeFile(target, dir);
    await rename(backup, target);
  } else if (!hadPrevious) {
    await removeFile(target, dir);
  }
}

async function cleanStaging(files) {
  const entries = await readdir(files.dir);
  for (const name of entries) {
    if (name.startsWith(".download-") && name.endsWith(".tmp") && isProductId(name.slice(10, -4))) {
      await removeFile(path.join(files.dir, name), files.dir);
    }
  }
  await removeFile(files.metadataTemp, files.dir);
  await removeFile(files.journalTemp, files.dir);
}

async function recover(files, productId) {
  const journal = await readJournal(files, productId);
  if (!journal) {
    await cleanStaging(files);
    return null;
  }

  // Metadata is renamed last. Its staged copy still exists if replacement was interrupted.
  const status = await verifyFile(files, journal.record);
  if (status === "valid" && !(await fileInfo(files.metadataTemp, files.dir)) &&
      sameRecord(await readRecord(files, productId), journal.record)) {
    await cleanStaging(files);
    return journal.record;
  }

  await restoreFile(files.archive, files.archiveBackup, journal.hadArchive, files.dir);
  await restoreFile(files.metadata, files.metadataBackup, journal.hadMetadata, files.dir);
  // Remove the journal before staging cleanup. A crash during rollback cleanup must not
  // make a restored installation with the same identity look like a committed update.
  await removeFile(files.journal, files.dir);
  await cleanStaging(files);
  return null;
}

async function commit(files, stage, operationId, record) {
  const journal = {
    operationId,
    hadArchive: Boolean(await fileInfo(files.archive, files.dir)),
    hadMetadata: Boolean(await fileInfo(files.metadata, files.dir)),
    record,
  };
  if (await fileInfo(files.archiveBackup, files.dir) || await fileInfo(files.metadataBackup, files.dir)) {
    throw new Error("A previous package replacement still needs recovery.");
  }
  await writeJson(files.metadataTemp, { schemaVersion: 1, ...record });
  await writeJson(files.journalTemp, journal);
  await rename(files.journalTemp, files.journal);
  if (journal.hadArchive) await rename(files.archive, files.archiveBackup);
  if (journal.hadMetadata) await rename(files.metadata, files.metadataBackup);
  await rename(stage, files.archive);
  await rename(files.metadataTemp, files.metadata);
}

export function createPackageStore({ documents, origins, fetchFile = fetch, channel = "PUBLIC" }) {
  const folder = packageFolder(channel);
  const locks = new Set();
  const transfers = new Map();
  let documentsRoot;

  async function productsDirectory() {
    // Documents can be relocated by Windows, including through a redirected drive.
    if (!documents) throw new Error("Could not locate the Windows Documents folder.");
    documentsRoot ??= await realpath(documents);
    const root = path.join(documentsRoot, "a2matex");
    await mkdir(root, { recursive: true });
    await fileInfo(root, documentsRoot, true);
    const products = path.join(root, folder);
    await mkdir(products, { recursive: true });
    await fileInfo(products, root, true);
    return products;
  }

  async function locate(products, productId, create = false) {
    if (!isProductId(productId)) throw new Error("Invalid product ID.");
    const dir = path.join(products, productId);
    if (create) await mkdir(dir, { recursive: true });
    return await fileInfo(dir, products, true) ? productFiles(dir, channel) : null;
  }

  async function exclusive(productId, work) {
    if (!isProductId(productId)) throw new Error("Invalid product ID.");
    if (locks.has(productId)) throw new Error("A package operation is already in progress.");
    locks.add(productId);
    try {
      return await work();
    } catch (error) {
      throw storageError(error);
    } finally {
      locks.delete(productId);
    }
  }

  async function inspectAt(products, productId) {
    if (locks.has(productId)) return { productId, status: "busy" };
    try {
      return await exclusive(productId, async () => {
        const files = await locate(products, productId);
        if (!files) return { productId, status: "missing", record: null };
        const pending = await recover(files, productId);
        const record = pending ?? await readRecord(files, productId);
        const status = pending ? "valid" : await verifyFile(files, record);
        return { productId, status, record, syncPending: Boolean(pending) };
      });
    } catch (error) {
      return { productId, status: "unavailable", message: error.message };
    }
  }

  return {
    productsDirectory,

    async inspectInstalled(productId) {
      return inspectAt(await productsDirectory(), productId);
    },

    async listInstalled() {
      try {
        const products = await productsDirectory();
        const names = (await readdir(products)).filter(isProductId);
        const results = [];
        for (const name of names) results.push(await inspectAt(products, name));
        return results;
      } catch (error) {
        throw storageError(error);
      }
    },

    async install({ productId, operationId, authorization }, owner, sendProgress) {
      if (!isProductId(operationId)) throw new Error("Invalid package operation ID.");
      validateDownload(authorization, productId);
      return exclusive(productId, async () => {
        const abort = new AbortController();
        const deadline = AbortSignal.timeout(60_000);
        const signal = AbortSignal.any([abort.signal, deadline]);
        const transfer = { owner, operationId, abort, committing: false };
        transfers.set(productId, transfer);
        const report = (phase, downloadedBytes = 0) => sendProgress({
          operationId, productId, releaseId: authorization.package.releaseId, phase,
          downloadedBytes, totalBytes: Number(authorization.packageSizeBytes),
        });
        let files;
        try {
          files = await locate(await productsDirectory(), productId, true);
          if (await recover(files, productId)) {
            throw new Error("Sync the installed package metadata before replacing it.");
          }
          const stage = path.join(files.dir, ".download-" + operationId + ".tmp");
          signal.throwIfAborted();
          const file = await open(stage, "wx");
          try {
            report("DOWNLOADING");
            await downloadPackage({ authorization, file, origins, signal, fetchFile, report });
          } finally {
            await file.close();
          }
          signal.throwIfAborted();
          transfer.committing = true;
          report("INSTALLING", Number(authorization.packageSizeBytes));
          const record = {
            ...authorization.package,
            packageSizeBytes: authorization.packageSizeBytes,
            relativeFilePath: packagePath(productId, channel),
            downloadedAt: new Date().toISOString(),
          };
          await commit(files, stage, operationId, record);
          return record;
        } catch (error) {
          if (files) {
            try {
              await recover(files, productId);
            } catch {
              throw new Error("Package installation was interrupted. Refresh the library to retry recovery.");
            }
          }
          if (abort.signal.aborted) return null;
          if (deadline.aborted && !transfer.committing) throw new Error("The package download timed out. Try again.");
          if (error instanceof TypeError) throw new Error("The package download was interrupted. Try again.");
          throw error;
        } finally {
          transfers.delete(productId);
        }
      });
    },

    cancel({ productId, operationId }, owner) {
      const transfer = transfers.get(productId);
      if (!transfer || transfer.owner !== owner || transfer.operationId !== operationId || transfer.committing) {
        return false;
      }
      transfer.abort.abort();
      return true;
    },

    async uninstall(record) {
      const productId = record?.productId;
      if (channel !== "PRIVATE" || !isInstallRecord(record, productId, channel)) {
        throw new Error("Invalid private package installation.");
      }
      return exclusive(productId, async () => {
        const files = await locate(await productsDirectory(), productId);
        if (!files) return;
        if (await recover(files, productId) || !sameRecord(await readRecord(files, productId), record)) {
          throw new Error("The installation changed. Refresh the library and try again.");
        }
        await removeFile(files.archive, files.dir);
        await removeFile(files.metadata, files.dir);
      });
    },

    async acknowledge(record) {
      const productId = record?.productId;
      if (!isInstallRecord(record, productId, channel)) throw new Error("Invalid package installation record.");
      return exclusive(productId, async () => {
        const files = await locate(await productsDirectory(), productId);
        if (!files) return;
        const journal = await readJournal(files, productId);
        if (!journal) return;
        const committed = await recover(files, productId);
        if (!sameRecord(committed, record)) throw new Error("The package installation changed before it could be synchronized.");
        await removeFile(files.archiveBackup, files.dir);
        await removeFile(files.metadataBackup, files.dir);
        await removeFile(files.journal, files.dir);
      });
    },
  };
}
