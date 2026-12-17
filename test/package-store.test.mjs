import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createPackageStore } from "../src/main/services/packages/package-store.mjs";
import { storageOrigins } from "../src/main/services/packages/package-download.mjs";
import { packagePath, validateDownload } from "../src/shared/package-contract.mjs";
import { canUseProduct, packageAction, readLibrary } from "../src/renderer/src/features/tools/product-library.mjs";

const ORIGIN = "https://storage.example";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const authorization = (productId, bytes, version = "1.2.0") => ({
  package: { productId, releaseId: randomUUID(), version, packageHash: hash(bytes) },
  packageSizeBytes: String(Buffer.byteLength(bytes)),
  fileName: "release.a2m",
  downloadUrl: ORIGIN + "/signed?signature=fixture",
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
});

async function fixture(t, fetchFile) {
  const temp = await realpath(os.tmpdir());
  const root = await mkdtemp(path.join(temp, "a2matex package test "));
  t.after(async () => {
    const target = await realpath(root);
    assert.equal(path.dirname(target), temp);
    assert.equal(path.basename(target), path.basename(root));
    await rm(target, { recursive: true, force: true });
  });
  const documents = path.join(root, "OneDrive", "User Documents");
  await mkdir(documents, { recursive: true });
  const productId = randomUUID();
  const dir = path.join(documents, "a2matex", "products", productId);
  return {
    root, dir, productId,
    createStore: (fetchForStore = fetchFile, channel = "PUBLIC") =>
      createPackageStore({ documents, origins: storageOrigins(ORIGIN), fetchFile: fetchForStore, channel }),
  };
}

const install = (store, auth, report = () => {}, operationId = randomUUID()) =>
  store.install({ productId: auth.package.productId, operationId, authorization: auth }, 1, report);

async function seed(store, auth) {
  const record = await install(store, auth);
  await store.acknowledge(record);
  return record;
}

test("private downloads, recovery, updates and uninstall preserve the same product's public copy", async (t) => {
  const { productId, dir, createStore } = await fixture(t, async () => new Response("public"));
  const store = createStore();
  const publicRecord = await seed(store, authorization(productId, "public"));
  let bytes = "private";
  const privateStore = () => createStore(async () => new Response(bytes), "PRIVATE");
  const auth = authorization(productId, bytes, "0.0.1-beta.3");
  const record = await install(privateStore(), auth);
  const beta = privateStore();
  assert.equal(record.relativeFilePath, "share-products/" + productId + "/package.a2m");
  const archive = path.join(dir, "..", "..", record.relativeFilePath);
  assert.equal(await readFile(archive, "utf8"), bytes);
  assert.equal((await beta.inspectInstalled(productId)).syncPending, true);
  await assert.rejects(store.acknowledge(record), /Invalid package/);
  await beta.acknowledge(record);
  const item = {
    productId, name: "Beta", publisherDisplayName: "Publisher", shortDescription: null, thumbnailUrl: null,
    accessSource: "OWNER", entitlement: null,
    currentBeta: { ...auth.package, id: auth.package.releaseId, publishedAt: record.downloadedAt },
  };
  const [product] = readLibrary({ items: [item] }, "PRIVATE");
  assert.ok(canUseProduct(product));
  assert.equal(packageAction(product, (await beta.listInstalled())[0]), "Run Tool");
  assert.equal(packageAction(product, (await store.listInstalled())[0]), "Download");
  assert.throws(() => readLibrary({ items: [{ ...item, accessSource: "INVITATION" }] }, "PRIVATE"));
  const [shared] = readLibrary({ items: [{ ...item, accessSource: "INVITATION",
    entitlement: { startsAt: "2020-01-01T00:00:00.000Z", expiresAt: record.downloadedAt } }] }, "PRIVATE");
  assert.equal(canUseProduct(shared, Date.parse(record.downloadedAt)), false);
  bytes = "updated";
  const updated = await seed(beta, authorization(productId, bytes, "0.0.1-beta.4"));
  assert.equal(await readFile(archive, "utf8"), bytes);
  await assert.rejects(beta.uninstall(publicRecord), /Invalid private/);
  await assert.rejects(beta.uninstall(record), /installation changed/);
  await beta.uninstall(updated);
  assert.equal((await beta.inspectInstalled(productId)).status, "missing");
  assert.equal(await readFile(path.join(dir, "package.a2m"), "utf8"), "public");
  assert.deepEqual((await store.inspectInstalled(productId)).record, publicRecord);
  assert.throws(() => createStore(undefined, "../products"), /Invalid package channel/);
});

test("run validation can inspect one synchronized package and detect changed bytes", async (t) => {
  const { productId, dir, createStore } = await fixture(t, async () => new Response("original"));
  const store = createStore();
  const record = await install(store, authorization(productId, "original"));
  assert.equal((await store.inspectInstalled(productId)).syncPending, true);
  await store.acknowledge(record);
  assert.deepEqual(await store.inspectInstalled(productId), {
    productId, status: "valid", record, syncPending: false,
  });
  await writeFile(path.join(dir, "package.a2m"), "modified");
  assert.equal((await store.inspectInstalled(productId)).status, "corrupt");
});

test("install and rollback update use one stable package path", async (t) => {
  let bytes = "original";
  const { productId, dir, createStore } = await fixture(t, async (url, options) => {
    assert.equal(url.origin, ORIGIN);
    assert.equal(options.credentials, "omit");
    assert.equal(options.headers, undefined);
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from(bytes.slice(0, 3)));
        controller.enqueue(Buffer.from(bytes.slice(3)));
        controller.close();
      },
    }));
  });
  const store = createStore();
  assert.deepEqual(await store.listInstalled(), []);
  const phases = [];
  const first = await install(store, authorization(productId, bytes, "2.0.0"), ({ phase }) => phases.push(phase));
  assert.equal(first.relativeFilePath, packagePath(productId));
  assert.equal(first.version, "2.0.0");
  assert.deepEqual([...new Set(phases)], ["DOWNLOADING", "VERIFYING", "INSTALLING"]);
  assert.equal((await store.listInstalled())[0].syncPending, true);
  await store.acknowledge(first);

  bytes = "verified rollback";
  const next = authorization(productId, bytes, "1.0.0");
  const listed = { productId, currentRelease: { id: next.package.releaseId, version: next.package.version, packageHash: next.package.packageHash } };
  assert.equal(packageAction(listed, (await store.listInstalled())[0]), "Update");
  const replacement = await install(store, next);
  assert.equal(replacement.relativeFilePath, first.relativeFilePath);
  assert.equal(await readFile(path.join(dir, "package.a2m"), "utf8"), bytes);
  await store.acknowledge(replacement);
  assert.equal(packageAction(listed, (await store.listInstalled())[0]), "Run Tool");
  assert.deepEqual((await readdir(dir)).sort(), ["installed.json", "package.a2m"]);
});

test("failed downloads preserve the prior package and committed record", async (t) => {
  const { productId, dir, createStore } = await fixture(t);
  const record = await seed(createStore(async () => new Response("previous")), authorization(productId, "previous"));
  const next = authorization(productId, "new!");
  const failures = [
    [async () => { throw new Error("network unavailable"); }, /connect/],
    [async () => new Response("excess"), /exceeded/],
    [async () => new Response("slow", { headers: { "content-length": "9" } }), /size/],
    [async () => new Response("bad!"), /SHA-256/],
    [async () => new Response("few"), /size/],
    [async () => new Response(null, { status: 403 }), /fresh link/],
    [async () => new Response(null, {
      status: 302,
      headers: { location: "https://untrusted.example/package.a2m?signature=fixture" },
    }), { message: "Package storage origin is not configured for this Launcher: https://untrusted.example" }],
    [async () => new Response(new ReadableStream({
      pull() { throw Object.assign(new Error("simulated stream failure"), { code: "ENOSPC" }); },
    })), /enough free space/],
  ];
  for (const [fetchFile, expected] of failures) {
    const store = createStore(fetchFile);
    await assert.rejects(install(store, next), expected);
    assert.equal(await readFile(path.join(dir, "package.a2m"), "utf8"), "previous");
    assert.deepEqual((await store.listInstalled())[0].record, record);
    assert.deepEqual((await readdir(dir)).sort(), ["installed.json", "package.a2m"]);
  }
});

test("a Windows file lock preserves the previous install", {
  skip: process.platform !== "win32",
  timeout: 15_000,
}, async (t) => {
  const { productId, dir, createStore } = await fixture(t);
  const archive = path.join(dir, "package.a2m");
  const old = await seed(createStore(async () => new Response("old")), authorization(productId, "old"));
  const lock = spawn("powershell.exe", ["-NoProfile", "-Command",
    '$file = [IO.File]::Open($env:A2MATEX_TEST_ARCHIVE, "Open", "Read", "Read"); try { [Console]::WriteLine("locked"); [Console]::ReadLine() > $null } finally { $file.Dispose() }',
  ], { env: { ...process.env, A2MATEX_TEST_ARCHIVE: archive }, windowsHide: true });
  lock.stdin.on("error", () => {});
  const exited = once(lock, "exit");
  try {
    await Promise.race([
      once(lock.stdout, "data").then(([data]) => assert.match(data.toString(), /locked/)),
      exited.then(() => assert.fail("The fixture did not acquire the Windows file lock.")),
    ]);
    const store = createStore(async () => new Response("new file"));
    await assert.rejects(install(store, authorization(productId, "new file")), /access|interrupted/i);
    assert.equal(await readFile(archive, "utf8"), "old");
  } finally {
    lock.stdin.end("\n");
    await exited;
  }
  assert.deepEqual((await createStore().listInstalled())[0].record, old);
  assert.deepEqual((await readdir(dir)).sort(), ["installed.json", "package.a2m"]);
});

test("cancellation and per-product locks protect an installed copy; other products may install", async (t) => {
  const { productId, createStore, dir } = await fixture(t);
  const record = await seed(createStore(async () => new Response("previous")), authorization(productId, "previous"));
  const other = randomUUID();
  const operationId = randomUUID();
  let transferStarted;
  const started = new Promise((resolve) => { transferStarted = resolve; });
  const store = createStore(async (url, { signal }) => {
    if (url.pathname === "/other") return new Response("other");
    transferStarted();
    await new Promise((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  });
  const next = authorization(productId, "cancelled");
  const pending = install(store, next, () => {}, operationId);
  await started;
  await assert.rejects(install(store, next), /already in progress/);
  const otherAuth = { ...authorization(other, "other"), downloadUrl: ORIGIN + "/other" };
  await store.acknowledge(await install(store, otherAuth));
  assert.equal(store.cancel({ productId, operationId }, 2), false);
  assert.equal(store.cancel({ productId, operationId }, 1), true);
  assert.equal(await pending, null);
  assert.equal(await readFile(path.join(dir, "package.a2m"), "utf8"), "previous");
  assert.deepEqual((await store.listInstalled()).find((entry) => entry.productId === productId).record, record);
});

test("restart recovers a verified commit and defers cleanup until metadata acknowledgement", async (t) => {
  const { productId, dir, createStore } = await fixture(t);
  await seed(createStore(async () => new Response("old")), authorization(productId, "old"));
  const next = authorization(productId, "new");
  const record = await install(createStore(async () => new Response("new")), next);
  const restarted = createStore();
  assert.deepEqual((await restarted.listInstalled())[0], { productId, status: "valid", record, syncPending: true });
  assert.equal(await readFile(path.join(dir, ".package.bak"), "utf8"), "old");
  await assert.rejects(install(restarted, next), /Sync the installed package/);
  await restarted.acknowledge(record);
  assert.equal((await restarted.listInstalled())[0].syncPending, false);
  assert.deepEqual((await readdir(dir)).sort(), ["installed.json", "package.a2m"]);
});

test("restart rolls an interrupted replacement back before reporting integrity", async (t) => {
  const { productId, dir, createStore } = await fixture(t);
  const old = await seed(createStore(async () => new Response("before")), authorization(productId, "before"));
  const next = authorization(productId, "after");
  const operationId = randomUUID();
  const newRecord = { ...next.package, packageSizeBytes: next.packageSizeBytes, relativeFilePath: packagePath(productId), downloadedAt: new Date().toISOString() };
  await writeFile(path.join(dir, ".installed.tmp"), JSON.stringify({ schemaVersion: 1, ...newRecord }));
  await writeFile(path.join(dir, ".install-journal.json"), JSON.stringify({ operationId, hadArchive: true, hadMetadata: true, record: newRecord }));
  await rename(path.join(dir, "package.a2m"), path.join(dir, ".package.bak"));
  await rename(path.join(dir, "installed.json"), path.join(dir, ".installed.bak"));
  await writeFile(path.join(dir, "package.a2m"), "after");
  const restarted = createStore();
  assert.deepEqual((await restarted.listInstalled())[0], { productId, status: "valid", record: old, syncPending: false });
  assert.equal(await readFile(path.join(dir, "package.a2m"), "utf8"), "before");
  assert.deepEqual((await readdir(dir)).sort(), ["installed.json", "package.a2m"]);
});

test("corrupt, missing, and orphan files are never accepted as installed", async (t) => {
  const { productId, dir, createStore } = await fixture(t, async () => new Response("good"));
  const store = createStore();
  await seed(store, authorization(productId, "good"));
  await writeFile(path.join(dir, "package.a2m"), "bad!");
  assert.equal((await store.listInstalled())[0].status, "corrupt");
  await rm(path.join(dir, "package.a2m"));
  assert.equal((await store.listInstalled())[0].status, "missing");
  await rm(path.join(dir, "installed.json"));
  await writeFile(path.join(dir, "package.a2m"), "good");
  const orphan = (await store.listInstalled())[0];
  assert.equal(orphan.status, "corrupt");
  assert.equal(orphan.record, null);
});

test("paths are derived from validated IDs and external junctions are rejected", async (t) => {
  const { root, productId, dir, createStore } = await fixture(t, async () => new Response("data"));
  const store = createStore();
  await store.listInstalled();
  const outside = path.join(root, "external");
  await mkdir(outside);
  await symlink(outside, dir, process.platform === "win32" ? "junction" : "dir");
  assert.equal((await store.listInstalled())[0].status, "unavailable");
  await assert.rejects(install(store, authorization(productId, "data")), /unsafe/);
  const invalid = "../escape";
  await assert.rejects(install(store, authorization(invalid, "data")), /invalid/i);
  assert.deepEqual(await readdir(outside), []);
});

test("authorization checks bind identity, size, filename, origin format and expiry", () => {
  const productId = randomUUID();
  const valid = authorization(productId, "data");
  assert.equal(validateDownload(valid, productId), valid);
  for (const changes of [
    { packageSizeBytes: "04" }, { packageSizeBytes: "4194305" },
    { fileName: "..\\archive.a2m" }, { fileName: "CON.a2m" },
    { downloadUrl: "http://storage.example/signed" },
    { downloadUrl: "https://name:secret@storage.example/signed" },
    { expiresAt: "2000-01-01T00:00:00.000Z" },
    { surprise: true },
  ]) {
    assert.throws(() => validateDownload({ ...valid, ...changes }, productId));
  }
  assert.throws(() => validateDownload(valid, randomUUID()));
  assert.throws(() => storageOrigins("https://storage.example/prefix"));
  const expiry = valid.expiresAt;
  assert.equal(canUseProduct({ entitlement: { startsAt: "2000-01-01T00:00:00.000Z", expiresAt: expiry } }, Date.parse(expiry)), false);
});
