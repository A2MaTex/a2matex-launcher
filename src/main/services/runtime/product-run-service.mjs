import { createHash, randomUUID } from "node:crypto";
import { isPackageHash, isProductId, isTimestamp, samePackageIdentity } from "../../../shared/package-contract.mjs";
import { isActiveProductRun, isProductRunIntent } from "../../../shared/product-run-contract.mjs";
import { getProductAuthorizationError, isCustomerAccessToken, requestProductAuthorization } from "./product-run-backend.mjs";
import { boundedJSON, PRODUCT_RUN_BODY_LIMIT } from "./product-run-http.mjs";
import { projectProductRun } from "./product-run-view.mjs";

const runtimeErrorCodes = new Set([
  "INVALID_REQUEST", "VALIDATION_FAILED", "RESOURCE_NOT_FOUND", "PAYLOAD_TOO_LARGE",
  "RUNTIME_BUSY", "IDEMPOTENCY_CONFLICT", "AUTHORIZATION_SESSION_UNAVAILABLE", "AUTHORIZATION_INVALID",
  "ADB_UNAVAILABLE", "DEVICE_NOT_FOUND", "DEVICE_OFFLINE", "DEVICE_UNAUTHORIZED", "DEVICE_NOT_READY",
  "PERSISTENCE_FAILED",
]);
const digest = (value) => createHash("sha256").update(value).digest("hex");

function failure(phase, code, status, runGroupId) {
  return {
    ok: false,
    error: { phase, code, ...(status ? { status } : {}), ...(runGroupId ? { runGroupId } : {}) },
  };
}

function runtimeFailure(phase, result) {
  const status = result.response?.status;
  const code = result.data?.error?.code;
  if (!status) return failure(phase, "RUNTIME_UNAVAILABLE");
  if (status === 401) return failure(phase, "RUNTIME_SESSION_CHANGED", status);
  if (runtimeErrorCodes.has(code)) return failure(phase, code, status);
  // Runtime uses the same 503 envelope for disabled authorization and some
  // preparation I/O failures. Its own log gives the actual reason.
  if (phase === "prepare" && status === 503) return failure(phase, "PRODUCT_PREPARATION_UNAVAILABLE", status);
  return failure(phase, "RUNTIME_REQUEST_FAILED", status);
}

function isPrepared(value, requestId, expectedPackage) {
  if (value?.purpose !== "START" || value.requestId !== requestId ||
      !samePackageIdentity(value.package, expectedPackage) ||
      !isProductId(value.executionId) || !isProductId(value.runtimeSessionId) ||
      value.executionId === value.runtimeSessionId || value.previousLeaseFamilyId !== null ||
      !isTimestamp(value.expiresAt) || Date.parse(value.expiresAt) <= Date.now() ||
      !isPackageHash(value.runtimeKeyThumbprint) || typeof value.runtimePublicKey !== "string" ||
      value.runtimePublicKey.length === 0 || value.runtimePublicKey.length > 1024) return false;
  const der = Buffer.from(value.runtimePublicKey, "base64");
  return der.toString("base64") === value.runtimePublicKey && digest(der) === value.runtimeKeyThumbprint;
}

function readAuthorization(value, prepared, requestId) {
  const envelope = value?.authorization?.keyEnvelope;
  const { lease, serverTime } = value?.authorization ?? {};
  if (value?.requestId !== requestId || value.executionId !== prepared.executionId ||
      typeof lease !== "string" || lease.length > 8192 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(lease) ||
      !isTimestamp(serverTime) || envelope?.algorithm !== "RSA-OAEP-SHA256" ||
      envelope.releaseId !== prepared.package.releaseId ||
      envelope.runtimeSessionId !== prepared.runtimeSessionId ||
      envelope.runtimeKeyThumbprint !== prepared.runtimeKeyThumbprint ||
      typeof envelope.encryptedKey !== "string" || !/^[A-Za-z0-9+/]{512}$/.test(envelope.encryptedKey)) return null;
  const { releaseId, algorithm, runtimeSessionId, runtimeKeyThumbprint, encryptedKey } = envelope;
  return { lease, serverTime, keyEnvelope: { releaseId, algorithm, runtimeSessionId, runtimeKeyThumbprint, encryptedKey } };
}

export function createProductRunService({ store, runtime, backendBaseUrl, launcherVersion, requestConfirmation }) {
  const ownedRuns = new WeakMap();
  const packageChanges = new Set();
  let pending;
  let activeRun;

  function releaseCompletedRun(run, snapshot) {
    if (activeRun === run && snapshot && !isActiveProductRun(snapshot)) activeRun = undefined;
  }

  async function checkActiveRun() {
    const run = activeRun;
    if (!run) return;
    try {
      const result = await runtime.readProductRun(run.executionId);
      if (result.response.status === 200) {
        releaseCompletedRun(run, projectProductRun(result.data, run.executionId, run.package));
      }
    } catch {
      // Keep the package reserved until Runtime confirms the RunGroup is terminal.
    }
  }

  async function withPackageChange(productId, change) {
    if (pending?.productId === productId) {
      throw new Error("This package is being prepared to run.");
    }
    if (activeRun?.package.productId === productId) {
      throw new Error("This package is reserved by an active or unconfirmed run.");
    }
    if (packageChanges.has(productId)) throw new Error("A package operation is already in progress.");
    packageChanges.add(productId);
    try {
      return await change();
    } finally {
      packageChanges.delete(productId);
    }
  }

  function installationMatches(installation, expected) {
    return installation.status === "valid" && !installation.syncPending &&
      samePackageIdentity(installation.record, expected);
  }

  function confirmBeforeStart(operation) {
    return new Promise((resolve) => {
      const abort = () => finish(false);
      const timer = setTimeout(abort, 5_000);
      function finish(allowed) {
        clearTimeout(timer);
        operation.signal.removeEventListener("abort", abort);
        operation.confirm = undefined;
        resolve(allowed);
      }
      if (operation.signal.aborted) return finish(false);
      operation.confirm = finish;
      operation.signal.addEventListener("abort", abort, { once: true });
      try {
        requestConfirmation(operation.sender, operation.id);
      } catch {
        finish(false);
      }
    });
  }

  async function start(sender, intent, customerAccessToken, intentId) {
    if (!isProductId(intentId) || !isProductRunIntent(intent) || !isCustomerAccessToken(customerAccessToken)) {
      return failure("validation", "INVALID_REQUEST");
    }
    if (pending || packageChanges.has(intent.package.productId)) return failure("validation", "RUNTIME_BUSY");
    const controller = new AbortController();
    const operation = {
      sender, id: intentId, productId: intent.package.productId, customer: digest(customerAccessToken),
      controller, signal: controller.signal, submitted: false,
    };
    pending = operation;
    let phase = "validation";
    const cancelled = () => failure(phase, "INTENT_CHANGED");
    try {
      boundedJSON(intent, PRODUCT_RUN_BODY_LIMIT);
      await checkActiveRun();
      if (operation.signal.aborted) return cancelled();
      if (activeRun) return failure(phase, "RUNTIME_BUSY");
      const installed = await store.inspectInstalled(intent.package.productId);
      if (operation.signal.aborted) return cancelled();
      if (!installationMatches(installed, intent.package)) return failure(phase, "PACKAGE_NOT_READY");
      phase = "prepare";
      const directory = await store.productsDirectory();
      const access = await runtime.openProductRun(directory);
      if (operation.signal.aborted) return cancelled();
      const prepareId = randomUUID();
      const preparation = await access.prepare({
        requestId: prepareId,
        purpose: "START",
        package: {
          packageRef: installed.record.relativeFilePath.slice("products/".length),
          packageHash: installed.record.packageHash,
          launcherVersion,
        },
      }, operation.signal);
      if (operation.signal.aborted) return cancelled();
      if (![200, 201].includes(preparation.response?.status)) return runtimeFailure(phase, preparation);
      const prepared = preparation.data;
      if (!isPrepared(prepared, prepareId, intent.package)) return failure(phase, "INVALID_RUNTIME_RESPONSE");

      phase = "authorize";
      const requestId = randomUUID();
      const { executionId, runtimeSessionId, runtimePublicKey, runtimeKeyThumbprint } = prepared;
      const { productId, releaseId, packageHash } = prepared.package;
      const authorizationRequest = {
        requestId, purpose: "START", executionId, productId, releaseId, packageHash,
        runtimeSessionId, runtimePublicKey, runtimeKeyThumbprint, previousLeaseFamilyId: null,
      };
      const authorize = () => requestProductAuthorization(backendBaseUrl, customerAccessToken,
        authorizationRequest, operation.signal);
      let grant = await authorize();
      if ((!grant.response || grant.response.status >= 500) && !operation.signal.aborted &&
          Date.parse(prepared.expiresAt) > Date.now()) {
        grant = await authorize();
      }
      if (operation.signal.aborted) return cancelled();
      const status = grant.response?.status;
      if (![200, 201].includes(status)) {
        return { ok: false, error: getProductAuthorizationError(grant) };
      }
      const authorization = readAuthorization(grant.data?.data, prepared, requestId);
      if (!authorization) return failure(phase, "INVALID_BACKEND_RESPONSE");

      phase = "start";
      const currentInstallation = await store.inspectInstalled(productId);
      if (operation.signal.aborted) return cancelled();
      if (!installationMatches(currentInstallation, intent.package) ||
          directory !== await store.productsDirectory()) return failure(phase, "PACKAGE_NOT_READY");
      if (!await confirmBeforeStart(operation) || operation.signal.aborted) return cancelled();
      if (Date.parse(prepared.expiresAt) <= Date.now()) {
        return failure(phase, "AUTHORIZATION_SESSION_UNAVAILABLE");
      }
      const startRequest = { requestId: randomUUID(), runtimeSessionId, authorization, devices: intent.devices };
      operation.submitted = true;
      const result = await access.start(startRequest);
      const snapshot = projectProductRun(result.data, executionId, intent.package);
      const receipt = { executionId, package: intent.package, customer: operation.customer };
      const rejectedBeforeAdmission = result.response?.status === 503 && result.data?.error?.code === "ADB_UNAVAILABLE";
      if (!result.response || (result.response.status >= 500 && !rejectedBeforeAdmission) ||
          ([200, 201].includes(result.response.status) && !snapshot)) {
        ownedRuns.set(sender, receipt);
        activeRun = receipt;
        return failure(phase, "START_UNCERTAIN", result.response?.status, executionId);
      }
      if (![200, 201].includes(result.response.status)) return runtimeFailure(phase, result);
      ownedRuns.set(sender, receipt);
      if (isActiveProductRun(snapshot)) activeRun = receipt;
      return { ok: true, snapshot };
    } catch (error) {
      if (operation.signal.aborted && !operation.submitted) return cancelled();
      if (error instanceof RangeError) return failure(phase, "PAYLOAD_TOO_LARGE");
      const code = phase === "validation" ? "INVALID_REQUEST" :
        phase === "authorize" ? "BACKEND_AUTHORIZATION_FAILED" : "RUNTIME_UNAVAILABLE";
      return failure(phase, code);
    } finally {
      pending = undefined;
    }
  }

  async function read(sender, runGroupId, customerAccessToken) {
    const owned = ownedRuns.get(sender);
    if (!owned || owned.executionId !== runGroupId || !isCustomerAccessToken(customerAccessToken) ||
        owned.customer !== digest(customerAccessToken)) {
      return failure("read", "RESOURCE_NOT_FOUND");
    }
    try {
      const result = await runtime.readProductRun(runGroupId);
      if (result.response.status !== 200) return runtimeFailure("read", result);
      const snapshot = projectProductRun(result.data, runGroupId, owned.package);
      releaseCompletedRun(owned, snapshot);
      return snapshot ? { ok: true, snapshot } : failure("read", "INVALID_RUNTIME_RESPONSE");
    } catch {
      return failure("read", "RUNTIME_UNAVAILABLE");
    }
  }

  function confirm(sender, id, customerAccessToken) {
    if (pending?.sender !== sender || pending.id !== id) return;
    pending.confirm?.(isCustomerAccessToken(customerAccessToken) && pending.customer === digest(customerAccessToken));
  }

  function cancel(sender, id) {
    if (pending?.sender === sender && pending.id === id && !pending.submitted) pending.controller.abort();
  }

  return { start, read, confirm, cancel, withPackageChange };
}
