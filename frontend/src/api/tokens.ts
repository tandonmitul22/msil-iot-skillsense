/* Where the tokens live. The access token stays in memory only. The refresh token is an httpOnly, SameSite=Strict
   cookie (ss_refresh, path /api/v1/auth) that the backend sets and the page cannot read (W2-8). sessionStorage keeps
   only a "signed in" flag, so a page reload (a tablet waking up) knows to try a refresh; it dies with the tab. */

import type { TokenPair } from "./schema";

const SESSION_KEY = "skillsense.session";
const OLD_REFRESH_KEY = "skillsense.refresh"; // wave 2 stored the token itself here; removed on the next write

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
/** True when this tab signed in (the refresh cookie may still be valid), or holds an access token. */
export const hasSession = (): boolean => !!access || storage()?.getItem(SESSION_KEY) === "1";

export function saveTokens(t: TokenPair): void {
  access = t.access_token;
  // Renew a little early so a request does not leave with a token that expires on the way.
  accessExpiresAt = Date.now() + Math.max(0, t.expires_in - 30) * 1000;
  storage()?.setItem(SESSION_KEY, "1");
  storage()?.removeItem(OLD_REFRESH_KEY);
}

export function clearTokens(): void {
  access = null;
  accessExpiresAt = 0;
  storage()?.removeItem(SESSION_KEY);
  storage()?.removeItem(OLD_REFRESH_KEY);
}

/** True when the access token is missing or about to expire. */
export const accessStale = (): boolean => !access || Date.now() >= accessExpiresAt;
