import { uptime } from "node:os";
import { leaseRemaining } from "./product-run-lease.mjs";

const startedAt = performance.now();
const bootElapsed = uptime();

export const productRenewalClock = {
  // Use boot uptime as well so a suspended process can account for elapsed time without Date.now().
  now: () => Math.max(performance.now(), startedAt + (uptime() - bootElapsed) * 1000),
  setTimer: (callback, delay) => setTimeout(callback, delay),
  clearTimer: (timer) => clearTimeout(timer),
};

const maxTimerDelay = 60_000;
const expiryPollDelay = 2_000;
const retryable = (error) => error?.status >= 500 || ["BACKEND_AUTHORIZATION_UNREACHABLE",
  "CUSTOMER_REFRESH_UNAVAILABLE", "RENEWAL_UNCERTAIN", "RENEWAL_UNAVAILABLE", "RUNTIME_UNAVAILABLE", "INTENT_CHANGED"].includes(error?.code);

export function scheduleProductRenewal({ clock, getLease, needsRenewal, expiryPending, renew, reconcile, report }) {
  const controller = new AbortController();
  let entry;
  let timer;
  let timerAt;
  let reading;
  let wakePending = false;
  let readAt = 0;

  function update() {
    if (controller.signal.aborted) return;
    const lease = getLease();
    if (lease !== entry?.lease) {
      entry = lease ? { lease, retries: 0, retryAt: 0 } : undefined;
      readAt = 0;
    }
    const now = clock.now();
    let due;
    if (entry) {
      const deadline = expiryPending() ? now : now + leaseRemaining(lease, "expiresAt", now);
      if (reading) {
        if (deadline > now) due = deadline;
      } else if (wakePending || deadline <= now) {
        due = wakePending ? now : Math.max(now, readAt);
      } else if (!entry.flight && !entry.blocked) {
        const refresh = needsRenewal(lease) ? now : now + leaseRemaining(lease, "refreshAfter", now);
        due = Math.min(deadline, Math.max(now, refresh, entry.retryAt));
      } else {
        due = deadline;
      }
    }
    const next = due === undefined ? undefined : Math.min(due, now + maxTimerDelay);
    if (next === timerAt) return;
    clock.clearTimer(timer);
    timerAt = next;
    if (next !== undefined) {
      timer = clock.setTimer(() => {
        timerAt = undefined;
        tick();
      }, Math.max(0, next - now));
      timer?.unref?.();
    }
  }

  function tick() {
    const lease = getLease();
    if (controller.signal.aborted || !entry || lease !== entry.lease) return update();
    const now = clock.now();
    const expired = expiryPending() || leaseRemaining(lease, "expiresAt", now) <= 0;
    if (wakePending || expired) {
      if (!reading && (wakePending || now >= readAt)) {
        wakePending = false;
        reading = Promise.resolve().then(() => {
          if (controller.signal.aborted) return;
          if (expired) report("CHECKING_EXPIRY");
          return reconcile(controller.signal);
        }).catch(() => {}).finally(() => {
          reading = undefined;
          readAt = clock.now() + expiryPollDelay;
          update();
        });
      }
    } else if (!reading && !entry.flight && !entry.blocked && now >= entry.retryAt &&
        (needsRenewal(lease) || leaseRemaining(lease, "refreshAfter", now) <= 0)) {
      const attempt = entry;
      attempt.flight = Promise.resolve().then(() => {
        if (controller.signal.aborted || getLease() !== lease) return;
        report("RENEWING");
        return renew();
      }).catch(() => ({ ok: false, error: { code: "RENEWAL_UNAVAILABLE" } })).then(result => {
        if (controller.signal.aborted || !result) return;
        if (result.ok) {
          report(undefined);
        } else if (getLease() === lease && !expiryPending() && leaseRemaining(lease, "expiresAt", clock.now()) > 0) {
          if (retryable(result.error)) {
            attempt.retryAt = clock.now() + Math.min(1_000 * 2 ** attempt.retries++, 15_000);
            report("RETRYING");
          } else {
            attempt.blocked = result.error?.code ?? true;
            report(attempt.blocked === "CUSTOMER_SIGN_IN_REQUIRED" ? undefined : "FAILED");
            if (attempt.blocked !== "CUSTOMER_SIGN_IN_REQUIRED") wakePending = true;
          }
        }
      }).finally(() => {
        attempt.flight = undefined;
        update();
      });
    }
    update();
  }

  return {
    update,
    wake() {
      wakePending = true;
      update();
    },
    credentialsChanged() {
      if (entry?.blocked === "CUSTOMER_SIGN_IN_REQUIRED") entry.blocked = undefined;
      update();
    },
    stop() {
      controller.abort();
      clock.clearTimer(timer);
    },
  };
}
