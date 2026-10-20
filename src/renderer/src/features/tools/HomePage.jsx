import { useState, useMemo } from "react";
import AppLayout from "@components/layout/AppLayout";
import ParameterInput from "./components/home/ParameterInput";
import styles from "./styles/HomePage.module.css";
import {
  FiSearch,
  FiShield,
} from "react-icons/fi";
import { MdGridView } from "react-icons/md";
import ToolCard from "./components/home/ToolCard";

/* ─────────────────────────────────────────────
   Mock data — replace with real API / IPC calls
───────────────────────────────────────────── */
const MOCK_TOOLS = [
  {
    id: 1,
    name: "TikTok Auto-Uploader & Poster",
    publisher: "DevX Labs",
    version: "2.4.2",
    license: "Annual Scaler",
    expiryDays: 248,
    resource: "42 MB · ~64MB RAM",
    status: "ready",       // ready | running | not-downloaded | needs-update
    downloaded: true,
    downloadedVersion: "2.4.2",
    hasUpdate: false,
    icon: "🎵",
  },
  {
    id: 2,
    name: "Telegram Lead Scraper Ultimate",
    publisher: "CryptoWhale",
    version: "1.8.0",
    license: "Monthly Pro",
    expiryDays: 48,
    socketStatus: "Connected :9402",
    status: "running",
    downloaded: true,
    downloadedVersion: "1.8.0",
    hasUpdate: false,
    icon: "✦",
  },
  {
    id: 3,
    name: "Shopee & Lazada Multi-Account Bot",
    publisher: "GrowthHacker",
    version: "3.1.0",
    license: "Lifetime Dev",
    expiryDays: null,
    folderSize: "85.4 MB (.encpkg)",
    status: "not-downloaded",
    downloaded: false,
    downloadSize: "85 MB",
    icon: "🛍",
  },
  {
    id: 4,
    name: "Browser Profile Fingerprint Manager",
    publisher: "StealthSec",
    version: "2.0.1",
    license: "Lifetime Tier 2",
    expiryDays: 298,
    resource: "18 MB · Direct API",
    status: "needs-update",
    downloaded: true,
    downloadedVersion: "2.0.0",
    hasUpdate: true,
    icon: "👁",
  },
  {
    id: 5,
    name: "Shopee & Lazada Multi-Account Bot",
    publisher: "GrowthHacker",
    version: "3.1.0",
    license: "Lifetime Dev",
    expiryDays: null,
    folderSize: "85.4 MB (.encpkg)",
    status: "not-downloaded",
    downloaded: false,
    downloadSize: "85 MB",
    icon: "🛍",
  },
  {
    id: 6,
    name: "Browser Profile Fingerprint Manager",
    publisher: "StealthSec",
    version: "2.0.1",
    license: "Lifetime Tier 2",
    expiryDays: 298,
    resource: "18 MB · Direct API",
    status: "needs-update",
    downloaded: true,
    downloadedVersion: "2.0.0",
    hasUpdate: true,
    icon: "👁",
  },
];

/* ── Tab filter ── */
const TABS = [
  { key: "all", label: "All" },
  { key: "downloaded", label: "Downloaded" },
  { key: "not-downloaded", label: "Wait Install" },
];

/* ── Page ── */
const HomePage = () => {
  const [tools] = useState(MOCK_TOOLS);
  const [activeTab, setActiveTab] = useState("all");
  const [search, setSearch] = useState("");
  const [runningTool, setRunningTool] = useState(null); // tool object when popup open

  /* Filter tools */
  const filtered = useMemo(() => {
    let list = tools;
    if (activeTab === "downloaded") {
      list = list.filter((t) => t.downloaded);
    } else if (activeTab === "not-downloaded") {
      list = list.filter((t) => !t.downloaded);
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.publisher.toLowerCase().includes(q)
      );
    }
    return list;
  }, [tools, activeTab, search]);

  const tabCounts = useMemo(
    () => ({
      all: tools.length,
      downloaded: tools.filter((t) => t.downloaded).length,
      "not-downloaded": tools.filter((t) => !t.downloaded).length,
    }),
    [tools]
  );

  const validLicenseCount = tools.filter(
    (t) => t.expiryDays === null || t.expiryDays > 0
  ).length;

  /* Actions */
  const checkLicense = (tool) => {
    // Replace with real license validation IPC call
    const isValid = tool.expiryDays === null || tool.expiryDays > 0;
    if (!isValid) {
      alert(`License for "${tool.name}" has expired.`);
    }
    return isValid;
  };

  const handleDownload = async (tool) => {
    if (!checkLicense(tool)) return;
    // TODO: window.electronAPI.tools.download(tool.id)
    console.log("Downloading", tool.name);
  };

  const handleRun = (tool) => {
    if (!checkLicense(tool)) return;
    setRunningTool(tool);
  };

  const handleStop = (tool) => {
    // TODO: window.electronAPI.tools.stop(tool.id)
    console.log("Stopping", tool.name);
  };

  const handleOpenInterface = (tool) => {
    // TODO: window.electronAPI.tools.openInterface(tool.id)
    console.log("Opening interface for", tool.name);
  };

  const handleConfirmRun = ({ devices, paramSets }) => {
    // TODO: window.electronAPI.tools.run({ toolId: runningTool.id, devices, paramSets })
    console.log("Running", runningTool?.name, { devices, paramSets });
    setRunningTool(null);
  };

  return (
    <AppLayout>
      <div className={styles.page}>
        {/* ── Page header ── */}
        <div className={styles.pageHeader}>
          <div className={styles.pageHeaderLeft}>
            <h1 className={styles.pageTitle}>
              Available Tools{" "}
              <span className={styles.pageTitleSub}>(Active Licenses)</span>
            </h1>
            <p className={styles.pageDesc}>
              List of automation tools with valid licenses activated on this
              device. Launch directly via a secure, isolated environment.
            </p>
          </div>
          <div className={styles.licenseCounter}>
            <FiShield size={13} />
            License{" "}
            <span className={styles.licenseCountVal}>
              {validLicenseCount}/{tools.length}
            </span>{" "}
            Valid
          </div>
        </div>

        {/* ── Toolbar ── */}
        <div className={styles.toolbar}>
          <div className={styles.tabs}>
            {TABS.map((tab) => (
              <button
                key={tab.key}
                className={`${styles.tab} ${activeTab === tab.key ? styles.tabActive : ""}`}
                onClick={() => setActiveTab(tab.key)}
              >
                {tab.label}
                <span className={styles.tabCount}>{tabCounts[tab.key]}</span>
              </button>
            ))}
          </div>

          <div className={styles.searchWrap}>
            <FiSearch size={13} className={styles.searchIcon} />
            <input
              className={styles.searchInput}
              placeholder="Search by name, author..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                className={styles.searchClear}
                onClick={() => setSearch("")}
                aria-label="Clear search"
              >
                ESC
              </button>
            )}
            {!search && <span className={styles.searchHint}>ESC</span>}
          </div>
        </div>

        {/* ── Tool grid ── */}
        {filtered.length === 0 ? (
          <div className={styles.empty}>
            <MdGridView size={36} opacity={0.3} />
            <p>No tools found</p>
          </div>
        ) : (
          <div className={styles.grid}>
            {filtered.map((tool) => (
              <ToolCard
                key={tool.id}
                tool={tool}
                onDownload={handleDownload}
                onRun={handleRun}
                onStop={handleStop}
                onOpenInterface={handleOpenInterface}
              />
            ))}
          </div>
        )}
      </div>

      {/* ── Run Tool popup ── */}
      {runningTool && (
        <ParameterInput
          tool={runningTool}
          onClose={() => setRunningTool(null)}
          onRun={handleConfirmRun}
        />
      )}
    </AppLayout>
  );
};

export default HomePage;
