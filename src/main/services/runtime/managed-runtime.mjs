import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const startupTimeoutMs = 20_000;
const shutdownTimeoutMs = 12_000;

export function createManagedRuntime({ resources, stateDirectory }) {
  const runtimeDirectory = path.join(resources, "runtime");
  let current;
  let generation = 0;
  let closing = false;
  let resetting;

  async function start(instance) {
    const { keyId } = JSON.parse(await readFile(path.join(runtimeDirectory, "release.json"), "utf8"));
    if (typeof keyId !== "string" || !/^[A-Za-z0-9_.-]{1,64}$/.test(keyId)) {
      throw new Error("Invalid bundled Runtime verification key ID.");
    }
    const configPath = path.join(stateDirectory, "bundled-runtime.yaml");
    const config = {
      adb: { executable_path: path.join(resources, "adb", "adb.exe"), allow_path_fallback: false },
      production: {
        authorization_enabled: true,
        verification_key_files: { [keyId]: path.join(runtimeDirectory, "backend.public.pem") },
      },
    };
    await mkdir(stateDirectory, { recursive: true });
    await writeFile(configPath, JSON.stringify(config), "utf8");
    if (closing || instance.controller.signal.aborted) throw new Error("Bundled Runtime startup cancelled.");

    const child = spawn(path.join(runtimeDirectory, "runtime-host.exe"), [
      path.join(runtimeDirectory, "a2matex-runtime.exe"),
      configPath,
    ], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    instance.child = child;
    child.stdin.on("error", () => {});
    // Runtime writes diagnostic logs to stderr and its local session only to stdout.
    child.stderr.pipe(process.stderr, { end: false });
    instance.exited = new Promise(resolve => {
      child.once("close", () => {
        if (current === instance) current = undefined;
        instance.controller.abort();
        resolve();
      });
    });
    return new Promise((resolve, reject) => {
      let output = "";
      const timer = setTimeout(() => {
        reject(new Error("Bundled Runtime did not become ready in time."));
        void stopProcess(instance);
      }, startupTimeoutMs);
      child.stdout.setEncoding("utf8");
      function receive(chunk) {
        output += chunk;
        if (output.length > 1024) {
          clearTimeout(timer);
          reject(new Error("Invalid bundled Runtime readiness response."));
          void stopProcess(instance);
          return;
        }
        if (!output.includes("\n")) return;
        clearTimeout(timer);
        child.stdout.off("data", receive);
        try {
          const { apiBaseUrl, sessionToken } = JSON.parse(output.trim());
          resolve({ apiBaseUrl, sessionToken, generation: instance.generation, closed: instance.controller.signal });
        } catch {
          reject(new Error("Invalid bundled Runtime readiness response."));
          void stopProcess(instance);
        }
      }
      child.stdout.on("data", receive);
      child.once("error", () => {
        clearTimeout(timer);
        reject(new Error("Could not start bundled Runtime."));
      });
      child.once("close", code => {
        clearTimeout(timer);
        reject(new Error(code === 2 ? "Runtime is already in use. Close the other Runtime and try again."
          : "Bundled Runtime exited before it was ready. Check the Runtime log."));
      });
    });
  }

  function stopProcess(instance) {
    if (!instance?.child) return Promise.resolve();
    instance.stopping ??= (async () => {
      const child = instance.child;
      if (!child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.end("shutdown\n");
      const timer = setTimeout(() => child.kill(), shutdownTimeoutMs);
      try {
        await instance.exited;
      } finally {
        clearTimeout(timer);
      }
    })();
    return instance.stopping;
  }

  function reset() {
    if (resetting) return resetting;
    if (!current) return Promise.resolve();
    const instance = current;
    instance.controller.abort();
    resetting = stopProcess(instance).then(() => instance.ready.catch(() => {})).finally(() => {
      if (current === instance) current = undefined;
      resetting = undefined;
    });
    return resetting;
  }

  function connection() {
    if (closing) return Promise.reject(new Error("Launcher is shutting down."));
    if (resetting) return resetting.then(connection);
    if (!current) {
      const instance = { generation: ++generation, controller: new AbortController() };
      current = instance;
      instance.ready = start(instance).catch(async error => {
        await stopProcess(instance);
        if (current === instance) current = undefined;
        throw error;
      });
    }
    return current.ready;
  }

  return {
    connection,
    reset,
    async stop() {
      closing = true;
      await reset();
    },
  };
}
