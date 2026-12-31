/* The one fetch wrapper every endpoint function goes through (endpoints.ts).
   - Bearer token on every call except the public auth ones; a 401 renews the token once (single flight) and retries.
   - Errors come back as ApiError carrying the RFC 9457 problem body (application/problem+json).
   - ETags of versioned documents are remembered per document, so a draft write can send If-Match.
   - Idempotency-Key and If-Match go in CallOptions; see idempotency.ts for a key that survives a retry. */

import { API_BASE, API_ROOT } from "./mode";
import type { Page, Problem } from "./schema";
import { accessStale, accessToken, clearTokens, hasSession, saveTokens } from "./tokens";

export type CallOptions = {
  signal?: AbortSignal;
  /** ETag from the last read of the document (versioned draft writes). */
  ifMatch?: string;
  /** uuid, required by exam answer save and submit. */
  idempotencyKey?: string;
  headers?: Record<string, string>;
};

type CallSpec = CallOptions & {
  body?: unknown;
  query?: object;
  /** multipart/form-data body (file uploads). */
  form?: boolean;
  /** Binary response (photo, slide file). */
  blob?: boolean;
  /** Path sits at the host root (/healthz, /readyz), not under /api/v1. */
  root?: boolean;
  /** false for the public sign-in calls. */
  auth?: boolean;
};

export type ProblemCode = NonNullable<Problem["code"]> | "network" | "unknown";

const PROBLEM_BASE = "https://skillsense.local/problems/";

/** A failed call. `problem` is the server's problem+json body, or one made up for a network failure. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ProblemCode;
  readonly problem: Problem;
  constructor(problem: Problem) {
    super(problem.detail || problem.title);
    this.name = "ApiError";
    this.problem = problem;
    this.status = problem.status;
    this.code = (problem.code ?? (problem.type.startsWith(PROBLEM_BASE) ? problem.type.slice(PROBLEM_BASE.length) : "unknown")) as ProblemCode;
  }
  /** Field messages of a validation-failed answer, keyed by JSON pointer. */
  get fieldErrors(): Record<string, string> {
    return Object.fromEntries((this.problem.errors ?? []).map((x) => [x.field, x.message]));
  }
}
export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;

/** Text to show a person for any error thrown by a call. */
export const errorText = (e: unknown): string => {
  if (isApiError(e)) {
    if (e.code === "network") return "No connection to the server. Check the network and try again.";
    const first = e.problem.errors?.[0];
    return first ? `${e.problem.detail ?? e.problem.title}: ${first.message}` : e.problem.detail ?? e.problem.title;
  }
  return e instanceof Error ? e.message : String(e);
};

/* ---------- ETags of versioned documents ---------- */

const etags = new Map<string, string>();
// /plants/{p}/trainings/{id}/draft and /plants/{p}/trainings/{id} share one tag: the document's.
const docKey = (path: string) => /^\/plants\/[^/]+\/(trainings|pathways|papers|assessments)\/[^/]+/.exec(path)?.[0] ?? path;
const isDocPath = (path: string) => { const p = path.split("?")[0]; const k = docKey(p); return p === k || p === `${k}/draft`; };
/** Last ETag seen for the document at this path (any sub-path of it works). */
export const etagOf = (path: string): string | undefined => etags.get(docKey(path));
export const forgetEtag = (path: string): void => void etags.delete(docKey(path));
/** Keep the tag a list read returned in the body (VersionMeta.etag), so the next draft write can send If-Match. */
export const rememberEtag = (path: string, etag: string | undefined | null): void => {
  if (etag) etags.set(docKey(path), etag);
};

/* ---------- Session renewal ---------- */

let sessionLost: (() => void) | null = null;
/** Called once the refresh token is refused too: the person has to sign in again. */
export const onSessionLost = (fn: () => void): void => {
  sessionLost = fn;
};

let refreshing: Promise<boolean> | null = null;
/** Swaps the refresh token for a new pair. Concurrent callers share one request. */
export function refreshSession(): Promise<boolean> {
  if (refreshing) return refreshing;
  if (!hasSession()) return Promise.resolve(false);
  refreshing = (async () => {
    try {
      // The refresh token is the httpOnly cookie ss_refresh: the browser sends it, the page never sees it.
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json, application/problem+json" },
      });
      if (!res.ok) {
        if (res.status === 401) clearTokens(); // revoked or expired; a 429 or 5xx keeps the token for a later try
        return false;
      }
      saveTokens(await res.json());
      return true;
    } catch {
      return false; // offline: keep the refresh token
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/* ---------- Request ---------- */

const queryString = (q?: object): string => {
  if (!q) return "";
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null) continue;
    for (const one of Array.isArray(v) ? v : [v]) p.append(k, String(one));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
};

const toForm = (body: unknown): FormData => {
  const f = new FormData();
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (v === undefined || v === null) continue;
    for (const one of Array.isArray(v) ? v : [v]) {
      if (one instanceof Blob) f.append(k, one, one instanceof File ? one.name : k);
      else f.append(k, typeof one === "object" ? JSON.stringify(one) : String(one));
    }
  }
  return f;
};

async function toError(res: Response): Promise<ApiError> {
  const type = res.headers.get("Content-Type") ?? "";
  if (type.includes("json")) {
    try {
      const body = (await res.json()) as Partial<Problem>;
      if (body && typeof body === "object" && (body.type || body.title)) {
        return new ApiError({ type: body.type ?? "about:blank", title: body.title ?? res.statusText, status: body.status ?? res.status, ...body } as Problem);
      }
      // FastAPI's default {"detail": "..."} before the problem handler is in place.
      const detail = (body as { detail?: unknown }).detail;
      return new ApiError({ type: "about:blank", title: res.statusText || `HTTP ${res.status}`, status: res.status, detail: typeof detail === "string" ? detail : undefined, code: codeFor(res.status) });
    } catch {
      /* fall through to a plain problem */
    }
  }
  return new ApiError({ type: "about:blank", title: res.statusText || `HTTP ${res.status}`, status: res.status, code: codeFor(res.status) });
}

const CODES: Record<number, NonNullable<Problem["code"]>> = {
  400: "bad-request", 401: "unauthorized", 403: "forbidden", 404: "not-found", 409: "conflict",
  412: "etag-mismatch", 422: "validation-failed", 429: "rate-limited", 503: "not-ready",
};
const codeFor = (status: number): Problem["code"] => CODES[status] ?? (status >= 500 ? "internal" : undefined);

/** Sends one request. Used by every function in endpoints.ts. */
export async function call<T>(method: string, path: string, spec: CallSpec = {}): Promise<T> {
  const { body, query, form, blob, root, auth = true, signal, ifMatch, idempotencyKey, headers } = spec;
  const url = (root ? API_ROOT : API_BASE) + path + queryString(query);
  const payload: BodyInit | undefined = body === undefined ? undefined : form ? toForm(body) : JSON.stringify(body);
  const send = (): Promise<Response> => {
    const h: Record<string, string> = { Accept: blob ? "*/*" : "application/json, application/problem+json", ...headers };
    if (body !== undefined && !form) h["Content-Type"] = "application/json";
    if (ifMatch) h["If-Match"] = ifMatch;
    if (idempotencyKey) h["Idempotency-Key"] = idempotencyKey;
    const token = auth ? accessToken() : null;
    if (token) h.Authorization = `Bearer ${token}`;
    return fetch(url, { method, headers: h, body: payload, signal });
  };

  let res: Response;
  try {
    if (auth && accessStale() && hasSession()) await refreshSession();
    res = await send();
    if (auth && res.status === 401 && (await refreshSession())) res = await send();
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError({ type: `${PROBLEM_BASE}network`, title: "No connection", status: 0, detail: e instanceof Error ? e.message : undefined, code: undefined });
  }
  if (auth && res.status === 401) {
    clearTokens();
    sessionLost?.();
  }
  if (!res.ok) throw await toError(res);

  // Only the document itself (or its /draft) carries the document's tag. A file under it (paper media,
  // slides) has its own ETag; keeping that one broke the next draft save with a 412 (30 Dec).
  const tag = res.headers.get("ETag");
  if (tag && isDocPath(path)) etags.set(docKey(path), tag);
  if (res.status === 204) return undefined as T;
  if (blob) return (await res.blob()) as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Reads every page of a collection (cursor paging, 200 a page). Stops after `maxPages` as a guard. */
export async function readAll<T>(page: (q: { cursor?: string; limit: number }) => Promise<Page<T>>, maxPages = 100): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const p = await page({ cursor, limit: 200 });
    out.push(...p.data);
    if (!p.page.has_more || !p.page.next_cursor) break;
    cursor = p.page.next_cursor;
  }
  return out;
}
