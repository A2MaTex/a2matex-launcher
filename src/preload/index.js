const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronWindow", {
  minimize: () => ipcRenderer.send("window:minimize"),
  toggleMaximize: () => ipcRenderer.send("window:toggle-maximize"),
  close: () => ipcRenderer.send("window:close"),
});

contextBridge.exposeInMainWorld("electronAPI", {
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
});

contextBridge.exposeInMainWorld("a2matexCustomerSession", {
  sync: (credentials, refresh = false) => ipcRenderer.invoke("customer-session:sync", credentials, refresh),
  clear: () => ipcRenderer.send("customer-session:clear"),
  onCredentials: (callback) => {
    const listener = (_event, previous, credentials) => callback(previous, credentials);
    ipcRenderer.on("customer-session:credentials", listener);
    return () => ipcRenderer.removeListener("customer-session:credentials", listener);
  },
});

import "./preload-runtime"
import "./preload-packages"
