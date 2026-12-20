import { useEffect, useRef, useState } from "react";
import { FiCopy, FiRefreshCw, FiX } from "react-icons/fi";
import { isProductId } from "../../../../../../shared/package-contract.mjs";
import { createReportReader } from "../../product-reports.mjs";
import { useProductRunStore } from "../../product-run-store.js";
import styles from "../../styles/HomePage.module.css";

const errors = {
  RESOURCE_NOT_FOUND: "Saved Product run not found.",
  INVALID_REQUEST: "Check the run ID and page.",
  INVALID_RUNTIME_RESPONSE: "Runtime returned an invalid report.",
  RUNTIME_SESSION_CHANGED: "The Runtime session changed. Retry to reconnect.",
  INTENT_CHANGED: "The account session changed. Reopen Results.",
};

function ReportTable({ page }) {
  if (!page.columns.length) return <p>This product does not define a report.</p>;
  return (
    <div className={styles.reportScroll} tabIndex={0} role="region" aria-label="Device results">
      <table className={styles.reportTable}>
        <thead><tr>
          <th scope="col">Device</th><th scope="col">Status</th><th scope="col">Last saved</th>
          {page.columns.map(({ name }) => <th key={name} scope="col">{name}</th>)}
        </tr></thead>
        <tbody>{page.devices.map(({ deviceExecutionId, adbSerial, status, report }) => (
          <tr key={deviceExecutionId}>
            <th scope="row">{adbSerial}</th>
            <td data-state={status}>{status}</td>
            <td>{report ? <time dateTime={report.updatedAt}>{new Date(report.updatedAt).toLocaleString()}</time>
              : "No report saved"}</td>
            {page.columns.map(({ name }) => {
              const value = report && Object.hasOwn(report.values, name) ? report.values[name] : undefined;
              return <td key={name}>{value === undefined ? "—" : value === "" ? <em>Empty text</em> : String(value)}</td>;
            })}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function ReportPage({ runGroupId, status, cursors, navigate, summary }) {
  const [{ page, loading, error }, publish] = useState({ page: null, loading: true, error: null });
  const reader = useRef(null);
  const lastPage = useRef(null);
  const afterOrdinal = cursors.at(-1);
  const latestStatus = useRef(status);
  useEffect(() => {
    const disposeReader = () => {
      reader.current?.dispose();
      reader.current = null;
    };
    // Reopening a hidden window always reads the selected page again.
    const visibility = () => {
      if (document.hidden) {
        disposeReader();
      } else {
        reader.current ??= createReportReader({ bridge: window.a2matexRuntime, runGroupId, afterOrdinal,
          status: latestStatus.current, previousPage: lastPage.current, publish(state) {
            lastPage.current = state.page;
            publish(state);
          } });
        void reader.current.read();
      }
    };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      disposeReader();
    };
  }, [runGroupId, afterOrdinal]);
  useEffect(() => {
    latestStatus.current = status;
    if (status && !["QUEUED", "RUNNING", "PAUSED"].includes(status)) reader.current?.finish();
  }, [status]);

  return (
    <section className={styles.results} aria-label="Execution results">
      <div className={styles.resultBar}>
        <span>{summary ? `${summary.total} devices · ${summary.succeeded} succeeded · ${summary.failed} failed`
          : `${page ? page.status + " · " : ""}Summary unavailable`}</span>
        <button className={styles.openBtn} type="button" disabled={loading} onClick={() => reader.current?.read()}>
          <FiRefreshCw aria-hidden="true" /> {loading ? "Loading…" : error ? "Retry" : "Refresh results"}
        </button>
      </div>
      {error && <p role="alert">{errors[error] ?? "Could not load results."} {page && "Showing previously loaded values."}</p>}
      {page && <ReportTable page={page} />}
      {(cursors.length > 0 || page?.nextAfterOrdinal != null) && (
        <nav className={styles.reportNav} aria-label="Results pages">
          <button type="button" className={styles.openBtn} disabled={!cursors.length}
            onClick={() => navigate(cursors.slice(0, -1))}>Previous</button>
          <span>Page {cursors.length + 1}</span>
          <button type="button" className={styles.openBtn} disabled={page?.nextAfterOrdinal == null}
            onClick={() => navigate([...cursors, page.nextAfterOrdinal])}>Next</button>
        </nav>
      )}
    </section>
  );
}

export function RunId({ id }) {
  const [feedback, setFeedback] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(id);
      setFeedback("Copied");
    } catch {
      setFeedback("Select the ID to copy");
    }
  }
  return <div className={styles.runId}><code>{id}</code>
    <button type="button" aria-label="Copy run ID" onClick={copy}><FiCopy aria-hidden="true" /> {feedback}</button>
  </div>;
}

export default function ProductResults({ runGroupId, snapshot }) {
  const attachment = useProductRunStore(state => state.reportAttachment);
  const [cursors, navigate] = useState([]);
  if (!attachment) return <p className={styles.results} role="status">Waiting for the account session…</p>;
  return <ReportPage key={attachment + ":" + cursors.length} runGroupId={runGroupId} status={snapshot?.runGroup.status}
    summary={snapshot?.runGroup.summary} cursors={cursors} navigate={navigate} />;
}

export function SavedRunDialog() {
  const dialog = useRef(null);
  const [id, setId] = useState("");
  const [invalid, setInvalid] = useState(false);
  const attachment = useProductRunStore(state => state.reportAttachment);
  function open(event) {
    event.preventDefault();
    const value = event.currentTarget.elements.runId.value.trim();
    setInvalid(!isProductId(value));
    setId(isProductId(value) ? value : "");
  }
  return <>
    <button type="button" className={styles.openBtn} disabled={!attachment}
      onClick={() => dialog.current.showModal()}>Open saved run</button>
    <dialog className={styles.batchDialog} ref={dialog} aria-label="Saved Product run"
      onClose={() => { setId(""); setInvalid(false); }}>
      <div className={styles.batchMonitor}>
        <header className={styles.batchHeader}>
          <h2>Saved Product run</h2>
          <button type="button" className={styles.openBtn} aria-label="Close saved run"
            onClick={() => dialog.current.close()}><FiX /></button>
        </header>
        <form onSubmit={open} className={styles.savedRunForm}>
          <label htmlFor="saved-run-id">Run ID</label>
          <input id="saved-run-id" name="runId" autoComplete="off" required placeholder="Enter the full batch UUID" />
          <button type="submit" className={styles.openBtn}>View results</button>
          {invalid && <span role="alert">Enter a valid run ID.</span>}
        </form>
        {id && <><RunId key={id} id={id} /><ProductResults key={"results-" + id} runGroupId={id} /></>}
      </div>
    </dialog>
  </>;
}
