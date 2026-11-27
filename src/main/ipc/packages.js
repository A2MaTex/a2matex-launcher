import { app, ipcMain } from "electron";
import { createPackageStore } from "../services/packages/package-store.mjs";
import { storageOrigins } from "../services/packages/package-download.mjs";
import { createRuntimeSession } from "../services/packages/runtime-session.mjs";
import { isInstallRecord, isProductId, packagePath } from "../../shared/package-contract.mjs";

export function registerPackageHandlers() {
  const config = process.env.A2MATEX_PACKAGE_STORAGE_ORIGINS ??
    import.meta.env.VITE_PACKAGE_STORAGE_ORIGINS ?? "";
  let origins;
  let configurationError;
  try {
    origins = storageOrigins(config);
  } catch (error) {
    configurationError = error;
  }
  let documents;
  try {
    documents = app.getPath("documents");
  } catch {
    // Other Launcher screens can still open if Windows does not expose Documents.
  }
  const store = createPackageStore({ documents, origins });
  const inspectPackage = createRuntimeSession();

  ipcMain.handle("package:list-installed", () => store.listInstalled());
  ipcMain.handle("package:input-schema", async (_event, record) => {
    if (!isInstallRecord(record, record?.productId)) throw new Error("Invalid package installation record.");
    const packageRef = packagePath(record.productId).slice("products/".length);
    const result = await inspectPackage(await store.productsDirectory(), packageRef, app.getVersion());
    const identity = result.package;
    if (identity.productId !== record.productId || !isProductId(identity.releaseId) ||
        typeof identity.version !== "string" || identity.packageHash !== record.packageHash) {
      throw new Error("The installed package changed. Refresh or repair the installation.");
    }
    return result;
  });
  ipcMain.handle("package:download", (event, request) => {
    if (configurationError) throw configurationError;
    const sender = event.sender;
    return store.install(request, sender.id, (progress) => {
      if (!sender.isDestroyed()) sender.send("package:progress", progress);
    });
  });
  ipcMain.handle("package:cancel", (event, request) => store.cancel(request, event.sender.id));
  ipcMain.handle("package:acknowledge", (_event, record) => store.acknowledge(record));
}
