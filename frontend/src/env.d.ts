/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "local" (default): the in-browser prototype data. "api": every store slice loads from and writes to the backend. */
  readonly VITE_DATA_MODE?: "local" | "api";
  /** Base of the REST API, default "/api/v1" (the ingress routes /api to the backend; Vite proxies it in dev). */
  readonly VITE_API_BASE?: string;
  /** Plant uuid a trainee tablet signs in to when the address has no ?plant= and the device has none saved. */
  readonly VITE_PLANT_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
