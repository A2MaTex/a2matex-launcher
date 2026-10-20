import { useEffect, useState } from "react";
import { useAuthStore } from "@features/auth/store/authStore";
import { userApi } from "@api/user/userApi";
import Header from "@/common/components/layout/Header";
import Sidebar from "@/common/components/layout/Sidebar";
import styles from "./AppLayout.module.css";
import { useNavigate } from "react-router-dom";

const AppLayout = ({ children }) => {
  const [user, setUser] = useState(useAuthStore.getState().user);
  const [collapsed, setCollapsed] = useState(false);

  const navigate = useNavigate();

  const loadUserProfile = async () => {
    if (!user) {
      try {
        setUser(await userApi.getMyProfile());
      } catch (error) {
        navigate("/login");
      }
    }
  };

  useEffect(() => {
    loadUserProfile();
  }, []);

  return (
    <div className={styles.layout}>
      <Header user={user} />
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
        <main className={styles.main}>{children}</main>
      </div>
    </div>
  );
};

export default AppLayout;
