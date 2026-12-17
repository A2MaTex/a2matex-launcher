import { NavLink, useNavigate } from "react-router-dom";
import {
  FiGrid,
  FiAlertCircle,
  FiRefreshCw,
  FiLogOut,
  FiLock,
  FiMail,
  FiChevronsLeft,
  FiChevronsRight,
} from "react-icons/fi";
import { authApi } from "@features/auth/api/authApi";
import styles from "./Sidebar.module.css";
import { BiMenu } from "react-icons/bi";

const NAV_ITEMS = [
  {
    to: "/",
    icon: <FiGrid size={15} />,
    label: "Product Library",
    end: true,
  },
  {
    to: "/private-library",
    icon: <FiLock size={15} />,
    label: "Private Library",
    accessKey: "library",
  },
  {
    to: "/invitations",
    icon: <FiMail size={15} />,
    label: "Invitations",
    accessKey: "invitations",
  },
  {
    to: "/expire-tools",
    icon: <FiAlertCircle size={15} />,
    label: "Expired License",
  },
  {
    to: "/check-update",
    icon: <FiRefreshCw size={15} />,
    label: "Check for Runtime updates",
  },
];

const Sidebar = ({ collapsed = false, onCollapse, access, pendingCount }) => {
  const navigate = useNavigate();
  const items = NAV_ITEMS.filter(
    ({ accessKey }) => !accessKey || access[accessKey],
  ).map((item) =>
    item.accessKey === "invitations" && pendingCount > 0
      ? { ...item, badge: { text: pendingCount } }
      : item,
  );

  const handleSignOut = async () => {
    try {
      await authApi.logout();
    } catch (error) {
      console.error(error);
    }
    navigate("/login");
  };

  return (
    <aside
      className={`${styles.sidebar} ${collapsed ? styles.sidebarCollapsed : ""}`}
    >
      {/* ── Brand ── */}
      <div className={styles.brand}>
        {!collapsed && (
          <div className={styles.brandMeta}>
            <span className={styles.brandSub}>CLIENT LAUNCHER</span>
            <span className={styles.brandName}>A2MaTeX</span>
          </div>
        )}
        <button
          type="button"
          className={styles.collapseBtn}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={() => onCollapse?.(!collapsed)}
        >
          {collapsed ? <FiChevronsRight size={14} /> : <BiMenu size={20} />}
        </button>
      </div>

      {/* ── Nav ── */}
      <nav className={styles.nav} aria-label="Main navigation">
        {items.map(({ to, icon, label, badge, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            title={
              collapsed
                ? badge
                  ? label + " (" + badge.text + ")"
                  : label
                : undefined
            }
            aria-label={collapsed ? label : undefined}
            className={({ isActive }) =>
              `${styles.navItem} ${isActive ? styles.navItemActive : ""}`
            }
          >
            <span className={styles.navIcon}>{icon}</span>
            {collapsed && to === "/invitations" && badge && (
              <span className={styles.pendingDot} aria-hidden="true" />
            )}
            {!collapsed && (
              <>
                <span className={styles.navLabel}>{label}</span>
                {badge && (
                  <span
                    className={`${styles.badge} ${
                      badge.variant === "danger"
                        ? styles.badgeDanger
                        : styles.badgeLive
                    }`}
                  >
                    {badge.text}
                  </span>
                )}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      {/* ── Footer ── */}
      <div className={styles.footer}>
        <button
          type="button"
          className={styles.signOutBtn}
          onClick={handleSignOut}
          title={collapsed ? "Sign out" : undefined}
        >
          <FiLogOut size={14} />
          {!collapsed && "Sign out"}
        </button>
      </div>
    </aside>
  );
};

export default Sidebar;
