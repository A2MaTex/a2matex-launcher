const live = status => ["QUEUED", "RUNNING", "PAUSED"].includes(status);

// Each reader owns just one visible page. Disposal also fences late IPC responses.
export function createReportReader({ bridge, runGroupId, afterOrdinal, status, publish, previousPage = null }) {
  let timer;
  let requestId;
  let disposed = false;
  let finalPending = false;
  let terminal = Boolean(status && !live(status));
  let page = previousPage;
  let error = null;

  async function read() {
    if (disposed || requestId) return;
    clearTimeout(timer);
    requestId = crypto.randomUUID();
    publish({ page, loading: true, error });
    let result;
    try {
      result = await bridge.readProductReports({
        requestId, runGroupId, limit: 20, ...(afterOrdinal === undefined ? {} : { afterOrdinal }),
      });
    } catch {
      result = { ok: false, error: { code: "RUNTIME_UNAVAILABLE" } };
    }
    if (disposed) return;
    requestId = undefined;
    if (finalPending) {
      finalPending = false;
      return read();
    }
    if (result.ok) {
      page = result.page;
      status = page.status;
      if (!live(status)) terminal = true;
    }
    error = result.ok ? null : result.error.code;
    publish({ page, loading: false, error });
    if (!terminal && live(status) && !["INVALID_REQUEST", "RESOURCE_NOT_FOUND", "INTENT_CHANGED",
      "RUNTIME_SESSION_CHANGED", "INVALID_RUNTIME_RESPONSE", "RUNTIME_UNAVAILABLE"].includes(error)) {
      timer = setTimeout(read, 2000);
    }
  }

  return {
    read,
    finish() {
      if (terminal || disposed) return;
      terminal = true;
      if (requestId) finalPending = true;
      else void read();
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      if (requestId) bridge.cancelProductReports({ requestId });
    },
  };
}
