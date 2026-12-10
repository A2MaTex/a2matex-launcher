const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("a2matexPackages", {
  listInstalled: () => ipcRenderer.invoke("package:list-installed"),
  marketplaceProduct: (productId) => ipcRenderer.invoke("package:marketplace-product", productId),
  inputSchema: (record) => ipcRenderer.invoke("package:input-schema", record),
  validateRunIntent: (intent) => ipcRenderer.invoke("package:validate-run-intent", intent),
  download: (request) => ipcRenderer.invoke("package:download", request),
  cancel: (request) => ipcRenderer.invoke("package:cancel", request),
  acknowledge: (record) => ipcRenderer.invoke("package:acknowledge", record),
  onProgress(callback) {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on("package:progress", listener);
    return () => ipcRenderer.removeListener("package:progress", listener);
  },
});
