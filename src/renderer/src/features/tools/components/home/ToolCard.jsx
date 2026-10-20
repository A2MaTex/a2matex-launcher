import {
  FiDownload,
  FiExternalLink,
  FiPlay,
  FiRefreshCw,
  FiSquare,
} from "react-icons/fi";
import styles from "../../styles/HomePage.module.css";
import { useState } from "react";
/* ── Badge helpers ── */
const StatusBadge = ({ status }) => {
  const map = {
    ready: { label: "Ready", cls: styles.badgeReady },
    running: { label: "Running", cls: styles.badgeRunning },
    "not-downloaded": { label: "Chưa tải về", cls: styles.badgePending },
    "needs-update": { label: "Update available", cls: styles.badgeUpdate },
  };
  const { label, cls } = map[status] ?? map.ready;
  return (
    <span className={`${styles.badge} ${cls}`}>
      <span className={styles.badgeDot} />
      {label}
    </span>
  );
};

const ExpiryText = ({ days }) => {
  if (days === null) return <span style={{ color: "#4ade80" }}>Forever</span>;
  const color = days < 60 ? "#f97316" : "#4ade80";
  return <span style={{ color }}>{days} days remaining</span>;
};

/* ── Tool card ── */
const ToolCard = ({ tool, onDownload, onRun, onStop, onOpenInterface }) => {
  const [downloading, setDownloading] = useState(false);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await onDownload(tool);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className={styles.card}>
      {/* Card header */}
      <div className={styles.cardHeader}>
        <div className={styles.cardMeta}>
          <span className={styles.cardIcon}>{tool.icon}</span>
          <div>
            <span className={styles.cardName}>{tool.name}</span>
            <span className={styles.versionTag}>v{tool.version}</span>
          </div>
        </div>
        <StatusBadge status={tool.status} />
      </div>

      <p className={styles.publisher}>
        Publisher: {tool.publisher}{" "}
        <span className={styles.publisherDot}>•</span>
      </p>

      {/* Info row */}
      <div className={styles.infoRow}>
        <div className={styles.infoItem}>
          <span className={styles.infoLabel}>License</span>
          <span className={styles.infoValue}>{tool.license}</span>
        </div>

        <div className={styles.infoItem}>
          <span className={styles.infoLabel}>Expiry date</span>
          <span className={styles.infoValue}>
            <ExpiryText days={tool.expiryDays} />
          </span>
        </div>

        <div className={styles.infoItem}>
          {tool.resource && (
            <>
              <span className={styles.infoLabel}>Resource</span>
              <span className={styles.infoValue}>{tool.resource}</span>
            </>
          )}
          {tool.socketStatus && (
            <>
              <span className={styles.infoLabel}>Socket Status</span>
              <span className={styles.infoValue} style={{ color: "#4ade80" }}>
                Connected {tool.socketStatus.replace("Connected ", "")}
              </span>
            </>
          )}
          {tool.folderSize && (
            <>
              <span className={styles.infoLabel}>Folder size</span>
              <span className={styles.infoValue}>{tool.folderSize}</span>
            </>
          )}
        </div>
      </div>

      {/* Actions row */}
      <div className={styles.cardActions}>
        {/* Left side: download status / update */}
        <div className={styles.actionsLeft}>
          {tool.downloaded && !tool.hasUpdate && (
            <span className={styles.downloadedLabel}>
              ✓ Downloaded v{tool.downloadedVersion}{" "}
              {tool.status !== "running" && <button className={styles.checkUpdateBtn}>(Check Update)</button>}
            </span>
          )}
          {tool.hasUpdate && (
            <button
              className={styles.checkUpdateBtnStandalone}
              onClick={() => onDownload(tool)}
            >
              <FiRefreshCw size={12} />
              Check for Update
            </button>
          )}
          {!tool.downloaded && (
            <button
              className={styles.downloadBtn}
              onClick={handleDownload}
              disabled={downloading}
            >
              {downloading ? (
                <>
                  <span className={styles.spinner} />
                  Downloading…
                </>
              ) : (
                <>
                  <FiDownload size={14} />
                  Download ({tool.downloadSize})
                </>
              )}
            </button>
          )}
        </div>

        {/* Right side: run / stop / open */}
        <div className={styles.actionsRight}>
          {tool.status === "running" ? (
            <>
              <button className={styles.stopBtn} onClick={() => onStop(tool)}>
                <FiSquare size={12} />
                Stop
              </button>
              <button
                className={styles.openBtn}
                onClick={() => onOpenInterface(tool)}
              >
                <FiExternalLink size={13} />
                Open Tool Interface
              </button>
            </>
          ) : (
            <button
              className={`${styles.runBtn} ${!tool.downloaded ? styles.runBtnDisabled : ""}`}
              onClick={() => tool.downloaded && onRun(tool)}
              disabled={!tool.downloaded}
            >
              <FiPlay size={12} />
              Run Tool
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
export default ToolCard;
