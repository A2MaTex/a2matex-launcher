import { useEffect, useRef, useState } from "react";
import { FiPackage, FiX } from "react-icons/fi";
import styles from "../../styles/HomePage.module.css";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const currency = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" });

function publisherText(value) {
  if (!/<\/?[a-z][^>]*>/i.test(value)) return value.trim();
  const template = document.createElement("template");
  template.innerHTML = value;
  template.content.querySelectorAll("script, style, iframe, object, embed, template").forEach((node) => node.remove());
  template.content.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
  template.content.querySelectorAll("p, div, li, h1, h2, h3, h4, h5, h6, blockquote, pre").forEach((node) => node.append("\n"));
  return template.content.textContent.trim();
}

export default function ToolDetails({ product, onClose }) {
  const dialog = useRef(null);
  const [request, setRequest] = useState(0);
  const [result, setResult] = useState(null);
  const current = result?.request === request ? result.value : null;
  const details = current?.ok ? current.product : null;
  const description = publisherText(details?.description ?? product.shortDescription ?? "");
  const instructions = details ? publisherText(details.usageInstructions) : "";

  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal();
  }, []);

  useEffect(() => {
    let disposed = false;
    async function load() {
      let value;
      try {
        value = await window.a2matexPackages.marketplaceProduct(product.productId);
      } catch {
        value = { ok: false, code: "UNAVAILABLE" };
      }
      if (!disposed) setResult({ request, value });
    }
    void load();
    return () => { disposed = true; };
  }, [product.productId, request]);

  return (
    <dialog ref={dialog} className={styles.toolDetailsDialog} aria-labelledby="tool-details-title" onClose={onClose}>
      <header className={styles.toolDetailsHeader}>
        <span className={styles.cardIcon}><FiPackage size={20} aria-hidden="true" /></span>
        <div>
          <h2 id="tool-details-title">{details?.name || product.name || "Unnamed product"}</h2>
          <p className={styles.publisher}>{details?.publisher || product.publisherDisplayName}</p>
        </div>
        <button type="button" className={styles.openBtn} aria-label="Close tool details" onClick={() => dialog.current.close()}>
          <FiX size={17} aria-hidden="true" />
        </button>
      </header>
      <div className={styles.toolDetailsBody}>
        {!current && <p className={styles.libraryNotice} role="status">Loading tool details…</p>}
        {current && !details && (
          <div className={styles.cardActions}>
            <p className={styles.libraryNotice} role="alert">{current.code === "NOT_FOUND"
              ? "Marketplace details are unavailable for this tool."
              : "Could not load Marketplace details."}</p>
            {current.code !== "NOT_FOUND" && <button type="button" className={styles.openBtn}
              onClick={() => setRequest((previous) => previous + 1)}>Retry</button>}
          </div>
        )}
        {details && (
          <dl className={styles.toolDetailsFacts}>
            <div><dt>Latest version</dt><dd>{details.version}</dd></div>
            <div><dt>Published</dt><dd><time dateTime={details.publishedAt}>{dateFormat.format(new Date(details.publishedAt))}</time></dd></div>
            <div><dt>Minimum Launcher</dt><dd>{details.minimumLauncherVersion}</dd></div>
            <div><dt>Minimum Runtime</dt><dd>{details.minimumRuntimeVersion}</dd></div>
            {details.subscription && <div><dt>Subscription from</dt><dd>
              {currency.format(BigInt(details.subscription.priceAmount))} / {details.subscription.durationDays} days
            </dd></div>}
          </dl>
        )}
        {description && <section><h3>Description</h3><p>{description}</p></section>}
        {instructions && <section><h3>Usage instructions</h3><p>{instructions}</p></section>}
      </div>
    </dialog>
  );
}
