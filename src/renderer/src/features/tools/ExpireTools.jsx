import { useEffect, useState } from "react";
import { FiClock, FiExternalLink, FiRefreshCw } from "react-icons/fi";
import axios from "@lib/axios.js";
import { useAuthStore } from "@features/auth/store/authStore.js";
import { fetchExpiredLicenses, licenseRenewalUrl } from "./expired-licenses.mjs";
import styles from "./styles/HomePage.module.css";

const expiryFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export default function ExpireTools() {
  const signedIn = useAuthStore((state) => state.isAuthenticated);
  const epoch = useAuthStore((state) => state.credentialEpoch);
  const [request, setRequest] = useState(0);
  const [result, setResult] = useState(null);
  const [linkError, setLinkError] = useState(null);
  const current = signedIn && result?.epoch === epoch && result.request === request ? result : null;
  const loading = signedIn && !current;
  const refresh = () => setRequest((previous) => previous + 1);

  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    const { signal } = controller;
    const complete = (data) => {
      if (!signal.aborted) setResult({ epoch, request, ...data });
    };
    void fetchExpiredLicenses(axios.get, signal).then(
      (items) => complete({ items }),
      () => complete({ error: true }),
    );
    return () => controller.abort();
  }, [signedIn, epoch, request]);

  async function openRenewal(event, url) {
    if (!window.electronAPI?.openExternal) return;
    event.preventDefault();
    setLinkError(null);
    try {
      await window.electronAPI.openExternal(url);
    } catch {
      setLinkError({ epoch, request });
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Expired Licenses</h1>
        <button type="button" className={styles.refreshLibrary} onClick={refresh} disabled={!signedIn || loading}>
          <FiRefreshCw size={15} aria-hidden="true" /> Refresh licenses
        </button>
      </header>
      {loading && <p className={styles.libraryNotice} role="status">Loading your licenses…</p>}
      {current?.error && (
        <div className={styles.empty} role="alert">
          <p>Could not load your licenses.</p>
          <button type="button" className={styles.openBtn} onClick={refresh}>Retry</button>
        </div>
      )}
      {(!signedIn || current?.items?.length === 0) && (
        <div className={styles.empty}>
          <FiClock size={30} aria-hidden="true" />
          <p>{signedIn ? "You have no expired licenses." : "Sign in to view your licenses."}</p>
        </div>
      )}
      {current && linkError?.epoch === epoch && linkError.request === request && (
        <p className={styles.libraryNotice} role="alert">Could not open the product page. Try again.</p>
      )}
      {current?.items?.length > 0 && (
        <ul className={`${styles.grid} ${styles.licenseList}`} aria-label="Expired licenses">
          {current.items.map(({ id, product, publisher, expiresAt }) => {
            const url = licenseRenewalUrl(product.id);
            return (
              <li key={id} className={styles.card}>
                <div className={styles.cardHeader}>
                  <div className={styles.cardMeta}>
                    <span className={styles.cardIcon}><FiClock size={18} aria-hidden="true" /></span>
                    <div>
                      <h2 className={styles.cardName}>{product.name}</h2>
                      <p className={styles.publisher}>{publisher.displayName || publisher.username}</p>
                    </div>
                  </div>
                </div>
                <div className={styles.cardActions}>
                  <p className={styles.libraryNotice}>Expired <time dateTime={expiresAt}>{expiryFormat.format(new Date(expiresAt))}</time></p>
                  <a className={styles.openBtn} href={url} target="_blank" rel="noopener noreferrer"
                    aria-label={`Renew license for ${product.name}`} onClick={(event) => void openRenewal(event, url)}>
                    Renew license <FiExternalLink size={14} aria-hidden="true" />
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
