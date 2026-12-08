import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { hasFields } from "../../../shared/package-contract.mjs";
import { getProductAuthorizationError, requestProductRenewal } from "./product-run-backend.mjs";
import { authorizationMatchesLease, isAdvancingProductLease, leaseRemaining, readLeaseMetadata } from "./product-run-lease.mjs";
import { parseProductAuthorization } from "./product-run-view.mjs";
import { RuntimeReadinessError } from "./runtime-session.mjs";

const attempts = 2;
const transient = (result) => !result.response || result.response.status >= 500;
const failure = (code, status) => ({ ok: false, error: { phase: "renew", code, ...(status ? { status } : {}) } });
const closedAuthorization = (view) => ["EXPIRING", "EXPIRED", "ENDED"].includes(view?.state);

export function cancelProductRunRenewal(run) {
  run.renewal?.controller.abort();
  run.renewal = undefined;
}

export function clearProductRunRenewal(run) {
  cancelProductRunRenewal(run);
  run.acceptedLease = undefined;
  run.initialLease = undefined;
}

export function confirmPendingProductLease(run, view) {
  const { grant, flight } = run.renewal ?? {};
  if (!grant || flight || closedAuthorization(view) || !authorizationMatchesLease(view, grant.claims)) return false;
  run.acceptedLease = grant;
  run.renewal = undefined;
  return true;
}

export function renewProductRun({ run, runtime, backendBaseUrl, token, refreshToken, isCurrent, now }) {
  const base = run.acceptedLease;
  if (!base) return failure("AUTHORIZATION_SESSION_UNAVAILABLE");
  if (run.renewal?.flight) return run.renewal.flight;
  if (run.renewal?.blocked) return run.renewal.blocked;

  const observed = run.snapshot?.authorization;
  if (!run.renewal && observed && observed.sequence > base.claims.sequence) return failure("IDEMPOTENCY_CONFLICT");
  const intent = run.renewal ??= {
    controller: new AbortController(),
    request: {
      requestId: randomUUID(), executionId: base.claims.executionId, runtimeSessionId: base.claims.runtimeSessionId,
      currentLeaseId: base.claims.leaseId, sequence: base.claims.sequence,
    },
  };
  const { signal } = intent.controller;
  const generation = run.generation;
  const current = () => isCurrent() && run.renewal === intent && !signal.aborted;
  const expired = () => leaseRemaining(base, "expiresAt", now()) <= 0;
  const delay = () => wait(100, undefined, { signal }).catch(() => {});
  const block = (error) => (intent.blocked = error);

  async function issue() {
    let refreshed = false;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (!current()) return failure("INTENT_CHANGED");
      if (expired()) return block(failure("AUTHORIZATION_EXPIRED"));
      const sampledAt = now();
      const result = await requestProductRenewal(backendBaseUrl, token, base.claims.leaseFamilyId, intent.request, signal);
      if (!current()) return failure("INTENT_CHANGED");
      const status = result.response?.status;
      if (status === 401 && refreshToken && !refreshed) {
        refreshed = true;
        const replacement = await refreshToken(token);
        if (!current()) return failure("INTENT_CHANGED");
        const ready = await runtime.readRuntimeInfo(signal);
        if (ready.generation !== generation) return block(failure("RUNTIME_SESSION_CHANGED"));
        if (!replacement.ok) return { ok: false, error: { ...replacement.error, phase: "renew" } };
        token = replacement.credentials.accessToken;
        attempt--;
        continue;
      }
      if ([200, 201].includes(status)) {
        const receipt = result.data?.data;
        const authorization = receipt?.authorization;
        const grant = readLeaseMetadata(authorization, sampledAt);
        if (receipt?.requestId !== intent.request.requestId || receipt.executionId !== run.executionId ||
            !hasFields(authorization, ["lease", "serverTime"]) || !isAdvancingProductLease(grant, base.claims)) {
          return block(failure("INVALID_BACKEND_RESPONSE", status));
        }
        intent.grant = grant;
        intent.submission = { requestId: randomUUID(), runtimeSessionId: base.claims.runtimeSessionId, authorization };
        return null;
      }

      if (transient(result) && attempt + 1 < attempts) {
        await delay();
        continue;
      }
      const error = { ok: false, error: { ...getProductAuthorizationError(result), phase: "renew" } };
      if (status === 409) return block(failure(result.data?.message === "Error.ExecutionAuthorizationExpired"
        ? "AUTHORIZATION_EXPIRED" : "IDEMPOTENCY_CONFLICT", status));
      return transient(result) || status === 401 ? error : block(error);
    }
  }

  function acceptView(view) {
    if (!view) return null;
    if (closedAuthorization(view)) return block(failure(view.state === "ENDED" ? "INVALID_EXECUTION_STATE" : "AUTHORIZATION_EXPIRED"));
    if (view.sequence > intent.grant.claims.sequence) return block(failure("IDEMPOTENCY_CONFLICT"));
    if (!authorizationMatchesLease(view, intent.grant.claims)) return null;
    run.acceptedLease = intent.grant;
    run.renewal = undefined;
    return { ok: true, authorization: view };
  }

  async function readAcceptance() {
    const observed = acceptView(run.snapshot?.authorization);
    if (observed) return observed;
    try {
      const read = await runtime.readProductAuthorization(run.executionId, { expectedGeneration: generation, signal });
      if (!current()) return failure("INTENT_CHANGED");
      if (read.response?.status === 200) {
        const accepted = acceptView(parseProductAuthorization(read.data, run.executionId));
        if (accepted) return accepted;
      }
    } catch (error) {
      if (!current()) return failure("INTENT_CHANGED");
      if (error instanceof RuntimeReadinessError && error.code === "RUNTIME_SESSION_CHANGED") {
        return block(failure(error.code, error.status));
      }
    }
    return acceptView(run.snapshot?.authorization);
  }

  async function submit() {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (!current()) return failure("INTENT_CHANGED");
      const observed = acceptView(run.snapshot?.authorization);
      if (observed) return observed;
      if (expired()) {
        const reconciled = intent.submitted ? await readAcceptance() : null;
        return reconciled ?? block(failure("AUTHORIZATION_EXPIRED"));
      }
      let result;
      try {
        intent.submitted = true;
        result = await runtime.renewProductRunAuthorization(run.executionId, generation, intent.submission, signal,
          () => current() && !expired());
      } catch (error) {
        if (!current()) return failure("INTENT_CHANGED");
        if (error instanceof RuntimeReadinessError && error.code === "RUNTIME_SESSION_CHANGED") {
          return block(failure(error.code, error.status));
        }
        if (error instanceof RuntimeReadinessError && error.code === "AUTHORIZATION_EXPIRED") {
          return (await readAcceptance()) ?? block(failure(error.code));
        }
        result = { response: null };
      }
      if (!current()) return failure("INTENT_CHANGED");
      const status = result.response?.status;
      const code = result.data?.error?.code;
      if (status === 200) {
        const accepted = acceptView(parseProductAuthorization(result.data, run.executionId));
        if (accepted) return accepted;
      } else if (!(transient(result) || (status === 409 && code === "RUNTIME_BUSY"))) {
        if (status === 401) return failure("RUNTIME_SESSION_CHANGED", status);
        const surfaced = ["AUTHORIZATION_EXPIRED", "AUTHORIZATION_INVALID", "IDEMPOTENCY_CONFLICT", "INVALID_EXECUTION_STATE",
          "RESOURCE_NOT_FOUND", "INVALID_REQUEST", "PAYLOAD_TOO_LARGE"].includes(code) ? code : "RUNTIME_REQUEST_FAILED";
        return block(failure(surfaced, status));
      }

      const reconciled = await readAcceptance();
      if (reconciled) return reconciled;
      if (attempt + 1 < attempts) await delay();
      else return failure("RENEWAL_UNCERTAIN", status);
    }
  }

  intent.flight = (async () => {
    try {
      if (!intent.submission) {
        if (!current()) return failure("INTENT_CHANGED");
        const ready = await runtime.readRuntimeInfo(signal);
        if (ready.generation !== generation) return block(failure("RUNTIME_SESSION_CHANGED"));
        const error = await issue();
        if (error) return error;
      }
      return await submit();
    } catch (error) {
      if (!current()) return failure("INTENT_CHANGED");
      return error instanceof RuntimeReadinessError ? failure(error.code, error.status) : failure("RENEWAL_UNAVAILABLE");
    } finally {
      intent.flight = undefined;
    }
  })();
  return intent.flight;
}
