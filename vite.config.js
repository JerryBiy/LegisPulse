import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
  logLevel: "info", // Suppress warnings, only show errors
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: process.env.PORT || 4000,
    proxy: { "/api/providers": "http://127.0.0.1:4001" },
  },
  resolve: {
    alias: {
      "@": "/src",
    },
  },
});
