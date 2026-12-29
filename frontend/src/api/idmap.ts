/* Id translation at the API boundary.
   The screens and stores keep the prototype's readable keys for the org masters: a shop is "PA-AS1" (shop.code),
   a role is "sup" (role.code), a plant is "PA" (plant.code). The API takes uuids in paths and bodies. The org
   slice fills these maps when it loads; every slice converts with toApi / fromApi on the way out and in.
   Other entities (batches, runs, people, ...) use the server uuid as their store id; they go out through apiId().

   In api mode a key that the server never gave (prototype demo data, a made-up default such as "w-results", a
   composite key whose create has not answered) is never sent: toApi throws UnknownIdError, and the write shows its
   message instead of the server's raw "Input should be a valid UUID". */

import { isApi } from "./mode";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string): boolean => UUID.test(s);

/** What to create first, per entity, when a write names one the server does not know. */
const FIRST: Record<string, string> = {
  plant: "Ask the platform admin to add the plant in #/admin.",
  shop: "Ask the platform admin to add the shop in #/admin, then reload.",
  role: "Add the role in Masters › Roles first.",
  category: "Add the employee category in Masters › Categories first.",
  outcome: "Add the outcome in Masters › Outcomes first.",
  trigger: "Add the trigger event in Masters › Trigger events first.",
  station: "Import the stations first (Stations › Import files).",
  workflow: "Add the workflow in Workflows first, or pick none.",
  training: "Add the training in Trainings first, or wait until its save has finished.",
  assessment: "The assessment was not saved on the server yet. Wait a moment, or reload and try again.",
  paper: "The paper was not saved on the server yet. Wait a moment, or reload and try again.",
  pathway: "The pathway was not saved on the server yet. Wait a moment, or reload and try again.",
  "list section": "Add the list section in Trainings first.",
};

/** A write named an id the server never gave. The message names the entity, the key and what to do. */
export class UnknownIdError extends Error {
  constructor(readonly what: string, readonly key: string) {
    super(`The ${what} "${key}" is not on the server. ${FIRST[what] ?? "Reload the page and try again."}`);
    this.name = "UnknownIdError";
  }
}

/** A server uuid for an entity whose store id is already the uuid (batch, run, person, request ...). */
export function apiId(what: string, id: string): string {
  const real = realId(id);
  if (!isApi() || isUuid(real)) return real;
  throw new UnknownIdError(what, id);
}
export const apiIdOpt = (what: string, id: string | undefined | null): string | null => (id == null || id === "" ? null : apiId(what, id));

export class KeyMap {
  private readonly byKey = new Map<string, string>();
  private readonly byUuid = new Map<string, string>();
  constructor(readonly what: string) {}
  set(key: string, uuid: string): void {
    this.byKey.set(key, uuid);
    this.byUuid.set(uuid, key);
  }
  clear(): void {
    this.byKey.clear();
    this.byUuid.clear();
  }
  has(key: string): boolean {
    return this.byKey.has(key);
  }
  /** [store key, uuid] pairs, e.g. every shop of the plant for per-shop reads. */
  entries(): [string, string][] {
    return [...this.byKey.entries()];
  }
  /** uuid for a store key. A value that is already a uuid passes through. Any other key throws in api mode. */
  toApi(key: string): string {
    const k = realId(key);
    const hit = this.byKey.get(k) ?? this.byKey.get(key);
    if (hit) return hit;
    if (!isApi() || isUuid(k)) return k;
    throw new UnknownIdError(this.what, key);
  }
  toApiOpt(key: string | undefined | null): string | null {
    return key == null || key === "" ? null : this.toApi(key);
  }
  /** Store key for a uuid; an unknown uuid passes through unchanged. */
  fromApi(uuid: string): string {
    return this.byUuid.get(uuid) ?? uuid;
  }
  fromApiOpt(uuid: string | undefined | null): string | undefined {
    return uuid == null ? undefined : this.fromApi(uuid);
  }
}

export const shopKeys = new KeyMap("shop");
export const roleKeys = new KeyMap("role");
export const plantKeys = new KeyMap("plant");
/* Masters keep their codes as store ids too ("FTE", "L1", "ST-101"); filled by the masters slice. */
export const stationKeys = new KeyMap("station");
export const categoryKeys = new KeyMap("category");
export const outcomeKeys = new KeyMap("outcome");
export const triggerKeys = new KeyMap("trigger");
/* Versioned documents keep the prototype's composite keys as store ids, because the screens build them:
   training and assessment "PA-AS1:TR-022" (shop code : code), paper "PA-AS1#TR-022#24R#first" (paper_key),
   pathway: the pathway key the pathways store uses. Filled by those slices. */
export const trainingKeys = new KeyMap("training");
export const assessmentKeys = new KeyMap("assessment");
export const paperKeys = new KeyMap("paper");
export const pathwayKeys = new KeyMap("pathway");

/* Ids a create made in the browser before the server answered. A later write that still names the local id is
   sent with the server's id instead. */
const aliases = new Map<string, string>();
export const aliasId = (localId: string, serverId: string): void => void aliases.set(localId, serverId);
/** Server id for an id that may still be the browser's temporary one. */
export function realId(id: string): string {
  return aliases.get(id) ?? id;
}
