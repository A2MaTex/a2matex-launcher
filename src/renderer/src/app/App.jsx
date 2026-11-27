import { useEffect } from "react";
import { RouterProvider } from "react-router-dom";
import { router } from "./router";
import { useProductLibrary } from "../features/tools/product-library-store.js";

function App() {
  useEffect(() => useProductLibrary.getState().connect(), []);
  return <RouterProvider router={router} />;
}

export default App;
