import { useEffect } from "react";
import { RouterProvider } from "react-router-dom";
import { router } from "./router";
import { useDeviceInventory } from "../features/tools/device-inventory.mjs";
import { usePrivateLibrary, useProductLibrary } from "../features/tools/product-library-store.js";
import { useProductRunStore } from "../features/tools/product-run-store.js";

function App() {
  useEffect(() => useProductLibrary.getState().connect(), []);
  useEffect(() => usePrivateLibrary.getState().connect(), []);
  useEffect(() => {
    if (import.meta.env.VITE_ENABLE_PRODUCT_RUN === "true") return useProductRunStore.getState().connect();
  }, []);
  useEffect(() => { void useDeviceInventory.getState().load(); }, []);
  return <RouterProvider router={router} />;
}

export default App;
