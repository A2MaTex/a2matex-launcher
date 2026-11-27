import { useEffect, useMemo, useState } from "react";
import { FiRefreshCw, FiSearch } from "react-icons/fi";
import { MdGridView } from "react-icons/md";
import { useAuthStore } from "@features/auth/store/authStore.js";
import ParameterInput from "./components/home/ParameterInput";
import ToolCard from "./components/home/ToolCard";
import { canUseProduct, packageAction } from "./product-library.mjs";
import { useProductLibrary } from "./product-library-store.js";
import styles from "./styles/HomePage.module.css";

const TABS = [
  { key: "all", label: "All" },
  { key: "downloaded", label: "Downloaded" },
  { key: "updates", label: "Updates" },
  { key: "not-downloaded", label: "Not downloaded" },
];

const HomePage = () => {
  const { items, local, progress, messages, loading, error, refresh, install, cancel, retrySync, isBlocked, ownsProgress } = useProductLibrary();
  const accessToken = useAuthStore((state) => state.accessToken);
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
    ? cards.find(({ product, action }) => product.productId === selected.productId &&
      action === "Run Tool" && canUseProduct(product, now) &&
      !isBlocked(product.productId) && !progress[product.productId])
    : undefined;

  function openRun(product) {
    if (!loading && !isBlocked(product.productId) && canUseProduct(product)) {
      setSelected({ productId: product.productId, accessToken });
    }
  }

  function confirmRun(devices) {
    const { productId } = running.product;
    const { packageHash } = running.installed.inspection.package;
    setConfigurations((previous) => new Map(previous).set(productId, { packageHash, devices }));
    setSelected(null);
  }

  const inspection = running?.installed?.inspection;
  const savedConfig = configurations.get(running?.product.productId);
  const initialDevices = savedConfig?.packageHash === inspection?.package.packageHash ? savedConfig?.devices : undefined;

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <div className={styles.pageHeaderLeft}>
          <h1 className={styles.pageTitle}>Product Library</h1>
        </div>
        <button type="button" className={styles.openBtn} onClick={() => refresh({ replace: true })} disabled={loading || !accessToken}>
          <FiRefreshCw size={14} /> Refresh library
        </button>
      </div>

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
            <FiSearch size={14} className={styles.searchIcon} />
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
          return (
            <ToolCard key={product.productId} product={product} installed={installed} action={action}
              available={available} disabled={loading || Boolean(operation)}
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
          onClose={() => setSelected(null)} onConfirm={confirmRun} />
      )}
    </div>
  );
};

export default HomePage;
