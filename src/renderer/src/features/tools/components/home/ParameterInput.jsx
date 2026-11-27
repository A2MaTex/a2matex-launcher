import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { FiMonitor, FiRefreshCw, FiSmartphone, FiX } from "react-icons/fi";
import { readInputFields, validateDeviceInputs } from "../../input-schema.mjs";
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

export default function ParameterInput({ tool, inputSchema, inspectionError, initialDevices = [], onClose, onConfirm }) {
  const [devices, setDevices] = useState([]);
  const [scanning, setScanning] = useState(true);
  const [deviceError, setDeviceError] = useState(null);
  const [selectedDevices, setSelectedDevices] = useState(() => new Set(initialDevices.map(({ adbSerial }) => adbSerial)));
  const [drafts, setDrafts] = useState(() => new Map(initialDevices.map(({ adbSerial, inputs }) => [adbSerial,
    Object.fromEntries(Object.entries(inputs).map(([name, value]) => [name, typeof value === "number" ? String(value) : value])),
  ])));
  const [submitted, setSubmitted] = useState(false);
  const fields = useMemo(() => readInputFields(inputSchema), [inputSchema]);
  const selected = devices.filter((device) => device.usable && selectedDevices.has(device.id));
  const schemaError = fields ? null : inspectionError ??
    (inputSchema ? "Unsupported input form." : "Package input schema is unavailable. Refresh the library and try again.");

  const loadDevices = useCallback(async () => {
    setScanning(true);
    setDeviceError(null);
    try {
      const found = await window.adb.getDevices();
      const usable = new Set(found.filter((device) => device.usable).map((device) => device.id));
      setDevices(found);
      setSelectedDevices((previous) => new Set([...previous].filter((id) => usable.has(id))));
    } catch {
      setDeviceError("Could not read the device list. Try refreshing.");
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => { void loadDevices(); }, [loadDevices]);

  function toggleDevice(id) {
    setSelectedDevices((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function updateValue(id, name, value) {
    setDrafts((previous) => new Map(previous).set(id, { ...previous.get(id), [name]: value }));
  }

  function confirm(event) {
    event.preventDefault();
    if (!fields || !selected.length || scanning || deviceError) return;
    setSubmitted(true);
    const configured = selected.map((device) => ({
      adbSerial: device.id,
      ...validateDeviceInputs(fields, drafts.get(device.id) ?? {}),
    }));
    if (configured.some(({ errors }) => Object.keys(errors).length)) return;
    onConfirm(configured.map(({ adbSerial, inputs }) => ({ adbSerial, inputs })));
  }

  return createPortal(
    <div className={styles.overlay} onClick={(event) => event.target === event.currentTarget && onClose()}>
      <form className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="run-config-title"
        onSubmit={confirm} onKeyDown={(event) => event.key === "Escape" && onClose()}>
        <div className={styles.header}>
          <h2 className={styles.title} id="run-config-title">
            Configure {tool.name || "tool"} <span className={styles.version}>v{tool.version}</span>
          </h2>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Close" autoFocus>
            <FiX size={18} />
          </button>
        </div>
        <div className={styles.section}>
          <div className={styles.sectionHeader}>
            <span>Devices</span>
            <button type="button" className={styles.refreshBtn} onClick={loadDevices} disabled={scanning}>
              <FiRefreshCw size={14} /> {scanning ? "Scanning…" : "Refresh devices"}
            </button>
          </div>
          {schemaError && <p className={styles.fieldError} role="alert">{schemaError}</p>}
          {deviceError && <p className={styles.fieldError} role="alert">{deviceError}</p>}
          {!scanning && !deviceError && devices.length === 0 && <p>No devices found.</p>}
          <div className={styles.deviceList}>
            {devices.map((device) => {
              const checked = selectedDevices.has(device.id) && device.usable;
              const draft = drafts.get(device.id) ?? {};
              const errors = checked && submitted && fields ? validateDeviceInputs(fields, draft).errors : {};
              return (
                <div key={device.id}>
                  <label className={styles.deviceRow} data-checked={checked}>
                    {device.id.includes("emulator") ? <FiMonitor size={16} /> : <FiSmartphone size={16} />}
                    <span className={styles.deviceInfo}>
                      <strong>{device.id}</strong>
                      <span>{[device.model, device.device, device.usable ? "Connected" : "Unavailable"].filter(Boolean).join(" · ")}</span>
                    </span>
                    <input type="checkbox" checked={checked} disabled={!device.usable}
                      onChange={() => toggleDevice(device.id)} />
                  </label>
                  {checked && fields && (
                    <div className={styles.paramRow} role="group" aria-label={`Parameters for ${device.id}`}>
                      {fields.length === 0 && <span>No parameters required.</span>}
                      {fields.map((field) => (
                        <ParameterField key={field.name} field={field}
                          value={Object.hasOwn(draft, field.name) ? draft[field.name] : undefined}
                          error={Object.hasOwn(errors, field.name) ? errors[field.name] : undefined}
                          onChange={(value) => updateValue(device.id, field.name, value)} />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <div className={styles.footer}>
          <span>{selected.length} selected</span>
          <div className={styles.footerActions}>
            <button type="button" className={styles.cancelBtn} onClick={onClose}>Cancel</button>
            <button type="submit" className={styles.runBtn}
              disabled={!selected.length || !fields || scanning || Boolean(deviceError)}>Confirm configuration</button>
          </div>
        </div>
      </form>
    </div>,
    document.body,
  );
}
