import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

export default defineConfig(({ mode }) => {
  // `vite --mode api` (npm run dev:api) runs the UI against the backend; the default stays the in-browser data.
  if (mode === "api") process.env.VITE_DATA_MODE ??= "api";
  const dataMode = process.env.VITE_DATA_MODE ?? loadEnv(mode, process.cwd(), "VITE_").VITE_DATA_MODE;
  return {
    plugins: [react(), tailwindcss()],
    // Seed (demo) data exists only in local mode; the api build folds `__LOCAL_DATA__` to false and drops it.
    define: { __LOCAL_DATA__: JSON.stringify(dataMode !== "api") },
    resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
    // Dev only: /api goes to the backend (API_PROXY, default the local uvicorn). In the cluster the ingress does this.
    server: { proxy: { "/api": process.env.API_PROXY ?? "http://127.0.0.1:8000" } },
  };
});
