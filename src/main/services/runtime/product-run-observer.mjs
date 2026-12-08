import { setTimeout as wait } from "node:timers/promises";
import { applyProductRunEvent } from "./product-run-reducer.mjs";

export async function observeProductRun({ run, runtime, reconcile, publish, updateRenewal, isCurrent, signal,
  retryDelays = [250, 750, 1500, 3000], refreshDelay = 100 }) {
  const generation = run.generation;
  const observing = () => !signal.aborted && isCurrent() && run.generation === generation;
  let refreshTimer;
  let publishTimer;
  let attempts = 0;

  function flush() {
    clearTimeout(publishTimer);
    publishTimer = undefined;
    if (!signal.aborted && isCurrent()) publish();
  }

  function connection(state) {
    if (run.connection === state || signal.aborted || !isCurrent()) return;
    run.connection = state;
    flush();
  }

  function notify({ changed, refresh }) {
    if (changed) publishTimer ??= setTimeout(flush, 25);
    if (refresh) refreshTimer ??= setTimeout(() => {
      refreshTimer = undefined;
      if (observing()) void reconcile(run, false, signal);
    }, refreshDelay);
  }

  async function readFresh() {
    if (run.reading) await run.reading;
    return observing() ? reconcile(run, true, signal) : null;
  }

  try {
    connection("CONNECTING");
    const initial = !run.snapshot ? await readFresh() : null;
    if (initial?.ok && initial.cursor && observing()) {
      run.processedCursor = initial.cursor;
      run.historyGap = true;
    }
    while (observing()) {
      let stream;
      let failure;
      try {
        const reconnecting = run.connection === "RECONNECTING";
        stream = await runtime.openProductEventStream({ after: run.processedCursor, expectedGeneration: generation, signal });
        if (!observing()) return;
        connection("CONNECTED");
        // When admission was uncertain and the first read found nothing, subscribe live before rereading.
        if (!run.snapshot || reconnecting) await readFresh();
        for await (const event of stream.events) {
          if (!observing()) return;
          if (!run.snapshot && event.runGroupId === run.executionId) await readFresh();
          if (!observing()) return;
          const result = applyProductRunEvent(run, event);
          if (result.advanced) attempts = 0;
          if (result.changed && event.type !== "PUBLISHER_MESSAGE") updateRenewal();
          notify(result);
        }
      } catch (error) {
        failure = error?.code;
      } finally {
        stream?.close();
      }
      if (!observing()) break;
      // A live-only subscription has no replay point until its first applied frame.
      if (stream && run.processedCursor === undefined) run.historyGap = true;
      connection("RECONNECTING");
      if (failure === "RUNTIME_SESSION_CHANGED") {
        await readFresh();
        break;
      }
      if (failure === "EVENT_CURSOR_EXPIRED") {
        const fresh = await readFresh();
        if (fresh?.ok && fresh.cursor && observing() &&
            (run.processedCursor === undefined || BigInt(fresh.cursor) > BigInt(run.processedCursor))) {
          run.processedCursor = fresh.cursor;
          run.historyGap = true;
          flush();
        }
      } else if (failure === "INVALID_PRODUCT_EVENT" || failure === "EVENT_STREAM_LIMIT") {
        await readFresh();
      }
      if (!observing() || attempts >= retryDelays.length) break;
      await wait(retryDelays[attempts++], undefined, { signal }).catch(() => {});
    }
    connection("UNAVAILABLE");
  } finally {
    clearTimeout(refreshTimer);
    clearTimeout(publishTimer);
  }
}
