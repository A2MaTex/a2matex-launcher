import { app, ipcMain } from "electron";
import { createPackageStore } from "../services/packages/package-store.mjs";
import { storageOrigins } from "../services/packages/package-download.mjs";
import { runtimeSession } from "../services/runtime/runtime-session.mjs";
import { createProductRunService } from "../services/runtime/product-run-service.mjs";
import { DEFAULT_BACKEND_BASE_URL } from "../../shared/backend-config.mjs";
import { isInstallRecord, packagePath, samePackageIdentity } from "../../shared/package-contract.mjs";
import { isProductRunIntent } from "../../shared/product-run-contract.mjs";

export function registerPackageHandlers() {
  const config = process.env.A2MATEX_PACKAGE_STORAGE_ORIGINS ??
    import.meta.env.VITE_PACKAGE_STORAGE_ORIGINS ?? "";
  let origins;
  let configurationError;
  try {
    origins = storageOrigins(config);
    if (origins.size === 0) throw new Error("This Launcher has no configured package storage origins.");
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
  const productRuns = createProductRunService({
    store,
    runtime: runtimeSession,
    backendBaseUrl: import.meta.env.VITE_API_BASE_URL || DEFAULT_BACKEND_BASE_URL,
    launcherVersion: app.getVersion(),
    requestConfirmation: (sender, id) => sender.send("product-run:confirm-start", id),
  });

  ipcMain.handle("product-run:start", async ({ sender }, intent, customerAccessToken, intentId) => {
    if (import.meta.env.VITE_ENABLE_PRODUCT_RUN !== "true") {
      return { ok: false, error: { phase: "validation", code: "PRODUCT_RUN_DISABLED" } };
    }
    const cancel = () => productRuns.cancel(sender, intentId);
    sender.once("destroyed", cancel);
    try {
      return await productRuns.start(sender, intent, customerAccessToken, intentId);
    } finally {
      sender.removeListener("destroyed", cancel);
    }
  });
  ipcMain.on("product-run:confirm-start", ({ sender }, id, token) => productRuns.confirm(sender, id, token));
  ipcMain.on("product-run:cancel-intent", ({ sender }, id) => productRuns.cancel(sender, id));
  ipcMain.handle("product-run:read", (event, runGroupId, customerAccessToken) =>
    productRuns.read(event.sender, runGroupId, customerAccessToken));
  ipcMain.handle("package:list-installed", () => store.listInstalled());
  ipcMain.handle("package:input-schema", async (_event, record) => {
    if (!isInstallRecord(record, record?.productId)) throw new Error("Invalid package installation record.");
    const packageRef = packagePath(record.productId).slice("products/".length);
    const result = await runtimeSession.inspectPackage(await store.productsDirectory(), packageRef, app.getVersion());
    if (!samePackageIdentity(result.package, record)) {
      throw new Error("The installed package changed. Refresh or repair the installation.");
    }
    return result;
  });
  ipcMain.handle("package:validate-run-intent", async (_event, intent) => {
    if (!isProductRunIntent(intent)) throw new Error("Invalid product run configuration.");
    const installed = await store.inspectInstalled(intent.package.productId);
    return installed.status === "valid" && !installed.syncPending &&
      samePackageIdentity(installed.record, intent.package);
  });
  ipcMain.handle("package:download", (event, request) => {
    if (configurationError) throw configurationError;
    const sender = event.sender;
    return productRuns.withPackageChange(request.productId, () => store.install(request, sender.id, (progress) => {
      if (!sender.isDestroyed()) sender.send("package:progress", progress);
    }));
  });
  ipcMain.handle("package:cancel", (event, request) => store.cancel(request, event.sender.id));
  ipcMain.handle("package:acknowledge", (_event, record) => store.acknowledge(record));
}
