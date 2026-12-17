const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("a2matexPackages", {
  listInstalled: (channel) => ipcRenderer.invoke("package:list-installed", channel),
  marketplaceProduct: (productId) => ipcRenderer.invoke("package:marketplace-product", productId),
  inputSchema: (record, channel) => ipcRenderer.invoke("package:input-schema", record, channel),
  validateRunIntent: (intent) => ipcRenderer.invoke("package:validate-run-intent", intent),
  download: (request) => ipcRenderer.invoke("package:download", request),
  cancel: (request) => ipcRenderer.invoke("package:cancel", request),
  acknowledge: (record, channel) => ipcRenderer.invoke("package:acknowledge", record, channel),
  uninstallPrivate: (record) => ipcRenderer.invoke("package:uninstall-private", record),
  onProgress(callback) {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on("package:progress", listener);
    return () => ipcRenderer.removeListener("package:progress", listener);
  },
});
