/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_PULSE_2?: string;
  readonly VITE_MUNICIPAL_ENABLED?: string;
  readonly VITE_LEGISCAN_ENABLED?: string;
  readonly VITE_LEGIS_GA_LEGISCAN_SESSION_ID?: string;
  readonly VITE_LEGIS_GA_SESSION_ID?: string;
  readonly VITE_OPENSTATES_ENABLED?: string;
  readonly VITE_AUTO_SYNC?: string;
  readonly VITE_APP_ID?: string;
  readonly VITE_APP_BASE_URL?: string;
  readonly VITE_FUNCTIONS_VERSION?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
