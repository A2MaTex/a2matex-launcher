import { openDB } from "idb";
import { isInstallRecord, RECORD_FIELDS } from "../../../../shared/package-contract.mjs";

const stores = {
  PUBLIC: "downloadedProductReleases",
  PRIVATE: "downloadedPrivateProductReleases",
};
let database;
let pending = Promise.resolve();

function getDatabase() {
  database ??= openDB("a2matex-launcher", 2, {
    upgrade(db) {
      for (const store of Object.values(stores)) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: "productId" });
      }
    },
  }).catch((error) => {
    database = null;
    throw error;
  });
  return database;
}

function serialize(work) {
  const result = pending.then(work);
  pending = result.catch(() => {});
  return result;
}

async function syncRecord(bridge, channel, record, cached, acknowledge) {
  if (!isInstallRecord(record, record?.productId, channel)) throw new Error("Invalid local package metadata.");
  if (!cached || RECORD_FIELDS.some((field) => cached[field] !== record[field])) {
    await (await getDatabase()).put(stores[channel], record);
  }
  if (acknowledge) await bridge.acknowledge(record, channel);
}

export function syncInstallation(bridge, record, channel = "PUBLIC") {
  return serialize(async () => {
    const db = await getDatabase();
    await syncRecord(bridge, channel, record, await db.get(stores[channel], record.productId), true);
  });
}

export function uninstallPrivate(bridge, record) {
  return serialize(async () => {
    const db = await getDatabase();
    await bridge.uninstallPrivate(record);
    await db.delete(stores.PRIVATE, record.productId);
  });
}

export function reconcileInstallations(bridge, channel = "PUBLIC") {
  return serialize(async () => {
    const db = await getDatabase();
    const store = stores[channel];
    const installed = new Map((await bridge.listInstalled(channel)).map((entry) => [entry.productId, entry]));
    const cached = new Map((await db.getAll(store)).map((entry) => [entry.productId, entry]));

    for (const [productId, entry] of installed) {
      if (entry.status !== "valid") continue;
      try {
        await syncRecord(bridge, channel, entry.record, cached.get(productId), entry.syncPending);
        installed.set(productId, { ...entry, syncPending: false });
      } catch {
        installed.set(productId, { ...entry, syncPending: true });
      }
    }

    for (const productId of cached.keys()) {
      const entry = installed.get(productId);
      if (!entry || entry.status === "missing" || entry.status === "corrupt") {
        await db.delete(store, productId);
      }
    }
    return installed;
  });
}
