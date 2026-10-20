
import { execFile } from 'node:child_process';
import path from 'node:path';
import { app } from 'electron';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function getAdbPath() {
  if (app.isPackaged) {
    return path.join(
      process.resourcesPath,
      'adb',
      'adb.exe'
    );
  }

  return path.join(
    app.getAppPath(),
    'resources',
    'adb',
    'adb.exe'
  );
}

export async function getDevices() {
  const adbPath = getAdbPath();

  const { stdout } = await execFileAsync(
    adbPath,
    ['devices', '-l'],
    { timeout: 10000, windowsHide: true }
  );

  return stdout
    .split(/\r?\n/)
    .slice(1)
    .filter(line => line.trim() !== '')
    .map(line => {
      const parts = line.trim().split(/\s+/);

      const serial = parts[0];
      const status = parts[1] ?? 'unknown';

      const getDetail = key => {
        const item = parts.find(p => p.startsWith(`${key}:`));
        return item?.slice(key.length + 1) ?? null;
      };

      return {
        id: serial,
        status,
        model: getDetail('model'),
        product: getDetail('product'),
        device: getDetail('device'),
        usable: status === 'device',
      };
    });
}
