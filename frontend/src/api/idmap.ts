/* Id translation at the API boundary.
   The screens and stores keep the prototype's readable keys for the org masters: a shop is "PA-AS1" (shop.code),
   a role is "sup" (role.code), a plant is "PA" (plant.code). The API takes uuids in paths and bodies. The org
   slice fills these maps when it loads; every slice converts with toApi / fromApi on the way out and in.
   Other entities (trainings, pathways, batches, ...) use the server uuid as their store id, so they need no map. */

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
  /** uuid for a store key. A value that is already a uuid (or unknown) passes through unchanged. */
  toApi(key: string): string {
    return this.byKey.get(key) ?? key;
  }
  toApiOpt(key: string | undefined | null): string | null {
    return key == null ? null : this.toApi(key);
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
export const realId = (id: string): string => aliases.get(id) ?? id;
