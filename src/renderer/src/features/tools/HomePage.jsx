import { useEffect, useMemo, useState } from "react";
import { FiRefreshCw, FiSearch } from "react-icons/fi";
import { MdGridView } from "react-icons/md";
import { useAuthStore } from "@features/auth/store/authStore.js";
import { samePackageIdentity } from "../../../../shared/package-contract.mjs";
import { isActiveProductRun } from "../../../../shared/product-run-contract.mjs";
import ParameterInput from "./components/home/ParameterInput";
import ToolCard from "./components/home/ToolCard";
import { canUseProduct, packageAction } from "./product-library.mjs";
import { useProductLibrary } from "./product-library-store.js";
import { useProductRunStore } from "./product-run-store.js";
import styles from "./styles/HomePage.module.css";

const TABS = [
  { key: "all", label: "All" },
  { key: "downloaded", label: "Downloaded" },
  { key: "updates", label: "Updates" },
  { key: "not-downloaded", label: "Not downloaded" },
];
const productRunEnabled = import.meta.env.VITE_ENABLE_PRODUCT_RUN === "true";

const HomePage = () => {
  const { items, local, progress, messages, loading, error, refresh, install, cancel, retrySync, isBlocked, ownsProgress } = useProductLibrary();
  const accessToken = useAuthStore((state) => state.accessToken);
  const { pending: pendingRun, current, reading: readingRun, readError, start, refresh: refreshRun } = useProductRunStore();
  const displayedRun = current?.customerAccessToken === accessToken ? current : null;
  const runBlocksStart = Boolean(displayedRun && (!displayedRun.snapshot || isActiveProductRun(displayedRun.snapshot)));
  const [tab, setTab] = useState("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(null);
  const [configurations, setConfigurations] = useState(new Map());
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    setSelected(null);
    setConfigurations(new Map());
    if (accessToken) void refresh();
  }, [accessToken, refresh]);

  useEffect(() => {
    let timer;
    function updateExpiry() {
      const current = Date.now();
      setNow(current);
      let next = Infinity;
      for (const product of items) {
        const end = Date.parse(product.entitlement.expiresAt);
        if (end > current) next = Math.min(next, end);
      }
      if (Number.isFinite(next)) {
        timer = setTimeout(updateExpiry, Math.min(2_147_483_647, next - current));
      }
    }
    updateExpiry();
    return () => clearTimeout(timer);
  }, [items]);

  const cards = useMemo(() => items.map((product) => {
    const installed = local.get(product.productId);
    return { product, installed, action: packageAction(product, installed) };
  }), [items, local]);

  const downloaded = cards.filter((card) => card.installed?.status === "valid");
  const updates = cards.filter((card) => card.action === "Update");
  const byTab = {
    all: cards,
    downloaded,
    updates,
    "not-downloaded": cards.filter((card) => card.installed?.status !== "valid"),
  };
  const query = search.trim().toLowerCase();
  const filtered = byTab[tab].filter(({ product }) =>
    !query || product.name?.toLowerCase().includes(query) ||
    product.publisherDisplayName.toLowerCase().includes(query),
  );
  const running = selected && selected.accessToken === accessToken
    ? cards.find(({ product, installed, action }) => product.productId === selected.record.productId &&
      action === "Run Tool" && canUseProduct(product, now) &&
      samePackageIdentity(installed?.record, selected.record) &&
      !isBlocked(product.productId) && !progress[product.productId])
    : undefined;

  function openRun(product) {
    const record = local.get(product.productId)?.record;
    if (accessToken && record && !loading && !isBlocked(product.productId) && canUseProduct(product)) {
      setSelected({ record, accessToken });
    }
  }

  const inspection = running?.installed?.inspection;
  const savedConfig = configurations.get(running?.product.productId);
  const initialDevices = savedConfig?.packageHash === inspection?.package.packageHash ? savedConfig?.devices : undefined;

  async function submitRun(devices) {
    if (!samePackageIdentity(inspection?.package, selected?.record)) {
      return { ok: false, error: { code: "PACKAGE_NOT_READY" } };
    }
    const { productId, releaseId, version, packageHash } = inspection.package;
    const intent = { package: { productId, releaseId, version, packageHash }, devices };
    let result;
    if (productRunEnabled) {
      result = await start(intent, accessToken);
    } else {
      const valid = await window.a2matexPackages.validateRunIntent(intent);
      result = valid ? { ok: true } : { ok: false, error: { code: "PACKAGE_NOT_READY" } };
    }
    if ((result.ok || result.error.code === "START_UNCERTAIN") && useAuthStore.getState().accessToken === accessToken) {
      setConfigurations((previous) => new Map(previous).set(productId, { packageHash, devices }));
      if (productRunEnabled) setSelected(null);
    }
    return result;
  }

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <div className={styles.pageHeaderLeft}>
          <h1 className={styles.pageTitle}>Product Library</h1>
        </div>
        <button type="button" className={styles.refreshLibrary} onClick={() => refresh({ replace: true })}
          disabled={loading || !accessToken}>
          <FiRefreshCw size={15} aria-hidden="true" /> Refresh library
        </button>
      </div>

      {displayedRun && (
        <section className={styles.runStatus} aria-label="Product run">
          <div className={styles.runStatusHeader}>
            <strong>Product run</strong>
            <button type="button" className={styles.openBtn} onClick={refreshRun} disabled={readingRun}>
              <FiRefreshCw size={14} /> {readingRun ? "Checking…" : "Refresh run status"}
            </button>
          </div>
          <p role="status">
            {displayedRun.snapshot?.runGroup.status ?? "Start is awaiting confirmation from Runtime."}
          </p>
          {readError && <p role="alert">Could not confirm the run status. Try refreshing.</p>}
          {displayedRun.snapshot && (
            <ul>
              {displayedRun.snapshot.deviceExecutions.map(({ id, adbSerial, status }) =>
                <li key={id}>{adbSerial} · {status}</li>)}
            </ul>
          )}
        </section>
      )}

      {items.length > 0 && (
        <div className={styles.toolbar}>
          <div className={styles.tabs} aria-label="Filter products">
            {TABS.map(({ key, label }) => (
              <button type="button" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}
                className={styles.tab + (tab === key ? " " + styles.tabActive : "")}>
                {label} <span className={styles.tabCount}>{byTab[key].length}</span>
              </button>
            ))}
          </div>
          <label className={styles.searchWrap}>
            <FiSearch size={14} className={styles.searchIcon} aria-hidden="true" />
            <input className={styles.searchInput} aria-label="Search products or publishers"
              placeholder="Search products or publishers…" value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
        </div>
      )}

      {loading && <p role="status" className={styles.libraryNotice}>Loading your product library…</p>}
      {error && (
        <div className={styles.empty} role="alert">
          <p>{error}</p>
          <button type="button" className={styles.openBtn} onClick={() => refresh({ replace: true })}>Retry</button>
        </div>
      )}
      {!loading && !error && filtered.length === 0 && (
        <div className={styles.empty}>
          <MdGridView size={36} opacity={0.4} />
          <p>{!accessToken ? "Sign in to see your products." : items.length ? "No matching products." : "No eligible purchases in your library."}</p>
        </div>
      )}
      <div className={styles.grid}>
        {filtered.map(({ product, installed, action }) => {
          const operation = progress[product.productId];
          const available = canUseProduct(product, now) && !isBlocked(product.productId);
          const packageReserved = pendingRun?.intent.package.productId === product.productId ||
            (runBlocksStart && displayedRun.productId === product.productId);
          return (
            <ToolCard key={product.productId} product={product} installed={installed} action={action}
              available={available}
              disabled={loading || Boolean(operation) || packageReserved ||
                (action === "Run Tool" && (Boolean(pendingRun) || runBlocksStart))}
              operation={operation && ownsProgress(operation) ? operation : null}
              message={messages[product.productId]}
              onAction={() => {
                if (action === "Run Tool") openRun(product);
                else if (action === "Sync") void retrySync(product.productId);
                else void install(product.productId);
              }}
              onCancel={() => void cancel(product.productId)}
            />
          );
        })}
      </div>

      {running && !loading && (
        <ParameterInput
          key={running.product.productId}
          tool={{ name: running.product.name, version: running.installed.record.version }}
          inputSchema={inspection?.inputSchema}
          inspectionError={running.installed.inspectionError}
          initialDevices={initialDevices}
          executionEnabled={productRunEnabled}
          onClose={() => setSelected(null)} onRun={submitRun} />
      )}
    </div>
  );
};

export default HomePage;
