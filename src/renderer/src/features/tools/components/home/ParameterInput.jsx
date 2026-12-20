import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FiMonitor, FiRefreshCw, FiSmartphone, FiX } from "react-icons/fi";
import { readInputFields, validateDeviceInputs, validateRunDevices } from "../../input-schema.mjs";
import { useDeviceInventory } from "../../device-inventory.mjs";
import styles from "../../styles/ParameterInput.module.css";

function ParameterField({ field, value, error, onChange }) {
  const { name, type, required, min } = field;
  const numeric = type === "number" || type === "integer";
  const inputProps = {
    className: styles.paramInput,
    "aria-required": required,
    "aria-invalid": Boolean(error),
  };

  return (
    <div className={styles.paramField} data-type={type}>
      <label className={styles.paramLabel}>
        <span>{name}{required && " *"}</span>
        {type === "boolean" ? (
          <select {...inputProps} value={value === undefined ? "" : String(value)}
            onChange={(event) => onChange(event.target.value === "" ? undefined : event.target.value === "true")}>
            <option value="">{required ? "Select" : "Unset"}</option>
            <option value="true">True</option>
            <option value="false">False</option>
          </select>
        ) : (
          <input {...inputProps} value={value ?? ""} inputMode={numeric ? "decimal" : undefined}
            placeholder={!required && value === undefined ? "Unset" : undefined}
            onChange={(event) => onChange(numeric && event.target.value === "" ? undefined : event.target.value)} />
        )}
      </label>
      {type === "string" && !required && (
        <button className={styles.unsetBtn} type="button"
          onClick={() => onChange(value === undefined && (min ?? 0) === 0 ? "" : undefined)}
          disabled={value === undefined && (min ?? 0) > 0}>
          {value === undefined ? "Set empty string" : "Unset value"}
        </button>
      )}
      {error && <span className={styles.fieldError} role="alert">{error}</span>}
    </div>
  );
}

const runErrors = {
  INVALID_REQUEST: "The run request is invalid. Check the selected devices and inputs.",
  VALIDATION_FAILED: "Runtime rejected the product package or workflow. Check the Runtime log for the validation step.",
  INVALID_RUNTIME_RESPONSE: "Launcher could not verify the Runtime response.",
  INVALID_BACKEND_RESPONSE: "Launcher could not verify the authorization returned by Backend.",
  RESOURCE_NOT_FOUND: "The requested resource was not found. Refresh the library and check the Runtime session.",
  IDEMPOTENCY_CONFLICT: "This request conflicts with an earlier run. Check the batch monitor before retrying.",
  AUTHORIZATION_EXPIRED: "Run authorization expired before the product could start.",
  INVALID_EXECUTION_STATE: "Runtime cannot start this run in its current state.",
  PERSISTENCE_FAILED: "Runtime could not save the run. Check local storage and the Runtime log.",
  RUNTIME_REQUEST_FAILED: "Runtime rejected the request. Check the Runtime log.",
  PACKAGE_NOT_READY: "The installed package is no longer ready. Close this dialog and refresh the library.",
  CUSTOMER_SIGN_IN_REQUIRED: "Sign in again before running this product.",
  AUTHORIZATION_DENIED: "Your account is not authorized to run this product.",
  BACKEND_AUTHORIZATION_FAILED: "Could not obtain authorization. Try again.",
  BACKEND_AUTHORIZATION_UNREACHABLE: "Could not reach Backend for run authorization. Check your connection and try again.",
  BACKEND_PACKAGE_UNAVAILABLE: "Backend could not authorize this installed release. Refresh your library and check for an updated release.",
  AUTHORIZATION_INVALID: "Runtime rejected authorization for this run.",
  AUTHORIZATION_SESSION_UNAVAILABLE: "The Runtime session expired or changed. Try Run again.",
  RUNTIME_BUSY: "Runtime is busy with another run or package operation.",
  RUNTIME_UNAVAILABLE: "Could not reach Runtime. Check that it is running and try again.",
  RUNTIME_SESSION_CHANGED: "The Runtime session changed. Try Run again to reconnect.",
  PRODUCT_PREPARATION_UNAVAILABLE: "Runtime could not prepare the product (HTTP 503). Check Product authorization, the Backend public verification key, and the Runtime log.",
  ADB_UNAVAILABLE: "Runtime could not check the selected Android devices. Refresh devices and try again.",
  DEVICE_NOT_READY: "A selected device is no longer ready. Refresh devices before running again.",
  DEVICE_NOT_FOUND: "A selected device is no longer connected. Refresh devices before running again.",
  DEVICE_OFFLINE: "A selected device is offline. Refresh devices before running again.",
  DEVICE_UNAUTHORIZED: "A selected device has not authorized ADB.",
  PAYLOAD_TOO_LARGE: "The device inputs are too large. Reduce the input size and try again.",
  INTENT_CHANGED: "The run configuration changed. Check your selection and try again.",
  RUN_CONFIRMATION_TIMEOUT: "Launcher timed out waiting for run confirmation. The tool did not start. Try again.",
  RUN_CONFIRMATION_UNAVAILABLE: "Launcher could not reach the run window. Reopen the tool and try again.",
  PRODUCT_RUN_DISABLED: "Product execution is disabled in this build.",
};

const permissionLabels = new Map([
  ["android.device.control", "control the selected Android devices"],
  ["android.screen.capture", "capture screenshots on the selected Android devices"],
  ["network.http.request", "call external API from the selected Android devices"],
]);

export default function ParameterInput({ tool, inputSchema, requiredCapabilities, inspectionError, initialDevices = [], executionEnabled, onClose, onRun }) {
  const { devices: inventory, scanning: loading, deviceError, load, refresh } = useDeviceInventory();
  const scanning = loading || (inventory === null && !deviceError);
  const [selectedDevices, setSelectedDevices] = useState(() => new Set(initialDevices.map(({ adbSerial }) => adbSerial)));
  const [drafts, setDrafts] = useState(() => new Map(initialDevices.map(({ adbSerial, inputs }) => [adbSerial,
    Object.fromEntries(Object.entries(inputs).map(([name, value]) => [name, typeof value === "number" ? String(value) : value])),
  ])));
  const [submitted, setSubmitted] = useState(false);
  const [accessGranted, setAccessGranted] = useState(false);
  const [runStatus, setRunStatus] = useState("idle");
  const [runError, setRunError] = useState(null);
  const submitting = useRef(false);
  const fields = useMemo(() => readInputFields(inputSchema), [inputSchema]);
  const devices = new Map((inventory ?? []).map((device) => [device.id, device]));
  for (const id of selectedDevices) {
    if (!devices.has(id)) devices.set(id, { id, usable: false });
  }
  const selectionUnavailable = inventory !== null && [...selectedDevices].some((id) => !devices.get(id).usable);
  const checking = runStatus === "checking";
  const permissionsAvailable = Array.isArray(requiredCapabilities);
  const needsConsent = permissionsAvailable && requiredCapabilities.length > 0;
  const canSubmitWithPermissions = permissionsAvailable && (!needsConsent || accessGranted);
  const consentLabel = needsConsent && requiredCapabilities.length === 1 && requiredCapabilities[0] === "android.device.control"
    ? "I allow this tool to control the selected Android devices."
    : needsConsent && `I allow this tool to use these permissions (${requiredCapabilities.map((capability) =>
      permissionLabels.get(capability) ?? capability).join(", ")}).`;
  const schemaError = fields ? null : inspectionError ??
    (inputSchema ? "Unsupported input form." : "Package input schema is unavailable. Refresh the library and try again.");

  useEffect(() => { void load(); }, [load]);

  function clearValidationStatus() {
    if (runStatus === "validated" || runStatus === "error") setRunStatus("idle");
    setRunError(null);
  }

  function toggleDevice(id) {
    clearValidationStatus();
    setSelectedDevices((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function updateValue(id, name, value) {
    clearValidationStatus();
    setDrafts((previous) => new Map(previous).set(id, { ...previous.get(id), [name]: value }));
  }

  async function submit(event) {
    event.preventDefault();
    if (submitting.current || !canSubmitWithPermissions || !fields || scanning || deviceError || runStatus === "changed" ||
        runStatus === "validated") return;
    setSubmitted(true);
    const configured = validateRunDevices(fields, [...selectedDevices], inventory ?? [], drafts);
    if (!configured) return;
    submitting.current = true;
    setRunStatus("checking");
    setRunError(null);
    try {
      const result = await onRun(configured);
      const code = result.error?.code;
      setRunStatus(result.ok || code === "START_UNCERTAIN" ? "validated" : code === "PACKAGE_NOT_READY" ? "changed" : "error");
      if (!result.ok && code !== "START_UNCERTAIN") {
        const { phase, status, traceId } = result.error ?? {};
        const message = runErrors[code] ?? "Launcher could not confirm the run. Check the batch monitor.";
        const details = [phase, code, status && `HTTP ${status}`, traceId && `trace ID ${traceId}`].filter(Boolean);
        setRunError(message + (details.length ? ` (${details.join(" · ")})` : ""));
      }
    } catch {
      setRunStatus("error");
      setRunError(executionEnabled
        ? "Launcher could not confirm the run (LAUNCHER_SUBMIT_FAILED). Check the batch monitor before retrying."
        : "Could not validate the configuration. Try again.");
    } finally {
      submitting.current = false;
    }
  }

  return createPortal(
    <div className={styles.overlay} onClick={(event) => !checking && event.target === event.currentTarget && onClose()}>
      <form className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="run-config-title"
        onSubmit={submit} onKeyDown={(event) => !checking && event.key === "Escape" && onClose()}>
        <div className={styles.header}>
          <h2 className={styles.title} id="run-config-title">
            Configure {tool.name || "tool"} <span className={styles.version}>v{tool.version}</span>
          </h2>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Close" disabled={checking} autoFocus>
            <FiX size={18} />
          </button>
        </div>
        <div className={styles.section}>
          <div className={styles.sectionHeader}>
            <span>Devices</span>
            <button type="button" className={styles.refreshBtn} onClick={() => {
              clearValidationStatus();
              void refresh();
            }} disabled={scanning || checking}>
              <FiRefreshCw size={14} /> {scanning ? "Scanning…" : "Refresh devices"}
            </button>
          </div>
          {schemaError && <p className={styles.fieldError} role="alert">{schemaError}</p>}
          {!schemaError && !permissionsAvailable && <p className={styles.fieldError} role="alert">Tool permissions are unavailable. Refresh the library and try again.</p>}
          {deviceError && <p className={styles.fieldError} role="alert">{deviceError}</p>}
          {selectionUnavailable && <p className={styles.fieldError} role="alert">Deselect unavailable devices to continue.</p>}
          {!scanning && !deviceError && devices.size === 0 && <p>No devices found.</p>}
          {runError && <p className={styles.fieldError} role="alert">{runError}</p>}
          <div className={styles.deviceList}>
            {[...devices.values()].map((device) => {
              const checked = selectedDevices.has(device.id);
              const draft = drafts.get(device.id) ?? {};
              const errors = checked && device.usable && submitted && fields ? validateDeviceInputs(fields, draft).errors : {};
              return (
                <div key={device.id}>
                  <label className={styles.deviceRow} data-checked={checked}>
                    {device.id.includes("emulator") ? <FiMonitor size={16} /> : <FiSmartphone size={16} />}
                    <span className={styles.deviceInfo}>
                      <strong>{device.id}</strong>
                      <span>{device.usable ? "Connected" : "Unavailable"}</span>
                    </span>
                    <input type="checkbox" checked={checked} disabled={checking || (!device.usable && !checked)}
                      onChange={() => toggleDevice(device.id)} />
                  </label>
                  {checked && device.usable && fields && (
                    <fieldset className={styles.paramRow} aria-label={`Parameters for ${device.id}`} disabled={checking}>
                      {fields.length === 0 && <span>No parameters required.</span>}
                      {fields.map((field) => (
                        <ParameterField key={field.name} field={field}
                          value={Object.hasOwn(draft, field.name) ? draft[field.name] : undefined}
                          error={Object.hasOwn(errors, field.name) ? errors[field.name] : undefined}
                          onChange={(value) => updateValue(device.id, field.name, value)} />
                      ))}
                    </fieldset>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <div className={styles.footer}>
          {needsConsent && <label className={styles.permissionConsent}>
            <input type="checkbox" checked={accessGranted} required disabled={checking}
              onChange={(event) => setAccessGranted(event.target.checked)} />
            <span>{consentLabel}</span>
          </label>}
          <span>{selectedDevices.size} selected</span>
          {!executionEnabled && <span role="status">
            {runStatus === "validated" ? "Configuration validated." : "Run validates the configuration in this build."}
          </span>}
          <div className={styles.footerActions}>
            <button type="button" className={styles.cancelBtn} onClick={onClose} disabled={checking}>Cancel</button>
            <button type="submit" className={styles.runBtn}
              disabled={!canSubmitWithPermissions || !selectedDevices.size || !fields || scanning || Boolean(deviceError) ||
                selectionUnavailable || checking || runStatus === "changed" ||
                runStatus === "validated"}>{checking ? (executionEnabled ? "Starting…" : "Validating…") : "Run"}</button>
          </div>
        </div>
      </form>
    </div>,
    document.body,
  );
}
