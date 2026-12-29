/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "local" (default): the in-browser prototype data. "api": every store slice loads from and writes to the backend. */
  readonly VITE_DATA_MODE?: "local" | "api";
  /** Base of the REST API, default "/api/v1" (the ingress routes /api to the backend; Vite proxies it in dev). */
  readonly VITE_API_BASE?: string;
  /** Plant uuid a trainee tablet signs in to when the address has no ?plant= and the device has none saved. */
  readonly VITE_PLANT_ID?: string;
  /** Training codes the Stations screens use (MSIL control numbers); defaults AS1-TE-022 and TR-031. */
  readonly VITE_STATION_MARU_CODE?: string;
  readonly VITE_STATION_OJT_CODE?: string;
}

/** true in a local-mode build (prototype seed data in the browser), false in the api build. Set by vite.config.ts
    `define`, so the api build drops every seed block guarded by it (dead code) and the bundle carries no demo data. */
declare const __LOCAL_DATA__: boolean;

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
