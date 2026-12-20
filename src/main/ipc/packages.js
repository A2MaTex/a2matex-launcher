import { app, ipcMain, powerMonitor } from "electron";
import { createPackageStore } from "../services/packages/package-store.mjs";
import { readMarketplaceProduct } from "../services/marketplace-product.mjs";
import { storageOrigins } from "../services/packages/package-download.mjs";
import { runtimeSession } from "../services/runtime/runtime-session.mjs";
import { createProductRunService } from "../services/runtime/product-run-service.mjs";
import { DEFAULT_BACKEND_BASE_URL } from "../../shared/backend-config.mjs";
import { isInstallRecord, packageRef, samePackageIdentity } from "../../shared/package-contract.mjs";
import { isProductRunIntent } from "../../shared/product-run-contract.mjs";

function documentUrl(value) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  url.hash = "";
  return url.href;
}

export function registerPackageHandlers({ stopOwnedRuntime } = {}) {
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
  const privateStore = createPackageStore({ documents, origins, channel: "PRIVATE" });
  function storeFor(channel = "PUBLIC") {
    if (channel === "PUBLIC") return store;
    if (channel === "PRIVATE") return privateStore;
    throw new Error("Invalid package channel.");
  }
  const productEnabled = import.meta.env.VITE_ENABLE_PRODUCT_RUN === "true";
  let productWindow;
  function isLauncherFrame(sender, frame) {
    return productWindow && sender === productWindow.contents && !sender.isDestroyed() && frame &&
      frame === sender.mainFrame && documentUrl(frame.url) === productWindow.url;
  }
  function sendProductEvent(sender, channel, ...args) {
    if (!sender || sender.isDestroyed() || !isLauncherFrame(sender, sender.mainFrame)) return false;
    sender.send(channel, ...args);
    return true;
  }
  const productRuns = createProductRunService({
    store,
    privateStore,
    runtime: runtimeSession,
    backendBaseUrl: import.meta.env.VITE_API_BASE_URL || DEFAULT_BACKEND_BASE_URL,
    stopOwnedRuntime,
    notifyCredentials: (sender, previous, credentials) => {
      try {
        sendProductEvent(sender, "customer-session:credentials", previous, credentials);
      } catch {
        // A reloaded document can recover the current credentials through sync.
      }
    },
    launcherVersion: app.getVersion(),
    requestConfirmation: (sender, id) => sendProductEvent(sender, "product-run:confirm-start", id),
    notifyView: (sender, id, view) => {
      try {
        sendProductEvent(sender, "product-run:view", id, view);
      } catch {
        // The next attachment fetches the current view after navigation.
      }
    },
  });
  if (productEnabled) powerMonitor.on("resume", productRuns.wake);
  app.once("before-quit", () => {
    if (productEnabled) powerMonitor.removeListener("resume", productRuns.wake);
    productRuns.shutdown();
  });

  const productHandler = (handler) => ({ sender, senderFrame }, ...args) => {
    if (productEnabled && isLauncherFrame(sender, senderFrame)) return handler(sender, ...args);
    return { ok: false, error: { phase: "validation", code: productEnabled ? "RESOURCE_NOT_FOUND" : "PRODUCT_RUN_DISABLED" } };
  };
  ipcMain.handle("customer-session:sync", ({ sender, senderFrame }, credentials, refresh) => {
    if (isLauncherFrame(sender, senderFrame)) return productRuns.syncCustomer(sender, credentials, refresh);
    return { ok: false, error: { code: "CUSTOMER_SIGN_IN_REQUIRED" } };
  });
  ipcMain.on("customer-session:clear", ({ sender, senderFrame }) => {
    if (isLauncherFrame(sender, senderFrame)) productRuns.clearCustomerSession(sender);
  });
  ipcMain.handle("product-run:attach-view", productHandler(productRuns.attachView));
  ipcMain.handle("product-run:start", productHandler(productRuns.start));
  ipcMain.handle("product-run:read", productHandler(productRuns.read));
  ipcMain.handle("product-run:reports", productHandler(productRuns.readReports));
  ipcMain.on("product-run:cancel-reports", productHandler(productRuns.cancelReports));
  ipcMain.handle("product-run:action", productHandler(productRuns.act));
  ipcMain.on("product-run:clear-session", productHandler(productRuns.clearCustomerSession));
  ipcMain.on("product-run:confirm-start", productHandler(productRuns.confirm));
  ipcMain.on("product-run:cancel-intent", productHandler(productRuns.cancel));
  ipcMain.handle("package:marketplace-product", ({ sender, senderFrame }, productId) => {
    if (isLauncherFrame(sender, senderFrame)) return readMarketplaceProduct(productId);
    return { ok: false, code: "UNAVAILABLE" };
  });
  ipcMain.handle("package:list-installed", (_event, channel) => storeFor(channel).listInstalled());
  ipcMain.handle("package:input-schema", async (_event, record, channel) => {
    if (!isInstallRecord(record, record?.productId, channel)) throw new Error("Invalid package installation record.");
    const directory = await storeFor(channel).productsDirectory();
    const result = await runtimeSession.inspectPackage(directory, packageRef(record.productId), app.getVersion());
    if (!samePackageIdentity(result.package, record)) {
      throw new Error("The installed package changed. Refresh or repair the installation.");
    }
    return result;
  });
  ipcMain.handle("package:validate-run-intent", async (_event, intent) => {
    if (!isProductRunIntent(intent)) throw new Error("Invalid product run configuration.");
    const installed = await storeFor(intent.channel).inspectInstalled(intent.package.productId);
    return installed.status === "valid" && !installed.syncPending &&
      samePackageIdentity(installed.record, intent.package);
  });
  ipcMain.handle("package:download", (event, request) => {
    if (configurationError) throw configurationError;
    const sender = event.sender;
    return productRuns.withPackageChange(request.productId, () => storeFor(request.channel).install(request, sender.id, (progress) => {
      if (!sender.isDestroyed()) sender.send("package:progress", progress);
    }));
  });
  ipcMain.handle("package:cancel", (event, request) => storeFor(request.channel).cancel(request, event.sender.id));
  ipcMain.handle("package:acknowledge", (_event, record, channel) => storeFor(channel).acknowledge(record));
  ipcMain.handle("package:uninstall-private", ({ sender, senderFrame }, record) => {
    if (!isLauncherFrame(sender, senderFrame)) throw new Error("Invalid launcher window.");
    return productRuns.withPackageChange(record.productId, () => privateStore.uninstall(record));
  });

  return function bindProductWindow(contents, url) {
    if (productWindow) productRuns.detachView(productWindow.contents);
    productWindow = { contents, url: documentUrl(url) };
    contents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) productRuns.detachView(contents);
    });
    contents.on("render-process-gone", () => productRuns.detachView(contents));
    contents.once("destroyed", () => {
      productRuns.detachView(contents);
      if (productWindow?.contents === contents) productWindow = undefined;
    });
  };
}
