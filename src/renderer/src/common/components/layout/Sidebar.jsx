import { NavLink, useNavigate } from "react-router-dom";
import {
  FiGrid,
  FiAlertCircle,
  FiRefreshCw,
  FiLogOut,
  FiShield,
  FiChevronsLeft,
  FiChevronsRight,
} from "react-icons/fi";
import { useAuthStore } from "@features/auth/store/authStore";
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
    to: "/expire-tools",
    icon: <FiAlertCircle size={15} />,
    label: "Expired License",
    badge: { text: "2", variant: "danger" },
  },
  {
    to: "/check-update",
    icon: <FiRefreshCw size={15} />,
    label: "Check for Runtime updates",
  },
];

const Sidebar = ({ collapsed = false, onCollapse }) => {
  const navigate = useNavigate();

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
          {collapsed ? (
            <FiChevronsRight size={14} />
          ) : (
            <BiMenu size={20} />
          )}
        </button>
      </div>

      {/* ── Nav ── */}
      <nav className={styles.nav} aria-label="Main navigation">
        {NAV_ITEMS.map(({ to, icon, label, badge, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            title={collapsed ? label : undefined}
            className={({ isActive }) =>
              `${styles.navItem} ${isActive ? styles.navItemActive : ""}`
            }
          >
            <span className={styles.navIcon}>{icon}</span>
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
