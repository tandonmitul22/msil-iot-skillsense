/* Stations slice: who sits where (seats), skill levels per station, allocation and level events, OJT placements,
   and the requests that change levels or the station master. Seats keep the store's id "<group>-<code>"
   ("A-24R", "B-surplus"); the map below holds the seat uuid.
   shortcut: station leads, import checks and the seat-plan confirmation flag stay the browser's (no matching read
   maps onto LeadRow without staff numbers); the file import (load) needs the File objects, which the store action
   does not get, so it is not sent (see the W2-6 report). */

import type { Station } from "@/data/org";
import type { AllocEvent, LevelEvent, Placement, Seat } from "@/store/stations";
import { plantId } from "../auth";
import { readAll } from "../client";
import * as api from "../endpoints";
import { apiId, KeyMap, shopKeys } from "../idmap";
import { followId, sendWrite, type SliceName } from "../remote";
import type * as S from "../schema";

const seatKeys = new KeyMap("seat");
const seatUuid = (id: string) => seatKeys.toApi(id);

const toSeat = (s: S.Seat): Seat => {
  const id = `${s.group_code}-${s.code}`;
  seatKeys.set(id, s.id);
  return { id, group: s.group_code, kind: s.kind, code: s.code, staffId: null, empId: s.employee_id ?? null };
};
const toAlloc = (e: S.AllocEvent): AllocEvent => ({
  id: e.id,
  at: e.at,
  by: e.by ?? "",
  empId: e.employee_id,
  seatId: seatKeys.fromApi(e.seat_id),
  code: e.station_code ?? "",
  group: e.group_code ?? "A",
  how: e.how,
});
const toLevel = (l: S.LevelEvent): LevelEvent => ({
  id: l.id,
  at: l.at,
  by: l.by ?? "",
  empId: l.employee_id,
  code: l.station_code,
  from: l.from_level,
  to: l.to_level,
  source: l.source,
  ref: l.ref ?? undefined,
  note: l.note ?? undefined,
});
const toPlacement = (p: S.Placement): Placement => ({
  id: p.id,
  empId: p.employee_id,
  code: p.station_code,
  group: p.group_code ?? "A",
  mentorId: p.mentor_id,
  startedAt: p.started_at ?? "",
  batchId: p.batch_id ?? "",
  status: p.status,
  endedAt: p.ended_at ?? undefined,
  note: p.note ?? undefined,
});

type Loaded = { seats: Seat[]; skills: Record<string, Record<string, number>>; events: AllocEvent[]; levels: LevelEvent[]; placements: Placement[] };

export async function loadStations(): Promise<Loaded> {
  const p = plantId();
  const [seats, skills, levels, events, placements] = await Promise.all([
    readAll((q) => api.listSeats(p, q)),
    readAll((q) => api.listEmployeeSkills(p, q)),
    readAll((q) => api.listLevelEvents(p, q)),
    readAll((q) => api.listAllocEvents(p, q)),
    readAll((q) => api.listPlacements(p, q)),
  ]);
  const byEmp: Loaded["skills"] = {};
  skills.forEach((s) => { (byEmp[s.employee_id] ??= {})[s.station_code] = s.level; });
  // Station seats first, then the cover seats, group by group (as the screen lists them).
  const mapped = seats.map(toSeat).sort((a, b) => (a.group === b.group ? (a.kind === b.kind ? 0 : a.kind === "station" ? -1 : 1) : a.group < b.group ? -1 : 1));
  return {
    seats: mapped,
    skills: byEmp,
    events: events.map(toAlloc).sort((a, b) => b.at.localeCompare(a.at)),
    levels: levels.map(toLevel).sort((a, b) => b.at.localeCompare(a.at)),
    placements: placements.map(toPlacement),
  };
}

const stationBody = (s: Station): S.StationInput => ({ code: s.code, name: s.name, line: s.line, area: s.area, maru: s.maru, four_m: s.fourM });
const reload = { reload: ["stations" as SliceName] };
// Allocation passes the area gate; OJT forms a batch and marks a re-train; requests start a workflow.
const AFTER_SEAT: SliceName[] = ["stations", "gates", "evaluation"];
const AFTER_OJT: SliceName[] = ["stations", "gates", "evaluation", "people"];
const AFTER_REQUEST: SliceName[] = ["stations", "approvals", "masters"];

export const remoteStations = {
  allocate(seatId: string, empId: string, how: AllocEvent["how"]): void {
    sendWrite("Allocating the seat", () => api.allocateSeat(plantId(), seatUuid(seatId), { employee_id: apiId("person", empId), how: how === "freed" ? undefined : how }), { reload: AFTER_SEAT, reloadOnDone: true });
  },
  free(seatId: string): void {
    sendWrite("Freeing the seat", () => api.freeSeat(plantId(), seatUuid(seatId)), reload);
  },
  /** Auto allocate: every proposed seat in one call. */
  apply(items: { seatId: string; empId: string }[]): void {
    if (!items.length) return;
    sendWrite("Filling the seats", () => api.applySeatAllocations(plantId(), { items: items.map((i) => ({ seat_id: seatUuid(i.seatId), employee_id: apiId("person", i.empId) })) }), { reload: AFTER_SEAT, reloadOnDone: true });
  },
  confirm(shopId: string): void {
    sendWrite("Confirming the seat plan", () => api.confirmSeatPlan(plantId(), shopKeys.toApi(shopId)));
  },
  /** The server forms or joins the OJT batch; the open batch page moves to the server's batch. */
  startOjt(seatId: string, empId: string, code: string | undefined, localBatchId: string | undefined): void {
    sendWrite("Starting the OJT", () => api.startOjt(plantId(), { seat_id: seatUuid(seatId), employee_id: apiId("person", empId), station_code: code }), {
      reload: AFTER_OJT,
      reloadOnDone: true,
      onDone: (res) => { if (localBatchId && res.batch_id) followId(localBatchId, res.batch_id); },
    });
  },
  stopPlacement(id: string, note: string): void {
    sendWrite("Stopping the OJT", () => api.stopPlacement(plantId(), apiId("placement", id), { note }), reload);
  },
  askLevelChange(empId: string, code: string, to: number, reason: string): void {
    sendWrite("Asking for the level change", () => api.requestLevelChange(plantId(), { employee_id: apiId("person", empId), station_code: code, to_level: to, reason }), { reload: AFTER_REQUEST, reloadOnDone: true });
  },
  /** 409 seats-occupied when a station to retire still has people or an open OJT. */
  askArea(shopId: string, upsert: Station[], retire: string[], title: string): void {
    sendWrite("Sending the station change", () => api.requestStationChange(plantId(), { shop_id: shopKeys.toApi(shopId), title, upsert: upsert.map(stationBody), retire_codes: retire }), {
      reload: AFTER_REQUEST,
      reloadOnDone: true,
    });
  },
};
