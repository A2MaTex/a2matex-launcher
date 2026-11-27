import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

async function connectionFile() {
  const { LOCALAPPDATA, XDG_RUNTIME_DIR, XDG_CONFIG_HOME } = process.env;
  if (process.platform === "win32") {
    if (!LOCALAPPDATA || !path.isAbsolute(LOCALAPPDATA)) throw new Error("Local AppData is unavailable.");
    return path.join(LOCALAPPDATA, "A2MaTeX", "Runtime", "runtime-connection.json");
  }
  if (XDG_RUNTIME_DIR && path.isAbsolute(XDG_RUNTIME_DIR) &&
      (await stat(XDG_RUNTIME_DIR).catch(() => null))?.isDirectory()) {
    return path.join(XDG_RUNTIME_DIR, "a2matex", "runtime-connection.json");
  }
  const config = XDG_CONFIG_HOME && path.isAbsolute(XDG_CONFIG_HOME)
    ? XDG_CONFIG_HOME : path.join(homedir(), ".config");
  return path.join(config, "a2matex", "runtime", "runtime-connection.json");
}

export function createRuntimeSession() {
  let session;

  function getSession() {
    session ??= (async () => {
      const { apiBaseUrl, sessionToken } = JSON.parse(await readFile(await connectionFile(), "utf8"));
      const url = new URL(apiBaseUrl);
      const loopback = /^127\.(\d+\.){2}\d+$/.test(url.hostname) || url.hostname === "[::1]";
      if (url.protocol !== "http:" || !loopback ||
          url.pathname !== "/api/v1" || url.username || url.password || url.search || url.hash ||
          !/^[A-Za-z0-9_-]{43}$/.test(sessionToken ?? "")) {
        throw new Error("Invalid Runtime connection file.");
      }
      return { apiBaseUrl: url.href, sessionToken };
    })().catch(() => {
      session = undefined;
      throw new Error("Start the local Runtime to inspect installed packages.");
    });
    return session;
  }

  return async function inspectPackage(root, packageRef, launcherVersion) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const pending = getSession();
      const { apiBaseUrl, sessionToken } = await pending;
      const response = await fetch(apiBaseUrl + "/product-packages/input-schema", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        headers: {
          Authorization: "Bearer " + sessionToken,
          "Content-Type": "application/json",
          "X-A2MaTeX-Package-Directory": encodeURIComponent(root),
        },
        body: JSON.stringify({ packageRef, launcherVersion }),
      }).catch(() => null);

      if (!response || response.status === 401) {
        if (session === pending) session = undefined;
        await response?.body?.cancel().catch(() => {});
        continue;
      }
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        if (data?.error?.code === "RUNTIME_INCOMPATIBLE") {
          throw new Error("This package requires a compatible Runtime and Launcher version.");
        }
        throw new Error("Runtime could not inspect this package (HTTP " + response.status + ").");
      }
      if (!data?.package || data.inputSchema?.type !== "object") {
        throw new Error("Runtime returned invalid package schema data.");
      }
      return data;
    }
    throw new Error("Could not connect to or authenticate the local Runtime.");
  };
}
