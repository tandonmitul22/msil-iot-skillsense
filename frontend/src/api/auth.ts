/* Sign-in state (api mode). Local mode starts signed in as the prototype persona and never calls the server. */

import { create } from "zustand";
import { ApiError, onSessionLost, refreshSession } from "./client";
import * as api from "./endpoints";
import { isApi } from "./mode";
import type { Me } from "./schema";
import { clearTokens, hasSession, saveTokens } from "./tokens";

export type AuthStatus = "checking" | "signed-out" | "signed-in";
type AuthState = { status: AuthStatus; me: Me | null; plantId: string | null };

export const useAuth = create<AuthState>(() => ({ status: isApi() ? "checking" : "signed-in", me: null, plantId: null }));

const PLANT_KEY = "skillsense.plant";
const remembered = (): string | null => {
  try {
    return localStorage.getItem(PLANT_KEY);
  } catch {
    return null;
  }
};

/** Plant a trainee tablet signs in to: the address (?plant=), the last plant used on this device, or the build's default. */
export const devicePlantId = (): string | null =>
  new URLSearchParams(window.location.search).get("plant") ?? remembered() ?? import.meta.env.VITE_PLANT_ID ?? null;

/** A trainee sign-in (role self only): it reaches its test and nothing else. */
export const isTraineeMe = (me: Me | null): boolean => !!me && me.shops.length > 0 && me.shops.every((s) => s.role_codes.length === 1 && s.role_codes[0] === "self");

/* The person signed in before the session was lost. Another person signing in on the same tab gets a clean reload,
   so none of the stores keep the earlier person's data. */
let lastUserId: string | null = null;

/** Plant uuid of the signed-in user, for every /plants/{plant_id} path. Throws 401 when nobody is signed in. */
export function plantId(): string {
  const p = useAuth.getState().plantId;
  if (!p) throw new ApiError({ type: "https://skillsense.local/problems/unauthorized", title: "Not signed in", status: 401 });
  return p;
}

async function afterTokens(): Promise<void> {
  const me = await api.getMe();
  const saved = remembered();
  const plant = me.plant_ids.includes(saved ?? "") ? saved! : me.user.plant_id ?? me.plant_ids[0] ?? null;
  if (plant) {
    try {
      localStorage.setItem(PLANT_KEY, plant);
    } catch {
      /* storage blocked: the tablet asks for the plant next time */
    }
  }
  if (lastUserId && lastUserId !== me.user.id) {
    window.location.reload();
    return;
  }
  lastUserId = me.user.id;
  useAuth.setState({ status: "signed-in", me, plantId: plant });
}

/** Staff sign in with login and password. Rejects with ApiError (401 wrong credentials, 429 rate limited). */
export async function signIn(login: string, password: string): Promise<void> {
  saveTokens(await api.login({ login, password }));
  await afterTokens();
}

/** Ask the server to send a one-time code to a trainee (same answer whether or not the employee exists).
    No plant known on the tablet: the server uses the install's plant (one plant per install). */
export const requestOtp = (plant_id: string | null, emp_no: string): Promise<void> =>
  api.requestEmployeeOtp({ ...(plant_id ? { plant_id } : {}), emp_no });

/** Trainee sign in on a tablet with a 6-digit code (from the trainer's Test monitor) or the exam session's QR join token. */
export async function signInEmployee(plant_id: string | null, emp_no: string, proof: { otp: string } | { qr_token: string }): Promise<void> {
  saveTokens(await api.employeeLogin({ ...(plant_id ? { plant_id } : {}), emp_no, ...proof }));
  await afterTokens();
}

/** On start: renew the session from the refresh cookie, if this tab signed in before. */
export async function resumeSession(): Promise<void> {
  if (!isApi()) return;
  if (!hasSession() || !(await refreshSession())) {
    useAuth.setState({ status: "signed-out", me: null, plantId: null });
    return;
  }
  try {
    await afterTokens();
  } catch {
    useAuth.setState({ status: "signed-out", me: null, plantId: null });
  }
}

/** Revoke the refresh token and start clean: the reload drops every store, so no data stays for the next person. */
export async function signOut(): Promise<void> {
  try {
    if (hasSession()) await api.logout(); // the server revokes the cookie's token and clears the cookie
  } catch {
    /* the cookie expires on its own (12 h) */
  }
  clearTokens();
  window.location.reload();
}

onSessionLost(() => useAuth.setState({ status: "signed-out", me: null }));
