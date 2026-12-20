import { createHash, randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { isPackageHash, isProductId, isTimestamp, packageRef, samePackageIdentity } from "../../../shared/package-contract.mjs";
import { isActiveProductRun, isProductRunAction, isProductRunIntent } from "../../../shared/product-run-contract.mjs";
import { getProductAuthorizationError, isCustomerAccessToken, readProductCustomer, requestProductAuthorization,
  rotateCustomerCredentials } from "./product-run-backend.mjs";
import { boundedJSON, PRODUCT_RUN_BODY_LIMIT } from "./product-run-http.mjs";
import { parseProductReports, parseProductSnapshot, projectProductRun, validReportQuery } from "./product-run-view.mjs";
import { observeProductRun } from "./product-run-observer.mjs";
import { applyProductRunSnapshot } from "./product-run-reducer.mjs";
import { authorizationMatchesLease, isInitialProductLease, readLeaseMetadata } from "./product-run-lease.mjs";
import { cancelProductRunRenewal, clearProductRunRenewal, confirmPendingProductLease, renewProductRun } from "./product-run-renewal.mjs";
import { productRenewalClock, scheduleProductRenewal } from "./product-run-scheduler.mjs";
import { RuntimeReadinessError } from "./runtime-session.mjs";

const runtimeErrorCodes = new Set([
  "INVALID_REQUEST", "VALIDATION_FAILED", "RESOURCE_NOT_FOUND", "PAYLOAD_TOO_LARGE",
  "RUNTIME_BUSY", "IDEMPOTENCY_CONFLICT", "AUTHORIZATION_SESSION_UNAVAILABLE", "AUTHORIZATION_INVALID",
  "ADB_UNAVAILABLE", "DEVICE_NOT_FOUND", "DEVICE_OFFLINE", "DEVICE_UNAUTHORIZED", "DEVICE_NOT_READY",
  "PERSISTENCE_FAILED", "AUTHORIZATION_EXPIRED", "INVALID_EXECUTION_STATE",
]);
const actionTargets = { PAUSE: "PAUSED", RESUME: "RUNNING", CANCEL: "CANCELLED" };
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
  if (status === 404) return failure(phase, "RESOURCE_NOT_FOUND", status);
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

export function createProductRunService({
  store: publicStore, privateStore, runtime, backendBaseUrl, launcherVersion, requestConfirmation, notifyView,
  notifyCredentials, stopOwnedRuntime, actionPollDelays = [250, 500, 1000, 2000, 3000], observationOptions,
  renewalClock = productRenewalClock,
}) {
  const packageChanges = new Set();
  let pending;
  let currentRun;
  let account;
  let accountSender;
  let attachment;
  let binding;
  let customerBinding;
  let bootstrapCandidate;
  let retiringRuntime;
  let revision = 0;
  let observer;
  let scheduler;

  function blocksStart(run) {
    return run && (!run.snapshot || isActiveProductRun(run.snapshot));
  }

  function ownsAttachment(sender, token) {
    return attachment?.sender === sender && isCustomerAccessToken(token) && attachment.tokenHash === digest(token);
  }

  function ownedRun(sender, runGroupId, token) {
    const run = currentRun;
    return ownsAttachment(sender, token) && run && run.executionId === runGroupId && run.account === attachment.account ? run : null;
  }

  function viewFor(owner) {
    const run = currentRun?.account === owner ? currentRun : null;
    return { revision, current: run ? {
      runGroupId: run.executionId,
      productId: run.package.productId,
      snapshot: run.snapshot ? projectProductRun(run.snapshot) : null,
      ...(run.connection ? { connection: run.connection, messages: run.messages ?? [], historyGap: Boolean(run.historyGap),
        messagesTruncated: Boolean(run.messagesTruncated) } : {}),
      ...(run.action ? { pendingAction: { action: run.action.action, state: run.action.state } } : {}),
      ...(run.signInRequired ? { signInRequired: true } : {}),
      ...(run.renewalStatus ? { renewalStatus: run.renewalStatus } : {}),
    } : null };
  }

  function publishView() {
    updateRenewal();
    revision++;
    if (attachment) notifyView?.(attachment.sender, attachment.id, viewFor(attachment.account));
  }

  function canRenewProductRun(run) {
    return !run.recovered && isActiveProductRun(run.snapshot) &&
      ["ACTIVE", "RENEWAL_REQUIRED"].includes(run.snapshot.authorization.state);
  }

  function tracksLease(run) {
    return run && run.account === account && !run.recovered && isActiveProductRun(run.snapshot) &&
      !["EXPIRED", "ENDED"].includes(run.snapshot.authorization.state);
  }

  function stopRenewal() {
    scheduler?.stop();
    scheduler = undefined;
  }

  function updateRenewal() {
    const run = currentRun;
    if (!tracksLease(run)) {
      if (run?.snapshot) {
        clearProductRunRenewal(run);
        run.renewalStatus = undefined;
        run.signInRequired = false;
      }
      stopRenewal();
      return;
    }
    if (!canRenewProductRun(run)) {
      cancelProductRunRenewal(run);
    } else if (confirmPendingProductLease(run, run.snapshot.authorization)) {
      run.renewalStatus = undefined;
      run.signInRequired = false;
    }
    if (!run.acceptedLease || !run.account.credentials) return;
    if (scheduler?.run !== run) {
      stopRenewal();
      scheduler = { run, ...scheduleProductRenewal({
        clock: renewalClock,
        getLease: () => currentRun === run && tracksLease(run) ? run.acceptedLease : undefined,
        expiryPending: () => run.snapshot.authorization.state === "EXPIRING",
        needsRenewal: (lease) => {
          const view = run.snapshot.authorization;
          return view.state === "RENEWAL_REQUIRED" && authorizationMatchesLease(view, lease.claims);
        },
        renew: () => renewCurrentRun(run.executionId),
        reconcile: (signal) => reconcile(run, true, signal),
        report: (status) => {
          if (run.renewalStatus === status) return;
          run.renewalStatus = status;
          publishView();
        },
      }) };
    }
    scheduler.update();
  }

  function wake() {
    scheduler?.wake();
    if (scheduler && !observer) startObservation(scheduler.run);
  }

  function confirmInitialLease(run) {
    if (run.initialLease && canRenewProductRun(run) && authorizationMatchesLease(run.snapshot.authorization, run.initialLease.claims)) {
      run.acceptedLease = run.initialLease;
      run.initialLease = undefined;
    }
  }

  function stopObservation() {
    observer?.controller.abort();
    observer = undefined;
  }

  function startObservation(run) {
    if (!runtime.openProductEventStream || run.submitting || run.recovered || run.account !== account || observer?.run === run) return;
    stopObservation();
    const entry = { run, controller: new AbortController() };
    observer = entry;
    const isCurrent = () => observer === entry && currentRun === run && account === run.account;
    void observeProductRun({ ...observationOptions, run, runtime, reconcile, isCurrent, publish: publishView, updateRenewal,
      signal: entry.controller.signal }).catch(() => {
      if (isCurrent()) {
        run.connection = "UNAVAILABLE";
        publishView();
      }
    }).finally(() => { if (observer === entry) observer = undefined; });
  }

  function discardObservation() {
    stopObservation();
    stopRenewal();
    if (currentRun) {
      currentRun.messages = undefined;
      clearProductRunRenewal(currentRun);
      if (currentRun.action) clearAction(currentRun, currentRun.action);
    }
  }

  function detachView(sender) {
    if (binding?.sender === sender) {
      binding.controller.abort();
      binding = undefined;
    }
    if (attachment?.sender === sender) {
      for (const controller of attachment.reports.values()) controller.abort();
      attachment = undefined;
    }
    if (pending?.sender === sender && !pending.submitted) pending.controller.abort();
  }

  function clearCustomerSession(sender) {
    if (accountSender !== sender && binding?.sender !== sender && customerBinding?.sender !== sender) return;
    detachView(sender);
    resetCustomerBinding();
    bootstrapCandidate = undefined;
    releaseAccount();
  }

  function resetCustomerBinding() {
    customerBinding?.controller.abort();
    customerBinding = undefined;
  }

  function releaseAccount() {
    if (account) {
      account.controller.abort();
      account.credentials = undefined;
      account.candidate = undefined;
      account.syncedPair = undefined;
      account.previousPair = undefined;
    }
    discardObservation();
    if (account && stopOwnedRuntime && !retiringRuntime) {
      const retiring = currentRun;
      retiringRuntime = stopOwnedRuntime().then(() => {
        if (currentRun === retiring) currentRun = undefined;
      }).catch(() => {}).finally(() => { retiringRuntime = undefined; });
    }
    account = undefined;
    accountSender = undefined;
    if (!blocksStart(currentRun)) currentRun = undefined;
  }

  function bindAccount(sender, profileId, attempt) {
    if (account?.profileId !== profileId) {
      if (pending && !pending.submitted) pending.controller.abort();
      if (attachment) detachView(attachment.sender);
      if (binding && binding !== attempt && binding.tokenHash !== attempt.tokenHash) detachView(binding.sender);
      if (customerBinding && customerBinding !== attempt) resetCustomerBinding();
      releaseAccount();
      account = { profileId, controller: new AbortController() };
    }
    accountSender = sender;
    return account;
  }

  const pairHash = ({ accessToken, refreshToken }) => digest(`${accessToken}\n${refreshToken}`);
  const authFailure = (code) => failure("authorize", code);
  const authSuccess = (owner) => ({ ok: true, credentials: owner.credentials });

  async function verifyRotation(refreshToken, expectedProfile, signal) {
    const rotated = await rotateCustomerCredentials(backendBaseUrl, refreshToken, signal);
    if (!rotated.credentials) return authFailure(rotated.code);
    // The refresh token has already rotated. Retain the new pair while retrying only the profile read.
    return verifyRotatedProfile(rotated.credentials, expectedProfile, signal);
  }

  async function verifyRotatedProfile(credentials, expectedProfile, signal) {
    const verified = await readProductCustomer(backendBaseUrl, credentials.accessToken, signal);
    if (!verified.profileId) {
      return { ...authFailure([401, 403].includes(verified.response?.status)
        ? "CUSTOMER_SIGN_IN_REQUIRED" : "CUSTOMER_REFRESH_UNAVAILABLE"), candidate: credentials };
    }
    if (expectedProfile && expectedProfile !== verified.profileId) return authFailure("CUSTOMER_SIGN_IN_REQUIRED");
    return { ok: true, credentials, profileId: verified.profileId };
  }

  function refreshAccount(owner, rejectedToken) {
    if (!owner?.credentials || owner !== account) return authFailure("CUSTOMER_SIGN_IN_REQUIRED");
    if (owner.credentials.accessToken !== rejectedToken) return authSuccess(owner);
    if (owner.refreshDenied) return authFailure("CUSTOMER_SIGN_IN_REQUIRED");
    if (owner.refreshing) return owner.refreshing;
    const { signal } = owner.controller;
    owner.refreshing = (async () => {
      try {
        const old = owner.credentials;
        const result = owner.candidate
          ? await verifyRotatedProfile(owner.candidate, owner.profileId, signal)
          : await verifyRotation(old.refreshToken, owner.profileId, signal);
        if (owner !== account || signal.aborted) return authFailure("INTENT_CHANGED");
        if (!result.ok) {
          owner.refreshDenied = result.error.code === "CUSTOMER_SIGN_IN_REQUIRED";
          owner.candidate = owner.refreshDenied ? undefined : result.candidate;
          return authFailure(result.error.code);
        }
        owner.candidate = undefined;
        owner.previousPair = pairHash(old);
        owner.credentials = result.credentials;
        if (attachment?.account === owner) attachment.tokenHash = digest(result.credentials.accessToken);
        notifyCredentials?.(accountSender, old, result.credentials);
        scheduler?.credentialsChanged();
        return authSuccess(owner);
      } catch {
        return authFailure("CUSTOMER_REFRESH_UNAVAILABLE");
      } finally {
        if (owner.controller.signal === signal) owner.refreshing = undefined;
      }
    })();
    return owner.refreshing;
  }

  function syncCustomer(sender, credentials, refresh = false) {
    if (!isCustomerAccessToken(credentials?.accessToken) || !isCustomerAccessToken(credentials?.refreshToken) ||
        typeof refresh !== "boolean") return authFailure("CUSTOMER_SIGN_IN_REQUIRED");
    const { accessToken, refreshToken } = credentials;
    const hash = pairHash(credentials);
    if (accountSender === sender && account.credentials) {
      if (hash === pairHash(account.credentials)) {
        account.syncedPair = hash;
        return refresh ? refreshAccount(account, accessToken) : authSuccess(account);
      }
      if (hash === account.syncedPair || hash === account.previousPair) return authSuccess(account);
    }
    if (customerBinding?.sender === sender && customerBinding.hash === hash) return customerBinding.flight;
    resetCustomerBinding();
    if (bootstrapCandidate?.hash !== hash) bootstrapCandidate = undefined;
    const attempt = { sender, hash, tokenHash: digest(accessToken), controller: new AbortController() };
    customerBinding = attempt;
    attempt.flight = (async () => {
      try {
        const { signal } = attempt.controller;
        let profile = await readProductCustomer(backendBaseUrl, accessToken, signal);
        if (customerBinding !== attempt) return authFailure("INTENT_CHANGED");
        let pair = { accessToken, refreshToken };
        if (!account && profile.response?.status === 401) {
          const result = bootstrapCandidate
            ? await verifyRotatedProfile(bootstrapCandidate.credentials, undefined, signal)
            : await verifyRotation(refreshToken, undefined, signal);
          if (customerBinding !== attempt) return authFailure("INTENT_CHANGED");
          if (!result.ok) {
            if (result.error.code === "CUSTOMER_REFRESH_UNAVAILABLE" && result.candidate) {
              bootstrapCandidate = { hash, credentials: result.candidate };
            }
            return authFailure(result.error.code);
          }
          bootstrapCandidate = undefined;
          profile = result;
          pair = result.credentials;
        }
        if (!profile.profileId) return { ok: false, error: getProductAuthorizationError(profile) };
        const owner = bindAccount(sender, profile.profileId, attempt);
        if (!owner.credentials || (hash !== owner.syncedPair && hash !== owner.previousPair)) {
          if (owner.credentials && pairHash(owner.credentials) !== hash) {
            owner.controller.abort();
            owner.controller = new AbortController();
            owner.refreshing = undefined;
            owner.candidate = undefined;
            owner.previousPair = undefined;
            owner.refreshDenied = false;
          }
          owner.credentials = pair;
          owner.syncedPair = hash;
          if (currentRun?.account === owner && currentRun.signInRequired) {
            currentRun.signInRequired = false;
            publishView();
          } else updateRenewal();
          scheduler?.credentialsChanged();
        }
        return refresh && owner.credentials.accessToken === accessToken ? refreshAccount(owner, accessToken) : authSuccess(owner);
      } catch {
        return authFailure("CUSTOMER_REFRESH_UNAVAILABLE");
      } finally {
        if (customerBinding === attempt) customerBinding = undefined;
      }
    })();
    return attempt.flight;
  }

  async function attachView(sender, token, viewId) {
    if (!isCustomerAccessToken(token) || !isProductId(viewId)) return failure("read", "INVALID_REQUEST");
    if (binding) detachView(binding.sender);
    if (attachment) detachView(attachment.sender);
    const attempt = { sender, tokenHash: digest(token), controller: new AbortController() };
    binding = attempt;
    try {
      if (customerBinding?.sender === sender) await customerBinding.flight;
      if (binding !== attempt) return failure("read", "INTENT_CHANGED");
      const customer = await readProductCustomer(backendBaseUrl, token, attempt.controller.signal);
      if (binding !== attempt) return failure("read", "INTENT_CHANGED");
      if (!customer.profileId) return { ok: false, error: getProductAuthorizationError(customer) };
      bindAccount(sender, customer.profileId, attempt);
      attachment = { sender, id: viewId, tokenHash: digest(token), account, reports: new Map() };
      return { ok: true, view: viewFor(account) };
    } catch {
      return failure("authorize", "BACKEND_AUTHORIZATION_FAILED");
    } finally {
      if (binding === attempt) binding = undefined;
    }
  }

  function applySnapshot(run, data, generation, phase) {
    const snapshot = parseProductSnapshot(data, run.executionId, run.package);
    if (snapshot?.runGroup.requestId !== run.requestId) return failure(phase, "INVALID_RUNTIME_RESPONSE");
    if (generation < run.generation || (generation !== run.generation && isActiveProductRun(snapshot))) {
      return failure(phase, "RUNTIME_SESSION_CHANGED");
    }
    const updated = applyProductRunSnapshot(run, snapshot);
    if (updated && generation !== run.generation) {
      run.generation = generation;
      run.recovered = true;
      if (observer?.run === run) {
        stopObservation();
        run.connection = "UNAVAILABLE";
      }
    }
    if (updated) confirmInitialLease(run);
    return { ok: true, updated, cursor: snapshot.cursor };
  }

  function actionSettled(run, action) {
    return run.snapshot && (!isActiveProductRun(run.snapshot) || run.snapshot.runGroup.status === actionTargets[action] ||
      (action === "RESUME" && run.snapshot.authorization.state === "EXPIRED"));
  }

  function clearAction(run, operation) {
    if (run.action !== operation) return;
    run.action = undefined;
    operation.controller.abort();
  }

  async function reconcile(run, checkActive = false, signal) {
    if (run.submitting) return { ok: true, snapshot: null };
    if (run.reading) return run.reading;
    const owner = account;
    async function readSnapshot() {
      try {
        let result = await runtime.readProductRun(run.executionId, { signal });
        if (checkActive && result.response?.status === 404) {
          if (signal?.aborted || currentRun !== run || account !== owner) return failure("read", "INTENT_CHANGED");
          const active = await runtime.readActiveProductRun({ signal });
          if (active.response?.status === 200 && active.data?.runGroup?.id === run.executionId) result = active;
        }
        if (signal?.aborted || currentRun !== run || account !== owner) return failure("read", "RESOURCE_NOT_FOUND");
        if (result.response?.status !== 200) {
          if (result.generation > run.generation || result.response?.status === 401) markRuntimeChanged(run);
          return runtimeFailure("read", result);
        }
        const applied = applySnapshot(run, result.data, result.generation, "read");
        if (!applied.ok) {
          if (result.generation > run.generation) markRuntimeChanged(run);
          return applied;
        }
        const operation = run.action;
        const settled = operation && !operation.awaitingResponse && actionSettled(run, operation.action);
        if (settled) clearAction(run, operation);
        if (applied.updated || settled) publishView();
        return { ok: true, snapshot: projectProductRun(run.snapshot), cursor: applied.cursor };
      } catch (error) {
        if (error instanceof RuntimeReadinessError) {
          if (error.code === "RUNTIME_SESSION_CHANGED" && !signal?.aborted && currentRun === run && account === owner) {
            markRuntimeChanged(run);
          }
          return failure("read", error.code, error.status);
        }
        return failure("read", "RUNTIME_UNAVAILABLE");
      } finally {
        run.reading = undefined;
      }
    }
    run.reading = readSnapshot();
    return run.reading;
  }

  async function withPackageChange(productId, change) {
    if (pending?.productId === productId) {
      throw new Error("This package is being prepared to run.");
    }
    if (blocksStart(currentRun) && currentRun.package.productId === productId) {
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
      const timer = setTimeout(() => finish("timeout"), 5_000);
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
        if (requestConfirmation(operation.sender, operation.id) === false) finish("unavailable");
      } catch {
        finish("unavailable");
      }
    });
  }

  async function start(sender, intent, customerAccessToken, intentId) {
    if (!isProductId(intentId) || !isProductRunIntent(intent) || !isCustomerAccessToken(customerAccessToken)) {
      return failure("validation", "INVALID_REQUEST");
    }
    if (!ownsAttachment(sender, customerAccessToken)) return failure("validation", "CUSTOMER_SIGN_IN_REQUIRED");
    if (pending || packageChanges.has(intent.package.productId)) return failure("validation", "RUNTIME_BUSY");
    const controller = new AbortController();
    const operation = {
      sender, id: intentId, productId: intent.package.productId, attachment,
      controller, signal: controller.signal, submitted: false,
    };
    pending = operation;
    let phase = "validation";
    const cancelled = () => failure(phase, "INTENT_CHANGED");
    try {
      boundedJSON(intent, PRODUCT_RUN_BODY_LIMIT);
      if (retiringRuntime) await retiringRuntime;
      if (operation.signal.aborted) return cancelled();
      if (blocksStart(currentRun)) await reconcile(currentRun);
      if (operation.signal.aborted) return cancelled();
      if (blocksStart(currentRun)) return failure(phase, "RUNTIME_BUSY");
      const store = intent.channel === "PRIVATE" ? privateStore : publicStore;
      const installed = await store.inspectInstalled(intent.package.productId);
      if (operation.signal.aborted) return cancelled();
      if (!installationMatches(installed, intent.package)) return failure(phase, "PACKAGE_NOT_READY");
      phase = "prepare";
      const directory = await store.productsDirectory();
      const access = await runtime.openProductRun(directory, operation.signal);
      if (operation.signal.aborted) return cancelled();
      const prepareId = randomUUID();
      const preparation = await access.prepare({
        requestId: prepareId,
        purpose: "START",
        package: {
          packageRef: packageRef(intent.package.productId),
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
      let sampledAt;
      const authorize = () => {
        sampledAt = renewalClock.now();
        return requestProductAuthorization(backendBaseUrl, customerAccessToken, authorizationRequest, operation.signal);
      };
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
      const initialLease = readLeaseMetadata(authorization, sampledAt);
      if (!authorization || !isInitialProductLease(initialLease, prepared)) return failure(phase, "INVALID_BACKEND_RESPONSE");

      phase = "start";
      const currentInstallation = await store.inspectInstalled(productId);
      if (operation.signal.aborted) return cancelled();
      if (!installationMatches(currentInstallation, intent.package) ||
          directory !== await store.productsDirectory()) return failure(phase, "PACKAGE_NOT_READY");
      const confirmation = await confirmBeforeStart(operation);
      if (operation.signal.aborted) return cancelled();
      if (confirmation === "timeout") return failure(phase, "RUN_CONFIRMATION_TIMEOUT");
      if (confirmation === "unavailable") return failure(phase, "RUN_CONFIRMATION_UNAVAILABLE");
      if (confirmation !== true) return cancelled();
      await access.verifyReady(operation.signal);
      if (operation.signal.aborted) return cancelled();
      if (Date.parse(prepared.expiresAt) <= Date.now()) {
        return failure(phase, "AUTHORIZATION_SESSION_UNAVAILABLE");
      }
      const startRequest = { requestId: randomUUID(), runtimeSessionId, authorization, devices: intent.devices };
      boundedJSON(startRequest, PRODUCT_RUN_BODY_LIMIT);
      operation.submitted = true;
      const previousRun = currentRun;
      const run = { executionId, requestId: startRequest.requestId, package: intent.package,
        account: operation.attachment.account, generation: access.generation, snapshot: null, submitting: true, initialLease };
      stopObservation();
      currentRun = run;
      publishView();
      let result;
      try {
        result = await access.start(startRequest);
      } catch {
        result = { response: null, data: null };
      } finally {
        run.submitting = false;
      }
      const snapshot = parseProductSnapshot(result.data, executionId, intent.package);
      const matchesAdmission = snapshot?.runGroup.requestId === startRequest.requestId &&
        authorizationMatchesLease(snapshot.authorization, initialLease.claims);
      const rejectedBeforeAdmission = result.response?.status === 503 && result.data?.error?.code === "ADB_UNAVAILABLE";
      if (!result.response || (result.response.status >= 500 && !rejectedBeforeAdmission) ||
          ([200, 201].includes(result.response.status) && !matchesAdmission)) {
        startObservation(run);
        return operation.attachment === attachment
          ? failure(phase, "START_UNCERTAIN", result.response?.status, executionId) : cancelled();
      }
      const admitted = [200, 201].includes(result.response.status);
      if (admitted) {
        applyProductRunSnapshot(run, snapshot);
        confirmInitialLease(run);
        run.processedCursor = snapshot.cursor;
        if (result.response.status === 200 && runtime.openProductEventStream) run.historyGap = true;
        startObservation(run);
      } else {
        currentRun = previousRun?.account === account ? previousRun : undefined;
        if (currentRun) startObservation(currentRun);
      }
      publishView();
      if (operation.attachment !== attachment) return cancelled();
      return admitted ? { ok: true, snapshot: projectProductRun(snapshot) } : runtimeFailure(phase, result);
    } catch (error) {
      if (operation.signal.aborted && !operation.submitted) return cancelled();
      if (error instanceof RuntimeReadinessError) return failure(phase, error.code, error.status);
      if (error instanceof RangeError) return failure(phase, "PAYLOAD_TOO_LARGE");
      const code = phase === "validation" ? "INVALID_REQUEST" :
        phase === "authorize" ? "BACKEND_AUTHORIZATION_FAILED" : "RUNTIME_UNAVAILABLE";
      return failure(phase, code);
    } finally {
      pending = undefined;
    }
  }

  async function read(sender, runGroupId, customerAccessToken) {
    const attached = attachment;
    const run = ownedRun(sender, runGroupId, customerAccessToken);
    const denied = () => failure("read", "RESOURCE_NOT_FOUND");
    if (!run) return denied();
    const result = await reconcile(run);
    if (attached !== attachment || run !== currentRun) return denied();
    startObservation(run);
    return result.ok ? { ok: true, snapshot: result.snapshot } : result;
  }

  async function renew(sender, runGroupId, customerAccessToken) {
    const run = ownedRun(sender, runGroupId, customerAccessToken);
    if (!run) return failure("renew", "RESOURCE_NOT_FOUND");
    return renewCurrentRun(runGroupId, customerAccessToken);
  }

  async function renewCurrentRun(runGroupId, fallbackToken) {
    const run = currentRun;
    if (!run || run.executionId !== runGroupId || run.account !== account) return failure("renew", "RESOURCE_NOT_FOUND");
    if (!canRenewProductRun(run)) return failure("renew", "INVALID_EXECUTION_STATE");
    const token = run.account.credentials?.accessToken ?? fallbackToken;
    if (!token) return failure("renew", "CUSTOMER_SIGN_IN_REQUIRED");
    const generation = run.generation;
    const isCurrent = () => currentRun === run && run.account === account && run.generation === generation && canRenewProductRun(run);
    const result = await renewProductRun({ run, runtime, backendBaseUrl, token, isCurrent, now: renewalClock.now,
      refreshToken: run.account.credentials ? (rejected) => refreshAccount(run.account, rejected) : undefined });
    if (!isCurrent()) return failure("renew", "INTENT_CHANGED");
    if (result.error?.code === "RUNTIME_SESSION_CHANGED") {
      markRuntimeChanged(run);
      void reconcile(run, true);
      return result;
    }
    const signInRequired = result.error?.code === "CUSTOMER_SIGN_IN_REQUIRED";
    if (Boolean(run.signInRequired) !== signInRequired) {
      run.signInRequired = signInRequired;
      publishView();
    }
    if (result.ok) {
      updateRenewal();
      void reconcile(run);
    }
    return result;
  }

  function markRuntimeChanged(run) {
    if (run.recovered) return;
    stopObservation();
    run.recovered = true;
    run.connection = "UNAVAILABLE";
    publishView();
  }

  async function pollAction(run, operation, immediate, checkActive) {
    for (const delay of immediate ? [0, ...actionPollDelays] : actionPollDelays) {
      if (delay > 0) await wait(delay, undefined, { signal: operation.controller.signal }).catch(() => {});
      // A read that started before the POST cannot reconcile an uncertain result.
      if (immediate && run.reading) await run.reading;
      if (currentRun !== run || run.action !== operation) return;
      await reconcile(run, checkActive);
      immediate = false;
      checkActive = false;
    }
    if (currentRun === run && run.action === operation && operation.state !== "UNCERTAIN") {
      operation.state = "UNCERTAIN";
      publishView();
    }
  }

  async function act(sender, runGroupId, action, customerAccessToken) {
    const attached = attachment;
    if (!isProductId(runGroupId) || !isProductRunAction(action)) return failure("action", "INVALID_REQUEST");
    const run = ownedRun(sender, runGroupId, customerAccessToken);
    if (!run) return failure("action", "RESOURCE_NOT_FOUND");
    if (!run.snapshot) return failure("action", "INVALID_EXECUTION_STATE");
    const prior = run.action;
    const superseded = () => failure("action", "ACTION_SUPERSEDED");
    const viewResult = (status) => ({ ok: true, status, snapshot: projectProductRun(run.snapshot) });
    const cancelled = () => failure("action", "INTENT_CHANGED");
    function blockedAction() {
      if (!isActiveProductRun(run.snapshot)) {
        return run.snapshot.runGroup.status === actionTargets[action] ? viewResult(200) : failure("action", "INVALID_EXECUTION_STATE");
      }
      if (action === "RESUME" && run.snapshot.authorization.state === "EXPIRED") return failure("action", "AUTHORIZATION_EXPIRED");
    }
    if (prior && (action !== "CANCEL" || prior.action === "CANCEL")) {
      if (prior.action !== action || prior.state !== "UNCERTAIN" || prior.retrying) {
        return failure("action", "ACTION_IN_PROGRESS");
      }
      prior.retrying = true;
      if (run.reading) await run.reading;
      const refreshed = await reconcile(run, prior.checkActive);
      prior.retrying = false;
      if (attachment !== attached) return cancelled();
      if (currentRun !== run || run.actionId !== prior.id) return superseded();
      if (!refreshed.ok) return failure("action", "ACTION_UNCERTAIN");
      if (actionSettled(run, action)) return blockedAction() ?? viewResult(200);
    }
    const blocked = blockedAction();
    if (blocked) return blocked;

    if (run.action) clearAction(run, run.action);
    run.actionId = (run.actionId ?? 0) + 1;
    const operation = { id: run.actionId, action, state: "PENDING", awaitingResponse: true, controller: new AbortController() };
    run.action = operation;
    publishView();

    let submit;
    try {
      submit = await runtime.openProductRunAction(runGroupId, run.generation, operation.controller.signal);
    } catch (error) {
      if (run.action !== operation) return superseded();
      clearAction(run, operation);
      publishView();
      if (attachment !== attached) return cancelled();
      if (error instanceof RuntimeReadinessError) return failure("action", error.code, error.status);
      return failure("action", "RUNTIME_UNAVAILABLE");
    }
    if (run.action !== operation) return superseded();
    const preflight = attachment !== attached ? cancelled() : blockedAction();
    if (preflight) {
      clearAction(run, operation);
      publishView();
      return preflight;
    }

    const result = await submit(action).catch(() => ({ response: null, data: null }));
    if (run.action !== operation || currentRun !== run) return superseded();
    operation.awaitingResponse = false;
    const status = result.response?.status;
    const hasSnapshot = status === 200 || status === 202 || status === 409;
    const applied = hasSnapshot && applySnapshot(run, status === 409 ? result.data?.snapshot : result.data, result.generation, "action");
    const uncertain = !status || status >= 500 || status === 404 || (hasSnapshot && !applied.ok);
    if (uncertain) {
      operation.state = "UNCERTAIN";
      operation.checkActive = status === 404;
    } else if (status !== 202 || actionSettled(run, action)) {
      clearAction(run, operation);
    }
    publishView();
    if (run.action === operation) void pollAction(run, operation, uncertain, operation.checkActive);
    if (attachment !== attached) return cancelled();
    if (uncertain && status !== 404 && status !== 409) return failure("action", "ACTION_UNCERTAIN", status);
    if (status === 200 || status === 202) return viewResult(status);
    return runtimeFailure("action", result);
  }

  async function readReports(sender, query) {
    const attached = attachment;
    if (!account || !attached || attached.sender !== sender || attached.account !== account || retiringRuntime) {
      return failure("reports", "INTENT_CHANGED");
    }
    const { requestId, runGroupId, limit, afterOrdinal } = query ?? {};
    if (!isProductId(requestId) || !isProductId(runGroupId) || !validReportQuery(query) ||
        Object.keys(query).some(key => !["requestId", "runGroupId", "limit", "afterOrdinal"].includes(key)) ||
        attached.reports.has(requestId)) return failure("reports", "INVALID_REQUEST");

    const controller = new AbortController();
    attached.reports.set(requestId, controller);
    const signal = AbortSignal.any([controller.signal, account.controller.signal]);
    try {
      // A saved run may predate this Launcher session. Only live reads share the observer's generation.
      const expectedGeneration = currentRun?.executionId === runGroupId && blocksStart(currentRun)
        ? currentRun.generation : undefined;
      const result = await runtime.readProductReports(runGroupId, { limit, afterOrdinal, signal, expectedGeneration });
      if (signal.aborted || attachment !== attached || attached.account !== account) return failure("reports", "INTENT_CHANGED");
      if (result.response?.status !== 200) return runtimeFailure("reports", result);
      const page = parseProductReports(result.data, runGroupId, { limit, afterOrdinal });
      return page ? { ok: true, page } : failure("reports", "INVALID_RUNTIME_RESPONSE");
    } catch (error) {
      if (signal.aborted) return failure("reports", "INTENT_CHANGED");
      return error instanceof RuntimeReadinessError ? failure("reports", error.code, error.status)
        : failure("reports", "RUNTIME_UNAVAILABLE");
    } finally {
      attached.reports.delete(requestId);
    }
  }

  function cancelReports(sender, request) {
    if (attachment?.sender === sender && isProductId(request?.requestId)) {
      attachment.reports.get(request.requestId)?.abort();
    }
  }

  function confirm(sender, id, customerAccessToken) {
    if (pending?.sender !== sender || pending.id !== id) return;
    pending.confirm?.(pending.attachment === attachment && ownsAttachment(sender, customerAccessToken));
  }

  function cancel(sender, id) {
    if (pending?.sender === sender && pending.id === id && !pending.submitted) pending.controller.abort();
  }

  function shutdown() {
    resetCustomerBinding();
    bootstrapCandidate = undefined;
    releaseAccount();
  }

  return { start, read, act, renew, renewCurrentRun, attachView, detachView, syncCustomer, clearCustomerSession, confirm, cancel,
    readReports, cancelReports, withPackageChange, wake, shutdown };
}
