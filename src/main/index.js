import { app, BrowserWindow } from "electron";
import path from "node:path";
import { pathToFileURL } from "node:url";
import started from "electron-squirrel-startup";
import { registerPackageHandlers } from "./ipc/packages.js";
import { createManagedRuntime } from "./services/runtime/managed-runtime.mjs";
import { useManagedRuntimeConnection } from "./services/runtime/runtime-session.mjs";

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started || !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });

  app.whenReady().then(() => {
    let stopOwnedRuntime;
    if (app.isPackaged && process.platform === "win32") {
      const runtime = createManagedRuntime({
        resources: process.resourcesPath,
        stateDirectory: app.getPath("userData"),
      });
      useManagedRuntimeConnection(runtime.connection);
      stopOwnedRuntime = runtime.reset;
      let stopped = false;
      app.on("before-quit", event => {
        if (stopped) return;
        event.preventDefault();
        void runtime.stop().finally(() => {
          stopped = true;
          app.quit();
        });
      });
    }
    const bindProductWindow = registerPackageHandlers({ stopOwnedRuntime });
    createWindow(bindProductWindow);
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(bindProductWindow);
    });
  });
}

const createWindow = (bindProductWindow) => {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    frame: false,
    // Optional: remove the default menu
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // and load the index.html of the app.
  const url = MAIN_WINDOW_VITE_DEV_SERVER_URL ||
    pathToFileURL(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`)).href;
  bindProductWindow(mainWindow.webContents, url);
  mainWindow.loadURL(url);

  // Open DevTools only during development.
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.webContents.openDevTools();
  }
};

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

import "./ipc/index";
