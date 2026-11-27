import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getAdbPath } from "../adb.service";

const execFileAsync = promisify(execFile);

export async function adb(deviceId, args) {
  const { stdout } = await execFileAsync(
    getAdbPath(),
    ["-s", deviceId, ...args],
    {
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
      timeout: 15000,
    },
  );

  return stdout;
}
