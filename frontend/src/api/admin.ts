/* Developer admin API (#/admin), built to the wave 4 contract: everything under /api/v1/admin.
   A platform admin is not an app_user and not plant-scoped, so this client keeps its own tokens and never touches the
   staff session (tokens.ts). The access token stays in memory; the refresh token sits in sessionStorage, so a reload
   of the admin tab stays signed in and closing the tab ends it. Errors are the same ApiError (problem+json) as the
   rest of the app; a 409 on delete carries the reason in its detail. */

import { call, isApiError } from "./client";

/* ---------- Types (by hand, from the contract in docs/build/wave4-admin-brief.md) ---------- */

export type AdminTokens = { access_token: string; refresh_token: string; expires_in: number };
export type AdminMe = { id: string; login: string; name: string };

export type AdminPlant = { id: string; code: string; name: string; location: string; hr_id?: number | null };
export type AdminPlantInput = { code: string; name: string; location: string; hr_id?: number };
/** Stations training codes of a plant: in use, stored (null = settings default), and the settings default. */
export type StationSettings = { maru_code: string; ojt_code: string; maru_code_stored: string | null; ojt_code_stored: string | null; maru_code_default: string; ojt_code_default: string };
export type StationSettingsInput = { maru_code: string | null; ojt_code: string | null };

export const VERTICALS = ["Production", "QA"] as const;
export type Vertical = (typeof VERTICALS)[number];
export type AdminShop = { id: string; plant_id?: string; code: string; name: string; group_name: string; vertical: Vertical; short_name: string; hr_id?: number | null };
export type AdminShopInput = { code: string; name: string; group_name: string; vertical: Vertical; short_name: string; hr_id?: number };

export type AdminRole = { id: string; code: string; name: string; scope?: string };
export type AdminUserRole = { id?: string; role_id: string; shop_id?: string | null; role_name?: string; role_code?: string; shop_code?: string | null };
export type AdminUser = {
  id: string;
  plant_id?: string;
  login: string;
  name: string;
  title: string;
  employee_no?: string | null;
  is_active: boolean;
  last_login_at?: string | null;
  roles?: AdminUserRole[];
};
export type AdminUserInput = { login: string; name: string; title: string; employee_no?: string; password: string; roles: { role_id: string; shop_id?: string }[] };
/** `password` resets the password. */
export type AdminUserPatch = { name?: string; title?: string; is_active?: boolean; password?: string };

export type HrImportResult = { created: number; updated: number; skipped: number; left?: number; errors: { row: number; message: string }[] };

export type StationWarning = string | { check_key?: string; level?: string; text?: string; message?: string };
export type StationPreview = { import_id: string; shop_id?: string; status?: string; stations: number | unknown[]; seats: number | unknown[]; files?: string[]; warnings: StationWarning[] };
export type StationApplyResult = { import_id?: string; status?: string; counts?: Record<string, number> };
/** Station files of one shop. `file` is the area master (required); the role master fills the supervisor and incharge sheets. */
export type StationFiles = { shop_id: string; file: File; deployment?: File; skill?: File; supervisor?: File };

export const FORMATS = ["Classroom", "E-learning", "On the floor", "Practical", "Drill", "Workshop"] as const;
export type CatalogueFormat = (typeof FORMATS)[number];
export type AdminCatalogue = { id: string; code: string; name: string; format: CatalogueFormat; hours: number; subtopics: string[] };
export type AdminCatalogueInput = { code: string; name: string; format: CatalogueFormat; hours: number; subtopics: string[] };

/* ---------- Tokens ---------- */

const REFRESH_KEY = "skillsense.admin.refresh";
let access: string | null = null;
let accessExpiresAt = 0;

const store = (): Storage | null => {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
};
const refreshToken = (): string | null => store()?.getItem(REFRESH_KEY) ?? null;
const keep = (t: AdminTokens) => {
  access = t.access_token;
  accessExpiresAt = Date.now() + Math.max(0, t.expires_in - 30) * 1000;
  if (t.refresh_token) store()?.setItem(REFRESH_KEY, t.refresh_token);
};
const drop = () => {
  access = null;
  accessExpiresAt = 0;
  store()?.removeItem(REFRESH_KEY);
};
/** True when this tab holds an admin session that may still be renewed. */
export const hasAdminSession = (): boolean => !!access || !!refreshToken();

let lost: (() => void) | null = null;
/** Called when the refresh token is refused too: the admin has to sign in again. */
export const onAdminSessionLost = (fn: () => void): void => {
  lost = fn;
};

let refreshing: Promise<boolean> | null = null;
function refresh(): Promise<boolean> {
  if (refreshing) return refreshing;
  const rt = refreshToken();
  if (!rt) return Promise.resolve(false);
  refreshing = call<AdminTokens>("POST", "/admin/auth/refresh", { auth: false, body: { refresh_token: rt } })
    .then((t) => {
      keep(t);
      return true;
    })
    .catch((e: unknown) => {
      if (isApiError(e) && e.status === 401) drop(); // a network error or 5xx keeps the token for a later try
      return false;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

type Spec = { body?: unknown; form?: boolean };

/** One admin request: bearer token, one renewal on 401, then the sign-in screen. */
async function adminCall<T>(method: string, path: string, spec: Spec = {}): Promise<T> {
  const send = () => call<T>(method, `/admin${path}`, { ...spec, auth: false, headers: access ? { Authorization: `Bearer ${access}` } : undefined });
  if ((!access || Date.now() >= accessExpiresAt) && refreshToken()) await refresh();
  try {
    return await send();
  } catch (e) {
    if (!(isApiError(e) && e.status === 401)) throw e;
    if (await refresh()) {
      try {
        return await send();
      } catch (e2) {
        if (isApiError(e2) && e2.status === 401) {
          drop();
          lost?.();
        }
        throw e2;
      }
    }
    drop();
    lost?.();
    throw e;
  }
}

/** A list answer, whether the server sends a plain array or a page ({data: [...]}). */
const rows = <T>(r: T[] | { data: T[] } | null | undefined): T[] => (Array.isArray(r) ? r : r?.data ?? []);
const e = encodeURIComponent;
const P = (plantId: string) => `/plants/${e(plantId)}`;

/* ---------- Auth ---------- */

/** Rejects with ApiError (401 wrong login or password, 429 rate limited). */
export async function adminLogin(login: string, password: string): Promise<AdminMe> {
  keep(await call<AdminTokens>("POST", "/admin/auth/login", { auth: false, body: { login, password } }));
  return adminMe();
}

/** Renews the session after a reload; null when there is none. */
export async function adminResume(): Promise<AdminMe | null> {
  if (!refreshToken() && !access) return null;
  try {
    return await adminMe();
  } catch {
    return null;
  }
}

export async function adminLogout(): Promise<void> {
  const rt = refreshToken();
  try {
    if (rt) await call<void>("POST", "/admin/auth/logout", { auth: false, body: { refresh_token: rt } });
  } catch {
    /* the token expires on its own */
  }
  drop();
}

export const adminMe = (): Promise<AdminMe> => adminCall<AdminMe>("GET", "/me");

/* ---------- Plants ---------- */

export const listPlants = async (): Promise<AdminPlant[]> => rows(await adminCall<AdminPlant[] | { data: AdminPlant[] }>("GET", "/plants"));
export const createPlant = (body: AdminPlantInput): Promise<AdminPlant> => adminCall("POST", "/plants", { body });
export const updatePlant = (plantId: string, body: Partial<AdminPlantInput>): Promise<AdminPlant> => adminCall("PATCH", P(plantId), { body });
/** 409 when anything references the plant. */
export const deletePlant = (plantId: string): Promise<void> => adminCall("DELETE", P(plantId));
/** The only place the Stations training codes are set (per plant). null = back to the settings default. */
export const getStationSettings = (plantId: string): Promise<StationSettings> => adminCall("GET", `${P(plantId)}/station-settings`);
export const setStationSettings = (plantId: string, body: StationSettingsInput): Promise<StationSettings> => adminCall("PUT", `${P(plantId)}/station-settings`, { body });

/* ---------- Shops ---------- */

export const listShops = async (plantId: string): Promise<AdminShop[]> => rows(await adminCall<AdminShop[] | { data: AdminShop[] }>("GET", `${P(plantId)}/shops`));
export const createShop = (plantId: string, body: AdminShopInput): Promise<AdminShop> => adminCall("POST", `${P(plantId)}/shops`, { body });
export const updateShop = (plantId: string, shopId: string, body: Partial<AdminShopInput>): Promise<AdminShop> => adminCall("PATCH", `${P(plantId)}/shops/${e(shopId)}`, { body });
/** 409 when anything references the shop. */
export const deleteShop = (plantId: string, shopId: string): Promise<void> => adminCall("DELETE", `${P(plantId)}/shops/${e(shopId)}`);

/* ---------- Staff sign-in accounts ---------- */

export const listUsers = async (plantId: string): Promise<AdminUser[]> => rows(await adminCall<AdminUser[] | { data: AdminUser[] }>("GET", `${P(plantId)}/users`));
export const createUser = (plantId: string, body: AdminUserInput): Promise<AdminUser> => adminCall("POST", `${P(plantId)}/users`, { body });
export const updateUser = (plantId: string, userId: string, body: AdminUserPatch): Promise<AdminUser> => adminCall("PATCH", `${P(plantId)}/users/${e(userId)}`, { body });
export const deleteUser = (plantId: string, userId: string): Promise<void> => adminCall("DELETE", `${P(plantId)}/users/${e(userId)}`);
export const removeUserRole = (plantId: string, userId: string, userRoleId: string): Promise<void> => adminCall("DELETE", `${P(plantId)}/users/${e(userId)}/roles/${e(userRoleId)}`);
export type RoleNode = { id: string; code: string; name: string; scope: string; parent_id: string | null; switches: string[]; people: number; full_access: boolean };
export type RoleTree = { roles: RoleNode[]; screens: { key: string; label: string }[]; functions: { key: string; screen: string; label: string }[] };
export type RoleInput = { name?: string; scope?: string; parent_id?: string | null };
export const roleTree = (plantId: string): Promise<RoleTree> => adminCall("GET", `${P(plantId)}/role-tree`);
export const createRole = (plantId: string, body: RoleInput): Promise<RoleNode> => adminCall("POST", `${P(plantId)}/roles`, { body });
export const updateRole = (plantId: string, roleId: string, body: RoleInput): Promise<RoleNode> => adminCall("PATCH", `${P(plantId)}/roles/${e(roleId)}`, { body });
export const setRoleSwitches = (plantId: string, roleId: string, switches: string[]): Promise<RoleNode> => adminCall("PUT", `${P(plantId)}/roles/${e(roleId)}/switches`, { body: { switches } });
export const deleteRole = (plantId: string, roleId: string): Promise<void> => adminCall("DELETE", `${P(plantId)}/roles/${e(roleId)}`);
export type AdminReward = { id: string; code: string; name: string; kind: "Level" | "Badge" | "Certificate"; order: number };
export const listRewards = async (plantId: string): Promise<AdminReward[]> => rows(await adminCall<{ data: AdminReward[] }>("GET", `${P(plantId)}/rewards`));
export const createReward = (plantId: string, body: Partial<AdminReward>): Promise<AdminReward> => adminCall("POST", `${P(plantId)}/rewards`, { body });
export const updateReward = (plantId: string, id: string, body: Partial<AdminReward>): Promise<AdminReward> => adminCall("PATCH", `${P(plantId)}/rewards/${e(id)}`, { body });
export const deleteReward = (plantId: string, id: string): Promise<void> => adminCall("DELETE", `${P(plantId)}/rewards/${e(id)}`);
export const listRoles = async (plantId: string): Promise<AdminRole[]> => rows(await adminCall<AdminRole[] | { data: AdminRole[] }>("GET", `${P(plantId)}/roles`));

/* ---------- Employees: full HR load from a CSV (same code as the HR sync job) ---------- */

export const uploadHrCsv = (plantId: string, file: File): Promise<HrImportResult> => adminCall("POST", `${P(plantId)}/hr-imports`, { body: { file }, form: true });

/* ---------- Stations and seats from the area master files ---------- */

export const uploadStationFiles = (plantId: string, files: StationFiles): Promise<StationPreview> => adminCall("POST", `${P(plantId)}/station-imports`, { body: files, form: true });
/** Loads a checked import. `accept` lists the warning keys the admin saw before pressing Apply. */
export const applyStationFiles = (plantId: string, importId: string, accept: string[] = []): Promise<StationApplyResult> =>
  adminCall("POST", `${P(plantId)}/station-imports/${e(importId)}/apply`, { body: { accept_check_keys: accept } });

/* ---------- Training catalogue ---------- */

export const listCatalogue = async (plantId: string): Promise<AdminCatalogue[]> => rows(await adminCall<AdminCatalogue[] | { data: AdminCatalogue[] }>("GET", `${P(plantId)}/catalogue`));
export const createCatalogue = (plantId: string, body: AdminCatalogueInput): Promise<AdminCatalogue> => adminCall("POST", `${P(plantId)}/catalogue`, { body });
export const updateCatalogue = (plantId: string, id: string, body: Partial<AdminCatalogueInput>): Promise<AdminCatalogue> => adminCall("PATCH", `${P(plantId)}/catalogue/${e(id)}`, { body });
export const deleteCatalogue = (plantId: string, id: string): Promise<void> => adminCall("DELETE", `${P(plantId)}/catalogue/${e(id)}`);
