import { createBrowserRouter } from "react-router-dom";
import LoginPage from "@features/auth/pages/LoginPage";
import ProfilePage from "@features/profile/pages/ProfilePage";
import HomePage from "@/features/tools/HomePage";
import ExpireTools from "@/features/tools/ExpireTools";
import UpdateRuntime from "@/features/runtime/UpdateRuntime";

export const router = createBrowserRouter([
  {
    path: "/login",
    element: <LoginPage />,
  },
  {
    path: "/",
    element: <HomePage />,
  },
  {
    path: "/profile",
    element: <ProfilePage />,
  },
  {
    path: "/expire-tools",
    element: <ExpireTools />,
  },
  {
    path: "/check-update",
    element: <UpdateRuntime />,
  }
]);
