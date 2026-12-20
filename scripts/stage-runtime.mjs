import { execFileSync } from "node:child_process";
import { createPublicKey } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadEnv } from "vite";
import { storageOrigins } from "../src/main/services/packages/package-download.mjs";
import { httpsUrl } from "../src/shared/package-contract.mjs";

const env = loadEnv("production", process.cwd(), ["VITE_", "A2MATEX_RUNTIME_"]);
if (env.VITE_ENABLE_PRODUCT_RUN !== "true" || !httpsUrl(env.VITE_API_BASE_URL) ||
    storageOrigins(env.VITE_PACKAGE_STORAGE_ORIGINS).size === 0) {
  throw new Error("Configure Product Run, the HTTPS Backend URL, and storage origins for the release build.");
}

const keyId = env.A2MATEX_RUNTIME_KEY_ID;
const keyFile = env.A2MATEX_RUNTIME_PUBLIC_KEY_FILE;
if (!keyId || !/^[A-Za-z0-9_.-]{1,64}$/.test(keyId)) {
  throw new Error("Set A2MATEX_RUNTIME_KEY_ID in .env or the shell to the Backend signing key ID (1–64 letters, digits, dots, underscores or hyphens).");
}
if (!keyFile) {
  throw new Error("Set A2MATEX_RUNTIME_PUBLIC_KEY_FILE in .env or the shell to the Backend Ed25519 public PEM path.");
}
const publicPem = (await readFile(keyFile, "utf8")).trim();
if (!/^-----BEGIN PUBLIC KEY-----[\r\n]+[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----$/.test(publicPem)) {
  throw new Error("Expected a PEM file containing only the Backend public verification key.");
}
const publicKey = createPublicKey(publicPem);
if (publicKey.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 verification key.");

const binary = "a2matex-runtime.exe";
const source = process.env.A2MATEX_RUNTIME_BINARY ?? path.join("resources", "runtime", "bin", binary);
const pe = await readFile(source);
if (pe.length < 64 || pe.readUInt16LE(0) !== 0x5a4d) throw new Error("Expected a Windows Runtime executable.");
const peOffset = pe.readUInt32LE(60);
if (peOffset > pe.length - 6 || pe.readUInt32LE(peOffset) !== 0x4550 || pe.readUInt16LE(peOffset + 4) !== 0x8664) {
  throw new Error("Expected a Windows x64 Runtime executable.");
}
const target = path.join(".runtime-bundle", "runtime");
await mkdir(target, { recursive: true });
execFileSync("go", ["build", "-trimpath", "-o", path.join(target, "runtime-host.exe"),
  path.join("scripts", "runtime-host", "main_windows.go")], {
  env: { ...process.env, GOOS: "windows", GOARCH: "amd64", CGO_ENABLED: "0" },
  stdio: "inherit",
});
await copyFile(source, path.join(target, binary));
await writeFile(path.join(target, "backend.public.pem"), publicKey.export({ type: "spki", format: "pem" }));
await writeFile(path.join(target, "release.json"), JSON.stringify({ keyId }));
console.log("Staged bundled Windows Runtime and Backend verification key.");
