import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
  // Older Render environments may still define VITE_* provider secrets.
  // Expose only the public settings used by this app, including in dev mode.
  envPrefix: [
    "VITE_PULSE_2", "VITE_MUNICIPAL_ENABLED", "VITE_PULSE_RANKING", "VITE_PULSE_RANKING_APPROVAL",
    "VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY", "VITE_GEORGIA_AUTO_SYNC",
    "VITE_PULSE_SESSION_ID", "VITE_LEGIS_GA_SESSION_ID",
    "VITE_BASE44_APP_ID", "VITE_BASE44_FUNCTIONS_VERSION", "VITE_BASE44_APP_BASE_URL",
  ],
  logLevel: "info", // Suppress warnings, only show errors
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: process.env.PORT || 4000,
    proxy: { "/api/civic": "http://127.0.0.1:4001", "/api/providers": "http://127.0.0.1:4001", "/api/legivo": "http://127.0.0.1:4001" },
  },
  resolve: {
    alias: {
      "@": "/src",
    },
  },
});
