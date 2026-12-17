import { createHashRouter } from "react-router-dom";
import LoginPage from "@features/auth/pages/LoginPage";
import ProfilePage from "@features/profile/pages/ProfilePage";
import HomePage from "@/features/tools/HomePage";
import ExpireTools from "@/features/tools/ExpireTools";
import UpdateRuntime from "@/features/runtime/UpdateRuntime";
import AppLayout from "@/common/components/layout/AppLayout";
import { PrivateLibraryPage } from "@features/private-beta/PrivateBetaPages";

export const router = createHashRouter([
  {
    path: "/login",
    element: <LoginPage />,
  },
  {
    element: <AppLayout />,
    children: [
      { path: "/", element: <HomePage /> },
      { path: "/private-library", element: <PrivateLibraryPage /> },
      { path: "/invitations", lazy: () => import("@features/invitations/InvitationsPage") },
      { path: "/profile", element: <ProfilePage /> },
      { path: "/expire-tools", element: <ExpireTools /> },
      { path: "/check-update", element: <UpdateRuntime /> },
    ],
  },
]);
