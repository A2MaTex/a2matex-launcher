import { useState, useCallback } from "react";
import {
  FiX,
  FiRefreshCw,
  FiMonitor,
  FiSmartphone,
  FiPlus,
  FiTrash2,
  FiUser,
  FiLink,
  FiZap,
  FiShoppingCart,
} from "react-icons/fi";
import { BsCheckSquareFill, BsSquare } from "react-icons/bs";
import { MdOutlineDevices } from "react-icons/md";
import styles from "../../styles/ParameterInput.module.css";

/* ── Mock devices (replace with real ADB IPC call) ── */
const MOCK_DEVICES = [
  {
    id: "emulator-5554",
    name: "emulator-5554",
    os: "Android 13",
    model: "Pixel 6 Pro AVD",
    type: "emulator",
    status: "connected",
  },
  {
    id: "emulator-5556",
    name: "emulator-5556",
    os: "Android 12",
    model: "Galaxy S21 AVD",
    type: "emulator",
    status: "connected",
  },
  {
    id: "R58M123ABC",
    name: "R58M123ABC",
    os: "Realme Q5 Pro",
    model: "Direct USB",
    type: "physical",
    status: "connected",
  },
];

const EMPTY_PARAM_SET = { username: "", quantity: "", productUrl: "" };

/* ── Sub-components ── */

const DeviceRow = ({ device, checked, onToggle }) => (
  <div
    className={`${styles.deviceRow} ${checked ? styles.deviceRowChecked : ""}`}
    onClick={() => onToggle(device.id)}
    role="checkbox"
    aria-checked={checked}
    tabIndex={0}
    onKeyDown={(e) => e.key === " " && onToggle(device.id)}
  >
    <span className={styles.deviceCheckbox}>
      {checked ? (
        <BsCheckSquareFill size={16} color="#00e5cc" />
      ) : (
        <BsSquare size={16} color="#4b5268" />
      )}
    </span>

    <span className={styles.deviceIcon}>
      {device.type === "emulator" ? (
        <FiMonitor size={16} />
      ) : (
        <FiSmartphone size={16} />
      )}
    </span>

    <span className={styles.deviceInfo}>
      <span className={styles.deviceId}>{device.name}</span>
      <span className={styles.deviceMeta}>
        <span className={styles.deviceDot} />
        <span className={styles.deviceStatus}>Connected</span>
        <span className={styles.deviceSep}>•</span>
        <span>{device.os}</span>
        <span className={styles.deviceSep}>•</span>
        <span>{device.model}</span>
      </span>
    </span>
  </div>
);

const ParamSet = ({ index, params, onChange, onRemove, canRemove }) => (
  <div className={styles.paramSet}>
    <div className={styles.paramSetHeader}>
      <span className={styles.paramSetLabel}>&gt;&gt;&gt; Set {index + 1}</span>
      {canRemove && (
        <button
          className={styles.removeSetBtn}
          onClick={() => onRemove(index)}
          aria-label="Remove parameter set"
        >
          <FiTrash2 size={13} />
        </button>
      )}
    </div>

    <div className={styles.paramRow}>
      <div className={styles.paramField}>
        <label className={styles.paramLabel}>Username</label>
        <div className={styles.paramInputWrap}>
          <FiUser size={13} className={styles.paramInputIcon} />
          <input
            className={styles.paramInput}
            placeholder="shopee_buyer_account_01"
            value={params.username}
            onChange={(e) => onChange(index, "username", e.target.value)}
          />
        </div>
      </div>

      <div className={`${styles.paramField} ${styles.paramFieldSmall}`}>
        <label className={styles.paramLabel}>Quantity</label>
        <div className={styles.paramInputWrap}>
          <FiShoppingCart size={13} className={styles.paramInputIcon} />
          <input
            className={styles.paramInput}
            placeholder="5"
            type="number"
            min={1}
            value={params.quantity}
            onChange={(e) => onChange(index, "quantity", e.target.value)}
          />
        </div>
      </div>
    </div>

    <div className={styles.paramField}>
      <label className={styles.paramLabel}>Product URL</label>
      <div className={styles.paramInputWrap}>
        <FiLink size={13} className={styles.paramInputIcon} />
        <input
          className={styles.paramInput}
          placeholder="https://shopee.vn/product/18294/flash-sale-deal"
          value={params.productUrl}
          onChange={(e) => onChange(index, "productUrl", e.target.value)}
        />
      </div>
    </div>
  </div>
);

/* ── Main Component ── */

const ParameterInput = ({ tool, onClose, onRun }) => {
  const [devices, setDevices] = useState(MOCK_DEVICES);
  const [scanning, setScanning] = useState(false);
  const [selectedDevices, setSelectedDevices] = useState(
    new Set([MOCK_DEVICES[0].id, MOCK_DEVICES[1].id])
  );
  const [paramSets, setParamSets] = useState([{ ...EMPTY_PARAM_SET }]);

  const handleScanDevices = useCallback(async () => {
    setScanning(true);
    try {
      // Replace with: const result = await window.electronAPI.adb.listDevices();
      await new Promise((r) => setTimeout(r, 1200));
      setDevices(MOCK_DEVICES);
    } finally {
      setScanning(false);
    }
  }, []);

  const toggleDevice = useCallback((deviceId) => {
    setSelectedDevices((prev) => {
      const next = new Set(prev);
      next.has(deviceId) ? next.delete(deviceId) : next.add(deviceId);
      return next;
    });
  }, []);

  const handleParamChange = useCallback((index, field, value) => {
    setParamSets((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [field]: value };
      return updated;
    });
  }, []);

  const addParamSet = () =>
    setParamSets((prev) => [...prev, { ...EMPTY_PARAM_SET }]);

  const removeParamSet = (index) =>
    setParamSets((prev) => prev.filter((_, i) => i !== index));

  const selectedCount = selectedDevices.size;
  const isReady = selectedCount > 0;

  const handleRun = () => {
    if (!isReady) return;
    onRun?.({
      devices: devices.filter((d) => selectedDevices.has(d.id)),
      paramSets,
    });
  };

  return (
    <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={styles.modal} role="dialog" aria-modal="true">
        {/* ── Header ── */}
        <div className={styles.header}>
          <div className={styles.headerLeft}>
            <div className={styles.toolIcon}>
              <FiShoppingCart size={20} />
            </div>
            <div>
              <h2 className={styles.title}>
                Run Tool: {tool?.name || "Shopee Automation"}{" "}
                <span className={styles.version}>v{tool?.version || "1.2.0"}</span>
              </h2>
              <div className={styles.badges}>
                <span className={styles.badgeValid}>
                  <span className={styles.dot} />
                  <span className={styles.dot} />
                  Valid License
                </span>
                <span className={styles.badgeAdb}>
                  <span className={styles.dot} style={{ background: "#00e5cc" }} />
                  ADB Bridge Active
                </span>
              </div>
            </div>
          </div>

          <button className={styles.closeBtn} onClick={onClose} aria-label="Close">
            <FiX size={18} />
          </button>
        </div>

        {/* ── Devices ── */}
        <div className={styles.section}>
          <div className={styles.sectionHeader}>
            <span className={styles.sectionTitle}>
              <MdOutlineDevices size={14} />
              DEVICES
            </span>
            <span className={styles.devicesCount}>
              {devices.length} devices connected
              <button
                className={`${styles.refreshBtn} ${scanning ? styles.spinning : ""}`}
                onClick={handleScanDevices}
                disabled={scanning}
                aria-label="Refresh devices"
              >
                <FiRefreshCw size={13} />
              </button>
            </span>
          </div>

          <div className={styles.deviceList}>
            {devices.map((device) => (
              <DeviceRow
                key={device.id}
                device={device}
                checked={selectedDevices.has(device.id)}
                onToggle={toggleDevice}
              />
            ))}
          </div>
        </div>

        {/* ── Parameters ── */}
        <div className={styles.section}>
          <div className={styles.sectionHeader}>
            <span className={styles.sectionTitle}>
              <FiZap size={13} />
              PARAMETERS
            </span>
            <span className={styles.engineLabel}>
              {tool?.engine || "Shopee Engine v1.2"}
            </span>
          </div>

          {paramSets.map((params, i) => (
            <ParamSet
              key={i}
              index={i}
              params={params}
              onChange={handleParamChange}
              onRemove={removeParamSet}
              canRemove={paramSets.length > 1}
            />
          ))}

          <div className={styles.strategyRow}>
            <FiZap size={13} className={styles.strategyIcon} />
            <span className={styles.strategyText}>
              Execution Strategy: Concurrent Fast-Dispatch
            </span>
            <button className={styles.priorityBtn}>Priority Mode</button>
          </div>

          <button className={styles.addSetBtn} onClick={addParamSet}>
            <FiPlus size={13} />
            + Add another set of parameter
          </button>
        </div>

        {/* ── Footer ── */}
        <div className={styles.footer}>
          <div className={styles.footerStatus}>
            <span className={styles.selectedBadge}>
              Selected: {selectedCount} device{selectedCount !== 1 ? "s" : ""}
            </span>
            <span className={styles.footerSep}>•</span>
            <span className={`${styles.readyText} ${isReady ? styles.readyOn : styles.readyOff}`}>
              <span className={styles.readyDot} />
              {isReady ? "Ready to dispatch" : "Select at least 1 device"}
            </span>
          </div>

          <div className={styles.footerActions}>
            <button className={styles.cancelBtn} onClick={onClose}>
              Cancel
            </button>
            <button
              className={styles.runBtn}
              onClick={handleRun}
              disabled={!isReady}
            >
              ▷ Run on {selectedCount} Device{selectedCount !== 1 ? "s" : ""}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ParameterInput;
