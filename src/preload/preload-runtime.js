const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('a2matexRuntime', {
  getDevices: () => ipcRenderer.invoke('runtime:get-devices'),
  refreshDevices: () => ipcRenderer.invoke('runtime:refresh-devices'),
  startProductRun: (intent, customerAccessToken, intentId) =>
    ipcRenderer.invoke('product-run:start', intent, customerAccessToken, intentId),
  confirmProductRun: (intentId, customerAccessToken) =>
    ipcRenderer.send('product-run:confirm-start', intentId, customerAccessToken),
  cancelProductRun: (intentId) => ipcRenderer.send('product-run:cancel-intent', intentId),
  onProductRunConfirmation: (callback) => {
    const listener = (_event, id) => callback(id);
    ipcRenderer.on('product-run:confirm-start', listener);
    return () => ipcRenderer.removeListener('product-run:confirm-start', listener);
  },
  readProductRun: (runGroupId, customerAccessToken) =>
    ipcRenderer.invoke('product-run:read', runGroupId, customerAccessToken),
  run: (request) => ipcRenderer.invoke('runtime:run', request),
  onEvent: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('runtime:event', listener);
    return () => ipcRenderer.removeListener('runtime:event', listener);
  },
});
