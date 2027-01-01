import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
  // Older Render environments may still define VITE_* provider secrets.
  // Expose only the public settings used by this app, including in dev mode.
  envPrefix: [
    "VITE_PULSE_2", "VITE_MUNICIPAL_ENABLED", "VITE_PULSE_RANKING", "VITE_PULSE_RANKING_APPROVAL",
    "VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY", "VITE_AUTO_SYNC",
    "VITE_LEGISCAN_ENABLED", "VITE_OPENSTATES_ENABLED",
    "VITE_LEGIS_GA_LEGISCAN_SESSION_ID", "VITE_LEGIS_GA_SESSION_ID",
    "VITE_BASE44_APP_ID", "VITE_BASE44_FUNCTIONS_VERSION", "VITE_BASE44_APP_BASE_URL",
  ],
  // Preserve an existing Open States integration with a boolean only.
  define: process.env.RENDER === "true" && process.env.VITE_OPENSTATES_ENABLED === undefined
    && (process.env.OPENSTATES_API_KEY ?? process.env.VITE_OPENSTATES_API_KEY)
      ? { "import.meta.env.VITE_OPENSTATES_ENABLED": JSON.stringify("true") }
      : {},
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
