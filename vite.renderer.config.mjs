import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src/renderer/src"),
      "@lib": path.resolve(__dirname, "src/renderer/src/lib"),
      "@features": path.resolve(__dirname, "src/renderer/src/features"),
      "@api": path.resolve(__dirname, "src/renderer/src/common/api"),
      "@components": path.resolve(__dirname, "src/renderer/src/common/components"),
    },
  },
});
