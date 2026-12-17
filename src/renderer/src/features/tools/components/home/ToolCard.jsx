import { useRef, useState } from "react";
import { FiDownload, FiLock, FiPackage, FiPlay, FiRefreshCw, FiTrash2 } from "react-icons/fi";
import api from "@lib/axios.js";
import styles from "../../styles/HomePage.module.css";

const PHASES = {
  AUTHORIZING: "Authorizing download…",
  DOWNLOADING: "Downloading…",
  VERIFYING: "Verifying package…",
  INSTALLING: "Installing package…",
  SYNCING_METADATA: "Syncing local metadata…",
  UNINSTALLING: "Uninstalling…",
};
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function thumbnailUrl(value) {
  if (!value || !URL.canParse(api.defaults.baseURL)) return null;
  const base = new URL(api.defaults.baseURL);
  if (!URL.canParse(value, base)) return null;
  const url = new URL(value, base);
  return url.origin === base.origin && ["https:", "http:"].includes(url.protocol) ? url.href : null;
}

function ProductIcon({ thumbnail }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={styles.cardIcon}>
      {thumbnail && !failed
        ? <img className={styles.thumbnail} src={thumbnail} alt="" onError={() => setFailed(true)} />
        : <FiPackage size={21} />}
    </span>
  );
}

export default function ToolCard({ product, installed, action, available, disabled, operation, message, onDetails, onAction, onCancel, onUninstall }) {
  const detailsButton = useRef(null);
  const thumbnail = thumbnailUrl(product.thumbnailUrl);
  const isRun = action === "Run Tool";
  const status = !available ? "Access unavailable" : installed?.status === "unavailable" ? "Storage unavailable" :
    installed?.status === "busy" ? "Checking installation" : {
      "Run Tool": "Ready", Download: "Not downloaded", Repair: "Repair needed", Update: "Update available", Sync: "Sync pending",
    }[action];
  const badge = available && isRun ? styles.badgeReady : action === "Update" ? styles.badgeUpdate : styles.badgePending;
  const notice = message?.text ?? installed?.message ?? installed?.inspectionError;
  const expiresAt = product.entitlement?.expiresAt;
  const beta = product.channel === "PRIVATE";
  const owner = beta && product.accessSource === "OWNER";
  const showProgress = operation?.phase === "DOWNLOADING" && operation.totalBytes > 0;
  const canCancel = ["AUTHORIZING", "DOWNLOADING", "VERIFYING"].includes(operation?.phase);
  const Icon = isRun ? FiPlay : action === "Download" ? FiDownload : FiRefreshCw;

  return (
    <article className={`${styles.card} ${styles.toolCard}`} onClick={(event) => {
      if (event.target.closest("button")) return;
      detailsButton.current?.focus();
      onDetails();
    }}>
      <div className={styles.cardHeader}>
        <div className={styles.cardMeta}>
          <ProductIcon key={thumbnail} thumbnail={thumbnail} />
          <div>
            <button ref={detailsButton} type="button" aria-haspopup="dialog"
              className={`${styles.cardName} ${styles.toolDetailsButton}`} onClick={onDetails}>
              {product.name || "Unnamed product"}
            </button>
            <p className={styles.publisher}>{product.publisherDisplayName}</p>
          </div>
        </div>
        {status && <span className={styles.badge + " " + badge}><span className={styles.badgeDot} />{status}</span>}
      </div>
      {beta && <div className={styles.privateMeta}>
        <span className={styles.badge}><FiLock /> Private</span>
        <span>{owner ? "Mine" : "Shared with me"}</span>
      </div>}
      {product.shortDescription && <p className={styles.productDescription}>{product.shortDescription}</p>}
      <div className={styles.infoRow}>
        <div className={styles.infoItem}>
          <span className={styles.infoLabel}>Available</span>
          <span className={styles.infoValue}>{product.currentRelease.version}</span>
        </div>
        <div className={styles.infoItem}>
          <span className={styles.infoLabel}>Installed</span>
          <span className={styles.infoValue}>{installed?.inspection?.package.version ?? installed?.record?.version ?? "—"}</span>
        </div>
        <div className={styles.infoItem}>
          <span className={styles.infoLabel}>{owner ? "Published" : "Access expires"}</span>
          <span className={styles.infoValue}>{owner ? dates.format(new Date(product.currentRelease.publishedAt)) :
            expiresAt ? dates.format(new Date(expiresAt)) : "Lifetime"}</span>
        </div>
      </div>
      {notice && <p className={styles.libraryNotice} role={message?.kind === "info" ? "status" : "alert"}>{notice}</p>}
      <div className={styles.cardActions}>
        {!operation && onUninstall && (
          <button type="button" className={styles.openBtn} onClick={onUninstall}>
            <FiTrash2 size={14} /> Uninstall
          </button>
        )}
        {operation ? (
          <>
            <div className={styles.progressArea} role="status">
              <span>{PHASES[operation.phase]} {showProgress && Math.floor(100 * operation.downloadedBytes / operation.totalBytes) + "%"}</span>
              {showProgress && <progress aria-label="Package download" max={operation.totalBytes} value={operation.downloadedBytes} />}
            </div>
            {canCancel && <button type="button" className={styles.openBtn} onClick={onCancel}>Cancel</button>}
          </>
        ) : action && (
          <button type="button" className={isRun ? styles.runBtn : styles.downloadBtn}
            onClick={onAction} disabled={disabled || !available}>
            <Icon size={14} />{action === "Sync" ? "Retry sync" : action}
          </button>
        )}
      </div>
    </article>
  );
}
