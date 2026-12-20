const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('a2matexRuntime', {
  getDevices: () => ipcRenderer.invoke('runtime:get-devices'),
  refreshDevices: () => ipcRenderer.invoke('runtime:refresh-devices'),
  startProductRun: (intent, customerAccessToken, intentId) =>
    ipcRenderer.invoke('product-run:start', intent, customerAccessToken, intentId),
  confirmProductRun: (intentId, customerAccessToken) =>
    ipcRenderer.send('product-run:confirm-start', intentId, customerAccessToken),
  cancelProductRun: (intentId) => ipcRenderer.send('product-run:cancel-intent', intentId),
  attachProductRunView: (customerAccessToken, viewId) =>
    ipcRenderer.invoke('product-run:attach-view', customerAccessToken, viewId),
  clearProductRunSession: () => ipcRenderer.send('product-run:clear-session'),
  onProductRunView: (callback) => {
    const listener = (_event, viewId, view) => callback(viewId, view);
    ipcRenderer.on('product-run:view', listener);
    return () => ipcRenderer.removeListener('product-run:view', listener);
  },
  onProductRunConfirmation: (callback) => {
    const listener = (_event, id) => callback(id);
    ipcRenderer.on('product-run:confirm-start', listener);
    return () => ipcRenderer.removeListener('product-run:confirm-start', listener);
  },
  readProductReports: (query) => ipcRenderer.invoke('product-run:reports', query),
  cancelProductReports: (request) => ipcRenderer.send('product-run:cancel-reports', request),
  readProductRun: (runGroupId, customerAccessToken) =>
    ipcRenderer.invoke('product-run:read', runGroupId, customerAccessToken),
  actOnProductRun: (runGroupId, action, customerAccessToken) =>
    ipcRenderer.invoke('product-run:action', runGroupId, action, customerAccessToken),
  run: (request) => ipcRenderer.invoke('runtime:run', request),
  onEvent: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('runtime:event', listener);
    return () => ipcRenderer.removeListener('runtime:event', listener);
  },
});
