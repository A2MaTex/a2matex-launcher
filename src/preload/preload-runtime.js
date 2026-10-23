const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('a2matexRuntime', {
  run: (request) => ipcRenderer.invoke('runtime:run', request),
  onEvent: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('runtime:event', listener);
    return () => ipcRenderer.removeListener('runtime:event', listener);
  },
});
