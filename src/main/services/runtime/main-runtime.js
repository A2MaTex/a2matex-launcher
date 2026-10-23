// Copy/adapt this into your Electron main process entry (e.g. src/main/index.js).
const { app, ipcMain } = require("electron");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

function getRuntimePath() {
  if (app.isPackaged) {
    return path.join(
      process.resourcesPath,
      "runtime",
      "bin",
      "a2matex-runtime.exe",
    );
  }

  // Khi chạy ở chế độ development
  return path.resolve(
    app.getAppPath(),
    "resources",
    "runtime",
    "bin",
    "a2matex-runtime.exe",
  );
}

export const invokeRuntime = async (event, rawRequest) => {
  // Basic input validation: never accept an arbitrary executable path from Renderer.
  if (!rawRequest || typeof rawRequest !== "object") {
    throw new Error("Invalid workflow request");
  }

  const request = {
    runId: randomUUID(),
    workflowId: String(rawRequest.workflowId || "").trim(),
    deviceId: String(rawRequest.deviceId || "").trim(),
    inputs:
      rawRequest.inputs && typeof rawRequest.inputs === "object"
        ? rawRequest.inputs
        : {},
  };
  if (!request.workflowId) throw new Error("workflowId is required");

  const runtimePath = getRuntimePath();
  const child = spawn(runtimePath, [], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });

  return await new Promise((resolve, reject) => {
    let stdoutBuffer = "";
    let stderr = "";
    let settled = false;
    let finalResult = null;
    const sender = event.sender;
    const timeout = setTimeout(() => {
      child.kill();
      finish(new Error("Runtime timed out after 30 seconds"));
    }, 30_000);

    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(value);
    }

    function handleLine(line) {
      if (!line.trim()) return;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        stderr += `\nInvalid JSON from runtime: ${line}`;
        return;
      }

      // Keep events associated with this run and send progress to the UI.
      if (sender && !sender.isDestroyed()) {
        sender.send("runtime:event", { ...message, runId: request.runId });
      }
      if (message.type === "completed") finalResult = message.result;
      if (message.type === "error") {
        finish(new Error(message.message || "Runtime returned an error"));
        child.kill();
      }
    }

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdoutBuffer += chunk;
      const lines = stdoutBuffer.split("\n");
      stdoutBuffer = lines.pop() || "";
      for (const line of lines) handleLine(line);
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => finish(error));
    child.on("close", (code) => {
      if (stdoutBuffer.trim()) handleLine(stdoutBuffer);
      if (settled) return;
      if (code === 0 && finalResult !== null)
        finish(null, {
          runId: request.runId,
          result: finalResult,
        });
      else
        finish(new Error(stderr.trim() || `Runtime exited with code ${code}`));
    });

    child.stdin.on("error", (error) => finish(error));
    child.stdin.end(JSON.stringify(request) + "\n");
  });
};