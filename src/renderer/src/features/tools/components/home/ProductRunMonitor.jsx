import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiRefreshCw, FiSearch, FiSmartphone, FiX } from "react-icons/fi";
import { useAuthStore } from "@features/auth/store/authStore.js";
import { isActiveProductRun } from "../../../../../../shared/product-run-contract.mjs";
import { canControlProductRun, pendingProductRunAction } from "../../product-run-controls.mjs";
import { useProductRunStore } from "../../product-run-store.js";
import ProductRunMessages from "./ProductRunMessages.jsx";
import ProductResults, { RunId } from "./ProductResults.jsx";
import styles from "../../styles/HomePage.module.css";

const statusLabels = {
  QUEUED: "Queued", RUNNING: "Running", PAUSED: "Paused", SUCCEEDED: "Succeeded",
  FAILED: "Failed", TIMED_OUT: "Timed out", CANCELLED: "Cancelled", INTERRUPTED: "Interrupted",
};

const authorizationLabels = {
  ACTIVE: "Authorized", RENEWAL_REQUIRED: "Renewal required", EXPIRING: "Expiring", EXPIRED: "Expired", ENDED: "Ended",
};

const connectionLabels = {
  CONNECTING: "Connecting…", CONNECTED: "Connected", RECONNECTING: "Reconnecting…", UNAVAILABLE: "Unavailable",
};

const renewalLabels = {
  RENEWING: "Renewing execution authorization…",
  RETRYING: "Could not renew authorization. Retrying…",
  FAILED: "Could not renew authorization. The current expiration time still applies.",
  CHECKING_EXPIRY: "Checking whether execution authorization has expired…",
};
const expiryFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "medium" });

const actions = [
  { code: "PAUSE", label: "Pause", pending: "Pausing workflow…" },
  { code: "RESUME", label: "Resume", pending: "Resuming workflow…" },
  { code: "CANCEL", label: "Cancel run", pending: "Cancelling workflow…" },
];

const actionErrors = {
  ACTION_IN_PROGRESS: "A run command is still being processed.",
  AUTHORIZATION_EXPIRED: "Execution authorization expired before the command could take effect.",
  INVALID_EXECUTION_STATE: "The command could not be completed in the current run state.",
  RESOURCE_NOT_FOUND: "Runtime could not find this run. Refresh the status to check again.",
  RUNTIME_SESSION_CHANGED: "The Runtime session changed. Refresh the run status.",
  RUNTIME_UNAVAILABLE: "Could not reach Runtime. Refresh the status to check again.",
};

const deviceErrors = {
  DEVICE_NOT_FOUND: "Device not found",
  DEVICE_OFFLINE: "Device went offline",
  DEVICE_UNAUTHORIZED: "Device is no longer authorized",
  DEVICE_NOT_READY: "Device was not ready",
  DEVICE_DISCONNECTED: "Device disconnected",
  EXECUTION_INTERRUPTED: "Execution interrupted",
  COMMAND_FAILED: "Device command failed",
};

const deviceMetrics = [
  { status: "RUNNING", label: "Running" },
  { status: "SUCCEEDED", label: "Succeeded" },
  { status: "FAILED", label: "Failed" },
];

export default function ProductRunMonitor({ run }) {
  const navigate = useNavigate();
  const { reading, readError, actionRequest, actionError, refresh, act, dismissedMonitorId, dismissMonitor } = useProductRunStore();
  const monitor = useRef(null);
  const reopen = useRef(null);
  const cancelDialog = useRef(null);
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState(false);
  const [selectedDeviceId, setSelectedDeviceId] = useState(null);
  const [search, setSearch] = useState("");
  const { runGroupId, snapshot } = run;
  const active = isActiveProductRun(snapshot);
  const pendingAction = pendingProductRunAction(run, actionRequest);
  const pending = active ? actions.find(({ code }) => code === pendingAction?.action) : undefined;
  const canCancel = canControlProductRun(snapshot, "CANCEL", pendingAction);
  const authorization = snapshot?.authorization.state;
  const error = actionError?.runGroupId === runGroupId ? actionError : null;
  const tracking = active || !snapshot;
  const disconnected = tracking && run.connection === "UNAVAILABLE";
  const status = snapshot ? statusLabels[snapshot.runGroup.status] : "Awaiting confirmation";
  const devices = snapshot?.deviceExecutions ?? [];
  const selectedDevice = devices.find(({ id }) => id === selectedDeviceId) ?? devices[0];
  const query = search.trim().toLowerCase();
  const visibleDevices = devices.filter(({ adbSerial }) => adbSerial.toLowerCase().includes(query));

  useEffect(() => {
    if (dismissedMonitorId !== runGroupId) {
      monitor.current?.showModal();
      setOpen(true);
    }
  }, [dismissedMonitorId, runGroupId]);

  useEffect(() => {
    if (!canCancel) cancelDialog.current?.close();
  }, [canCancel]);

  function showMonitor(showResults) {
    setResults(showResults);
    monitor.current?.showModal();
    setOpen(true);
  }

  function submit(action) {
    if (action === "CANCEL") cancelDialog.current?.showModal();
    else void act(runGroupId, action);
  }

  function confirmCancel() {
    cancelDialog.current?.close();
    void act(runGroupId, "CANCEL");
  }

  function signInAgain() {
    useAuthStore.getState().logout();
    navigate("/login");
  }

  return (
    <>
      <section className={styles.batchSummary} aria-label="Product run">
        <div><strong>Product run</strong><span>{status}{snapshot && ` · ${devices.length} ${devices.length === 1 ? "device" : "devices"}`}</span></div>
        <div className={styles.batchHeaderActions}>
          {!tracking && <button type="button" className={styles.openBtn} onClick={() => showMonitor(true)}>
            View results
          </button>}
          <button ref={reopen} type="button" className={styles.openBtn} onClick={() => showMonitor(false)}>
            Open batch monitor
          </button>
        </div>
      </section>
      <dialog ref={monitor} className={styles.batchDialog} aria-labelledby="batch-monitor-title" onClose={() => {
        setOpen(false);
        dismissMonitor(runGroupId);
        reopen.current?.focus();
      }}>
        <div className={styles.batchMonitor}>
          <header className={styles.batchHeader}>
            <div><h2 id="batch-monitor-title">Batch monitor</h2><RunId id={runGroupId} /></div>
            <div className={styles.batchHeaderActions}>
              <button type="button" className={styles.openBtn} onClick={refresh} disabled={reading}>
                <FiRefreshCw size={14} aria-hidden="true" /> {reading ? "Checking…" : disconnected ? "Retry connection" : "Refresh run status"}
              </button>
              <button type="button" className={`${styles.openBtn} ${styles.closeMonitor}`} aria-label="Close batch monitor" onClick={() => monitor.current?.close()}>
                <FiX size={17} aria-hidden="true" />
              </button>
            </div>
          </header>
          <div className={styles.batchStatusBar}>
            <dl className={styles.runIndicators}>
              <div><dt>Run status</dt><dd role="status" data-state={snapshot?.runGroup.status}>{status}</dd></div>
              {snapshot && <div><dt>Authorization</dt><dd role="status">{authorizationLabels[authorization]}</dd></div>}
              {active && <div><dt>Lease expires</dt><dd><time dateTime={snapshot.authorization.expiresAt}>
                {expiryFormat.format(new Date(snapshot.authorization.expiresAt))}
              </time></dd></div>}
              {run.connection && <div><dt>Runtime connection</dt><dd role="status">{connectionLabels[run.connection]}</dd></div>}
            </dl>
            {active && run.signInRequired && (
              <div className={styles.runControls}>
                <p className={styles.runNotice} role="status">Sign in again to renew authorization for this batch.</p>
                <button type="button" className={styles.openBtn} onClick={signInAgain}>Sign in again</button>
              </div>
            )}
            {active && !run.signInRequired && run.renewalStatus && (
              <p className={styles.runNotice} role="status">{renewalLabels[run.renewalStatus]}</p>
            )}
            {tracking && (run.connection === "RECONNECTING" || disconnected) &&
              <p className={styles.runNotice}>Run status may be out of date.</p>}
            {pending && (
              <p className={styles.runNotice} role="status">
                {pendingAction.state === "UNCERTAIN" ? `${pending.label} is awaiting confirmation from Runtime.` : pending.pending}
              </p>
            )}
            {active && (
              <div className={styles.runControls} role="group" aria-label="Control all devices in this run">
                {actions.map(({ code, label }) => {
                  const allowed = canControlProductRun(snapshot, code, pendingAction);
                  const retry = allowed && pendingAction?.action === code && pendingAction.state === "UNCERTAIN";
                  return (
                    <button key={code} type="button" className={code === "CANCEL" ? `${styles.openBtn} ${styles.cancelRunBtn}` : styles.openBtn}
                      disabled={!allowed} onClick={() => submit(code)}>
                      {retry ? `Retry ${label.toLowerCase()}` : label}
                    </button>
                  );
                })}
              </div>
            )}
            {readError && <p className={styles.runNotice} role="alert">Could not confirm the run status. Try refreshing.</p>}
            {error && <p className={styles.runNotice} role="alert">{actionErrors[error.code] ?? "Runtime could not complete the command."}</p>}
          </div>
          <div className={styles.reportTabs} role="group" aria-label="Batch view">
            <button type="button" className={styles.tab + (!results ? " " + styles.tabActive : "")}
              aria-pressed={!results} onClick={() => setResults(false)}>Devices</button>
            <button type="button" className={styles.tab + (results ? " " + styles.tabActive : "")}
              aria-pressed={results} onClick={() => setResults(true)}>Results</button>
          </div>
          {results ? (open && <ProductResults runGroupId={runGroupId} snapshot={snapshot} />) : snapshot ? (
            <div className={styles.batchWorkspace}>
              <aside className={styles.batchDevicePanel} aria-label="Devices in this batch">
                <dl className={styles.batchMetrics}>
                  {deviceMetrics.map(({ status, label }) => (
                    <div key={status}><dt>{label}</dt><dd data-state={status}>{devices.filter(device => device.status === status).length}</dd></div>
                  ))}
                </dl>
                <div className={styles.batchDeviceHeading}><h3>Devices</h3><span>{devices.length}</span></div>
                <label className={styles.deviceSearch}>
                  <FiSearch size={15} aria-hidden="true" />
                  <input type="search" aria-label="Search devices by serial" placeholder="Search device serial" value={search}
                    onChange={event => setSearch(event.target.value)} />
                </label>
                {visibleDevices.length ? (
                  <ul className={styles.batchDevices} aria-label="Device status">
                    {visibleDevices.map(({ id, adbSerial, status }) => (
                      <li key={id}>
                        <button type="button" aria-pressed={selectedDevice?.id === id} onClick={() => setSelectedDeviceId(id)}>
                          <FiSmartphone aria-hidden="true" />
                          <span>{adbSerial}</span>
                          <small className={styles.batchDeviceStatus} data-state={status}>{statusLabels[status]}</small>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : <p className={styles.runNotice}>{query ? "No matching devices." : "No devices in this batch."}</p>}
              </aside>
              {selectedDevice && (
                <section key={selectedDevice.id} className={styles.batchDetail} aria-labelledby="batch-device-title">
                  <header className={styles.batchDetailHeader}>
                    <h3 id="batch-device-title">{selectedDevice.adbSerial}</h3>
                    <span className={styles.batchDeviceStatus} data-state={selectedDevice.status}>{statusLabels[selectedDevice.status]}</span>
                  </header>
                  {selectedDevice.terminalError && <p className={styles.batchDeviceIssue}>
                    {deviceErrors[selectedDevice.terminalError.code] ?? "Device execution failed"}
                  </p>}
                  <ProductRunMessages deviceExecutionId={selectedDevice.id} messages={run.messages}
                    historyGap={run.historyGap} messagesTruncated={run.messagesTruncated} />
                </section>
              )}
            </div>
          ) : <p className={styles.batchEmpty}>Waiting for Runtime to confirm the batch and its devices.</p>}
        </div>
        <dialog ref={cancelDialog} className={styles.cancelRunDialog} aria-labelledby="cancel-run-title" aria-describedby="cancel-run-description">
          <h2 id="cancel-run-title">Cancel product run?</h2>
          <p id="cancel-run-description">This stops the workflow on all devices in this run.</p>
          <div className={styles.runControls}>
            <button type="button" className={styles.openBtn} onClick={() => cancelDialog.current?.close()}>Keep running</button>
            <button type="button" className={`${styles.openBtn} ${styles.cancelRunBtn}`} disabled={!canCancel} onClick={confirmCancel}>
              Cancel all devices
            </button>
          </div>
        </dialog>
      </dialog>
    </>
  );
}
