import { BrowserWindow, ipcMain, shell } from "electron";
import { invokeRuntime } from "../services/runtime/main-runtime";
import { runtimeSession } from "../services/runtime/runtime-session.mjs";

ipcMain.on("window:minimize", (event) => {
  BrowserWindow.fromWebContents(event.sender)?.minimize();
});

ipcMain.on("window:toggle-maximize", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;

  if (win.isMaximized()) {
    win.unmaximize();
  } else {
    win.maximize();
  }
});

ipcMain.on("window:close", (event) => {
  BrowserWindow.fromWebContents(event.sender)?.close();
});

ipcMain.handle("open-external", async (_event, url) => {
  if (
    typeof url !== "string" ||
    !["http:", "https:"].includes(new URL(url).protocol)
  ) {
    throw new Error("Invalid external url");
  }

  await shell.openExternal(url);
});

ipcMain.handle("runtime:get-devices", () => runtimeSession.getDevices());
ipcMain.handle("runtime:refresh-devices", () => runtimeSession.refreshDevices());

ipcMain.handle("runtime:run", invokeRuntime);
