import { Navigate } from "react-router-dom";
import { useAuthStore } from "@features/auth/store/authStore";
import { LibraryPage } from "../tools/HomePage";
import { usePrivateLibrary } from "../tools/product-library-store";
import { privateBetaAccess } from "./privateBeta.mjs";

export function PrivateLibraryPage() {
  const user = useAuthStore((state) => state.user);
  const library = usePrivateLibrary();
  if (!user) return null;
  if (!privateBetaAccess(user).library) return <Navigate to="/" replace />;
  return <LibraryPage beta library={library} />;
}
