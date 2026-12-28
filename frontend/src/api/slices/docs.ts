/* Shared by the versioned-document slices (trainings, pathways, papers, assessments): header + live + draft on the
   wire, Versioned<T> in the stores. Version history is read on demand (versions endpoints), not with the list. */

import type { Versioned } from "@/store/versioned";
import { etagOf } from "../client";
import type * as S from "../schema";

type WireDoc<W> = { meta: S.VersionMeta; live: W | null; draft: W | null };

export function toVersioned<W, T>(doc: WireDoc<W>, map: (w: W) => T): Versioned<T> {
  const sb = doc.meta.sent_back;
  return {
    live: doc.live ? map(doc.live) : null,
    version: doc.meta.version,
    minor: doc.meta.minor || undefined,
    draft: doc.draft ? map(doc.draft) : null,
    requestId: doc.meta.request_id ?? undefined,
    sentBack: sb ? { by: sb.by ?? "", at: sb.at ?? "", note: sb.note ?? "" } : undefined,
    history: [],
  };
}

/** Version number of a snapshot the person picked to restore, from the document's history (undefined: unknown). */
export const versionOfSnapshot = <T,>(d: Versioned<T> | undefined, snap: T): { version: number; minor?: number } | undefined => {
  const e = d?.history.find((h) => h.snapshot === snap);
  return e ? { version: e.v, minor: e.minor } : undefined;
};

/** If-Match for a draft write: the document's last ETag. "" when none was seen (the server answers 428/412). */
export const ifMatch = (path: string): string => etagOf(path) ?? "";
