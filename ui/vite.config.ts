import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev proxy to the gridedit backend. 127.0.0.1 (NOT localhost): on Windows
// localhost resolves to ::1 first, which uvicorn (IPv4-only) refuses.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5180,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8010",
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ""),
      },
    },
  },
});
