import { createHashRouter } from "react-router-dom";
import LoginPage from "@features/auth/pages/LoginPage";
import ProfilePage from "@features/profile/pages/ProfilePage";
import HomePage from "@/features/tools/HomePage";
import ExpireTools from "@/features/tools/ExpireTools";
import UpdateRuntime from "@/features/runtime/UpdateRuntime";
import AppLayout from "@/common/components/layout/AppLayout";

export const router = createHashRouter([
  {
    path: "/login",
    element: <LoginPage />,
  },
  {
    // AppLayout mount một lần duy nhất, không bị destroy khi navigate
    element: <AppLayout />,
    children: [
      { path: "/", element: <HomePage /> },
      { path: "/profile", element: <ProfilePage /> },
      { path: "/expire-tools", element: <ExpireTools /> },
      { path: "/check-update", element: <UpdateRuntime /> },
    ],
  },
]);
