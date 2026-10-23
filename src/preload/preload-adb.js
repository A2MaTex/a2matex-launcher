import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld('adb', {
  getDevices: () => ipcRenderer.invoke('adb:get-devices'),
});