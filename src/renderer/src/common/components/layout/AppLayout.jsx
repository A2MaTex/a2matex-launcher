import { useEffect, useState } from "react";
import { Outlet, useNavigate } from "react-router-dom";
import { useAuthStore } from "@features/auth/store/authStore";
import { userApi } from "@api/user/userApi";
import Header from "@/common/components/layout/Header";
import Sidebar from "@/common/components/layout/Sidebar";
import styles from "./AppLayout.module.css";

const AppLayout = () => {
  const user = useAuthStore((s) => s.user);
  const avatar = useAuthStore((s) => s.avatarBlob);
  const [collapsed, setCollapsed] = useState(false);
  const [loaded, setLoaded] = useState(!!user);

  const navigate = useNavigate();

  useEffect(() => {
    if (loaded) return;
    userApi.getMyProfile()
      .then(() => setLoaded(true))
      .catch(() => navigate("/login"));
  }, []);

  return (
    <div className={styles.layout}>
      <Header user={user} avatar={avatar} />
      <div
        className={styles.body}
        data-collapsed={collapsed ? "true" : "false"}
        style={
          !!user
            ? { "--sidebar-w": collapsed ? "60px" : "280px" }
            : { "--sidebar-w": "0" }
        }
      >
        {!!user && (
          <Sidebar
            user={user}
            collapsed={collapsed}
            onCollapse={setCollapsed}
          />
        )}
        <main className={styles.main}>
          <Outlet />
        </main>
      </div>
    </div>
  );
};

export default AppLayout;
