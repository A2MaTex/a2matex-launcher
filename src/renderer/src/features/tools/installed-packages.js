import { openDB } from "idb";
import { isInstallRecord, RECORD_FIELDS } from "../../../../shared/package-contract.mjs";

const STORE = "downloadedProductReleases";
let database;
let pending = Promise.resolve();

function getDatabase() {
  database ??= openDB("a2matex-launcher", 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "productId" });
    },
  }).catch((error) => {
    database = null;
    throw error;
  });
  return database;
}

const records = {
  async getAll() {
    return (await getDatabase()).getAll(STORE);
  },
  async getByProductId(productId) {
    return (await getDatabase()).get(STORE, productId);
  },
  async upsert(record) {
    const db = await getDatabase();
    const tx = db.transaction(STORE, "readwrite");
    await Promise.all([tx.store.put(record), tx.done]);
  },
  async delete(productId) {
    const db = await getDatabase();
    const tx = db.transaction(STORE, "readwrite");
    await Promise.all([tx.store.delete(productId), tx.done]);
  },
};

function serialize(work) {
  const result = pending.then(work);
  pending = result.catch(() => {});
  return result;
}

async function syncRecord(bridge, record, cached, acknowledge) {
  if (!isInstallRecord(record, record?.productId)) throw new Error("Invalid local package metadata.");
  if (!cached || RECORD_FIELDS.some((field) => cached[field] !== record[field])) {
    await records.upsert(record);
  }
  if (acknowledge) await bridge.acknowledge(record);
}

export function syncInstallation(bridge, record) {
  return serialize(async () => {
    await syncRecord(bridge, record, await records.getByProductId(record.productId), true);
  });
}

export function reconcileInstallations(bridge) {
  return serialize(async () => {
    const installed = new Map((await bridge.listInstalled()).map((entry) => [entry.productId, entry]));
    const cached = new Map((await records.getAll()).map((entry) => [entry.productId, entry]));

    for (const [productId, entry] of installed) {
      if (entry.status !== "valid") continue;
      try {
        await syncRecord(bridge, entry.record, cached.get(productId), entry.syncPending);
        installed.set(productId, { ...entry, syncPending: false });
      } catch {
        installed.set(productId, { ...entry, syncPending: true });
      }
    }

    for (const productId of cached.keys()) {
      const entry = installed.get(productId);
      if (!entry || entry.status === "missing" || entry.status === "corrupt") {
        await records.delete(productId);
      }
    }
    return installed;
  });
}
