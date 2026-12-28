/* Idempotency-Key helper for the exam calls (answer save, submit). The spec: a replay with the same key and body
   returns the first answer; the same key with another body is 422 idempotency-key-reuse; keys live 24 h.
   So one logical write keeps one key across retries and page reloads, and gets a fresh key once it has landed
   or once its body changes. */

import { isApiError } from "./client";

const PREFIX = "skillsense.idem.";
const mem = new Map<string, { key: string; body: string }>();

const store = (): Storage | null => {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
};

/** A v4 uuid. randomUUID needs a secure context (https or localhost); plain-http LAN pages use getRandomValues. */
export const newIdempotencyKey = (): string =>
  typeof crypto.randomUUID === "function" && globalThis.isSecureContext
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
        (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16));

/** The key for one logical write (`scope`, e.g. "answer:<attempt>:<question>") with this body. */
export function idempotencyKeyFor(scope: string, body: unknown): string {
  const text = JSON.stringify(body ?? null);
  const held = mem.get(scope) ?? (() => {
    const raw = store()?.getItem(PREFIX + scope);
    return raw ? (JSON.parse(raw) as { key: string; body: string }) : undefined;
  })();
  if (held && held.body === text) return held.key;
  const fresh = { key: newIdempotencyKey(), body: text };
  mem.set(scope, fresh);
  store()?.setItem(PREFIX + scope, JSON.stringify(fresh));
  return fresh.key;
}

/** Forget the key once the write has landed (or failed for good), so the next write of the scope gets a new one. */
export function releaseIdempotencyKey(scope: string): void {
  mem.delete(scope);
  store()?.removeItem(PREFIX + scope);
}

/**
 * Runs `send(key)` with the scope's key. A network failure or a 5xx keeps the key, so calling again with the same
 * body replays safely; success or any 4xx releases it.
 */
export async function withIdempotency<T>(scope: string, body: unknown, send: (key: string) => Promise<T>): Promise<T> {
  const key = idempotencyKeyFor(scope, body);
  try {
    const out = await send(key);
    releaseIdempotencyKey(scope);
    return out;
  } catch (e) {
    const retryable = isApiError(e) && (e.status === 0 || e.status >= 500 || e.status === 429);
    if (!retryable) releaseIdempotencyKey(scope);
    throw e;
  }
}
