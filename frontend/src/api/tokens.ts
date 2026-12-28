/* Where the tokens live. The access token stays in memory only. The refresh token goes to sessionStorage so a page
   reload (a tablet waking up) can renew the session; it dies with the tab, and logout revokes it on the server.
   shortcut: sessionStorage is readable by any script on the page; move the refresh token to an httpOnly cookie
   when the backend can set one (same host behind the ingress). */

import type { TokenPair } from "./schema";

const REFRESH_KEY = "skillsense.refresh";

let access: string | null = null;
let accessExpiresAt = 0;

const storage = (): Storage | null => {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null; // storage blocked (private mode): the session then lasts until reload
  }
};

export const accessToken = (): string | null => access;
export const refreshTokenValue = (): string | null => storage()?.getItem(REFRESH_KEY) ?? null;
export const hasSession = (): boolean => !!access || !!refreshTokenValue();

export function saveTokens(t: TokenPair): void {
  access = t.access_token;
  // Renew a little early so a request does not leave with a token that expires on the way.
  accessExpiresAt = Date.now() + Math.max(0, t.expires_in - 30) * 1000;
  storage()?.setItem(REFRESH_KEY, t.refresh_token);
}

export function clearTokens(): void {
  access = null;
  accessExpiresAt = 0;
  storage()?.removeItem(REFRESH_KEY);
}

/** True when the access token is missing or about to expire. */
export const accessStale = (): boolean => !access || Date.now() >= accessExpiresAt;
