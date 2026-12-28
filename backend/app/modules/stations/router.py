"""Stations endpoints (W2-2): seats, allocation, auto allocate, gaps, skills, events, OJT placements,
level and station change requests, file imports, leads."""

from __future__ import annotations

import uuid
from email import policy
from email.parser import BytesParser
from typing import Annotated, Any

import sqlalchemy as sa
from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, check_plant, require_roles
from app.core.config import get_settings
from app.core.db import get_session
from app.modules.masters.common import (
    DEFAULT_LIMIT,
    MAX_LIMIT,
    actor_id,
    as_uuid,
    check_shop,
    invalid,
    log_activity,
    page_of,
    page_query,
    require_caps,
    user_names,
)
from app.modules.masters.models import Station
from app.modules.stations import parse, rules
from app.modules.stations import schemas as s
from app.modules.stations import service as svc
from app.modules.stations.models import AllocEvent, LevelEvent, Placement, Seat, StationImport, StationLead
from app.modules.stations.models import StationOfflineStaff as Offline
from app.modules.stations.xlsx import Row, XlsxError, read_workbook

router = APIRouter(tags=["Stations"])

DB = Annotated[Session, Depends(get_session)]
AnyUser = Annotated[CurrentUser, Depends(require_roles())]
FloorUser = Annotated[CurrentUser, Depends(require_roles("central", "sadmin", "mgr", "sic", "lic", "sup"))]
LevelAsker = Annotated[CurrentUser, Depends(require_roles("central", "lic", "sup", "sadmin"))]
MasterOwner = Annotated[CurrentUser, Depends(require_roles("central", "pctl", "sadmin"))]
Cursor = Annotated[str | None, Query()]
Limit = Annotated[int, Query(ge=1, le=MAX_LIMIT)]
ShopQ = Annotated[uuid.UUID | None, Query()]
EmployeeQ = Annotated[uuid.UUID | None, Query()]

UPLOAD_FIELDS = ("area", "deployment", "skill", "supervisor", "incharge")


def _plant(user: CurrentUser, plant_id: str) -> uuid.UUID:
    check_plant(user, plant_id)
    return as_uuid(plant_id, "plant")


def seat_out(seat: Seat) -> dict[str, Any]:
    return {
        "id": seat.id,
        "plant_id": seat.plant_id,
        "shop_id": seat.shop_id,
        "group_code": seat.group_code,
        "code": seat.code,
        "kind": seat.kind,
        "label": parse.seat_label(seat.kind, seat.code),
        "employee_id": seat.employee_id,
        "seat_key": seat.seat_key,
        "station_id": seat.station_id,
    }


def placement_out(p: Placement, codes: dict[uuid.UUID, str]) -> dict[str, Any]:
    return {
        "id": p.id,
        "plant_id": p.plant_id,
        "employee_id": p.employee_id,
        "station_code": codes.get(p.station_id, ""),
        "group_code": p.group_code,
        "mentor_id": p.mentor_id,
        "started_at": p.started_at,
        "batch_id": p.batch_id,
        "status": p.status,
        "ended_at": p.ended_at,
        "note": p.note,
    }


def import_out(row: StationImport) -> dict[str, Any]:
    names = (row.files or {}).get("names", {})
    return {
        "id": row.id,
        "plant_id": row.plant_id,
        "shop_id": row.shop_id,
        "status": row.status,
        "files": [f"{k}: {v}" for k, v in names.items()],
        "checks": row.checks or [],
        "diff": row.diff or {},
        "counts": row.counts or {},
        "created_at": row.created_at,
        "updated_at": row.updated_at,
        "created_by": row.created_by,
    }


# ---------------------------------------------------------------- seats
@router.get("/plants/{plant_id}/seats", response_model=s.SeatPage, operation_id="listSeats")
def list_seats(
    plant_id: str,
    user: AnyUser,
    db: DB,
    shop_id: ShopQ = None,
    group_code: Annotated[rules.GroupLiteral | None, Query()] = None,
    cursor: Cursor = None,
    limit: Limit = DEFAULT_LIMIT,
) -> Any:
    stmt = sa.select(Seat).where(Seat.plant_id == _plant(user, plant_id))
    if shop_id:
        stmt = stmt.where(Seat.shop_id == shop_id)
    if group_code:
        stmt = stmt.where(Seat.group_code == group_code)
    rows, page = page_query(db, stmt.order_by(Seat.shop_id, Seat.group_code, Seat.seq, Seat.seat_key), cursor, limit)
    return {"data": [seat_out(r) for r in rows], "page": page}


@router.put("/plants/{plant_id}/seats/{seat_id}/occupant", response_model=s.Seat, operation_id="allocateSeat")
def allocate_seat(plant_id: str, seat_id: str, body: s.OccupantInput, user: FloorUser, db: DB) -> Any:
    pid = _plant(user, plant_id)
    seat = svc.seat_row(db, pid, as_uuid(seat_id, "seat"))
    check_shop(db, user, pid, seat.shop_id)
    seat = svc.allocate(db, pid, seat.id, body.employee_id, body.how, actor_id(user))
    name = svc.employee_row(db, pid, body.employee_id).name
    label = parse.seat_label(seat.kind, seat.code)
    log_activity(db, user, pid, seat.shop_id, "allocated", f"{name} to {label}, group {seat.group_code}", "/stations")
    return seat_out(seat)


@router.delete(
    "/plants/{plant_id}/seats/{seat_id}/occupant", status_code=status.HTTP_204_NO_CONTENT, operation_id="freeSeat"
)
def free_seat(plant_id: str, seat_id: str, user: FloorUser, db: DB) -> Response:
    pid = _plant(user, plant_id)
    seat = svc.seat_row(db, pid, as_uuid(seat_id, "seat"))
    check_shop(db, user, pid, seat.shop_id)
    svc.free(db, pid, seat.id, actor_id(user))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/plants/{plant_id}/seat-allocations", response_model=list[s.Seat], operation_id="applySeatAllocations")
def apply_seat_allocations(plant_id: str, body: s.SeatAllocationInput, user: FloorUser, db: DB) -> Any:
    pid = _plant(user, plant_id)
    shops = {svc.seat_row(db, pid, i.seat_id).shop_id for i in body.items}
    for shop in shops:
        check_shop(db, user, pid, shop)
    seats = svc.apply_allocations(db, pid, [(i.seat_id, i.employee_id) for i in body.items], actor_id(user))
    for shop in shops:
        n = sum(1 for x in seats if x.shop_id == shop)
        log_activity(db, user, pid, shop, "allocated", f"{n} {'seat' if n == 1 else 'seats'} filled", "/stations")
    return [seat_out(x) for x in seats]


@router.get(
    "/plants/{plant_id}/seat-allocation-proposals",
    response_model=s.AllocationProposal,
    operation_id="proposeSeatAllocations",
)
def propose(
    plant_id: str,
    user: FloorUser,
    db: DB,
    shop_id: Annotated[uuid.UUID, Query()],
    group_code: Annotated[rules.GroupLiteral, Query()],
) -> Any:
    pid = _plant(user, plant_id)
    check_shop(db, user, pid, shop_id)
    pl, _ = svc.propose(db, pid, shop_id, group_code)
    return {
        "group_code": group_code,
        "items": [
            {"seat_id": f.seat.id, "employee_id": f.employee_id, "rank": f.level, "why": f"L{f.level} at {f.seat.code}"}
            for f in pl.fills
        ],
        "unfilled_seat_ids": [lf.seat.id for lf in pl.left],
        "left": [
            {
                "seat_id": lf.seat.id,
                "step": lf.step,
                "employee_id": lf.employee_id,
                "station_code": lf.code,
                "reason": lf.reason,
            }
            for lf in pl.left
        ],
    }


@router.post(
    "/plants/{plant_id}/shops/{shop_id}/seat-plan-confirmations",
    response_model=s.SeatPlanConfirmation,
    status_code=status.HTTP_201_CREATED,
    operation_id="confirmSeatPlan",
)
def confirm_seat_plan(plant_id: str, shop_id: str, user: FloorUser, db: DB) -> Any:
    pid = _plant(user, plant_id)
    sid = as_uuid(shop_id, "shop")
    check_shop(db, user, pid, sid)
    return svc.confirm_seat_plan(db, pid, sid, actor_id(user))


# ---------------------------------------------------------------- skills and events
@router.get("/plants/{plant_id}/employee-skills", response_model=s.EmployeeSkillPage, operation_id="listEmployeeSkills")
def list_employee_skills(
    plant_id: str,
    user: AnyUser,
    db: DB,
    shop_id: ShopQ = None,
    employee_id: EmployeeQ = None,
    station_code: Annotated[str | None, Query()] = None,
    cursor: Cursor = None,
    limit: Limit = DEFAULT_LIMIT,
) -> Any:
    pid = _plant(user, plant_id)
    rows: list[dict[str, Any]] = []
    for shop in svc.shops_in_scope(db, pid, shop_id):
        c = svc.load_ctx(db, pid, shop).ctx
        for e, code, level, src in svc.effective_skills(c):
            if (employee_id and e != str(employee_id)) or (station_code and code != station_code):
                continue
            rows.append({"employee_id": e, "station_code": code, "level": level, "source": src})
    data, page = page_of(rows, cursor, limit)
    return {"data": data, "page": page}


@router.get("/plants/{plant_id}/level-events", response_model=s.LevelEventPage, operation_id="listLevelEvents")
def list_level_events(
    plant_id: str,
    user: AnyUser,
    db: DB,
    shop_id: ShopQ = None,
    employee_id: EmployeeQ = None,
    cursor: Cursor = None,
    limit: Limit = DEFAULT_LIMIT,
) -> Any:
    stmt = sa.select(LevelEvent).where(LevelEvent.plant_id == _plant(user, plant_id))
    if shop_id:
        stmt = stmt.where(LevelEvent.station_id.in_(sa.select(Station.id).where(Station.shop_id == shop_id)))
    if employee_id:
        stmt = stmt.where(LevelEvent.employee_id == employee_id)
    rows, page = page_query(db, stmt.order_by(LevelEvent.created_at.desc(), LevelEvent.id), cursor, limit)
    codes = svc.station_codes(db, [r.station_id for r in rows])
    names = user_names(db, {r.created_by for r in rows if r.created_by})
    data = [
        {
            "id": r.id,
            "plant_id": r.plant_id,
            "at": r.created_at,
            "by": names.get(r.created_by, "System") if r.created_by else "System",
            "employee_id": r.employee_id,
            "station_code": codes.get(r.station_id, ""),
            "from_level": r.from_level,
            "to_level": r.to_level,
            "source": r.source,
            "ref": r.ref,
            "note": r.note,
        }
        for r in rows
    ]
    return {"data": data, "page": page}


@router.get("/plants/{plant_id}/alloc-events", response_model=s.AllocEventPage, operation_id="listAllocEvents")
def list_alloc_events(
    plant_id: str,
    user: AnyUser,
    db: DB,
    shop_id: ShopQ = None,
    employee_id: EmployeeQ = None,
    cursor: Cursor = None,
    limit: Limit = DEFAULT_LIMIT,
) -> Any:
    stmt = sa.select(AllocEvent).where(AllocEvent.plant_id == _plant(user, plant_id))
    if shop_id:
        stmt = stmt.where(AllocEvent.shop_id == shop_id)
    if employee_id:
        stmt = stmt.where(AllocEvent.employee_id == employee_id)
    rows, page = page_query(db, stmt.order_by(AllocEvent.created_at.desc(), AllocEvent.id), cursor, limit)
    names = user_names(db, {r.created_by for r in rows if r.created_by})
    data = [
        {
            "id": r.id,
            "plant_id": r.plant_id,
            "at": r.created_at,
            "by": names.get(r.created_by, "System") if r.created_by else "System",
            "employee_id": r.employee_id,
            "seat_id": r.seat_id,
            "station_code": r.code,
            "group_code": r.group_code,
            "how": r.how,
        }
        for r in rows
    ]
    return {"data": data, "page": page}


# ---------------------------------------------------------------- placements
@router.get("/plants/{plant_id}/placements", response_model=s.PlacementPage, operation_id="listPlacements")
def list_placements(
    plant_id: str,
    user: AnyUser,
    db: DB,
    shop_id: ShopQ = None,
    status_: Annotated[rules.PlacementStatus | None, Query(alias="status")] = None,
    cursor: Cursor = None,
    limit: Limit = DEFAULT_LIMIT,
) -> Any:
    stmt = sa.select(Placement).where(Placement.plant_id == _plant(user, plant_id))
    if shop_id:
        stmt = stmt.where(Placement.station_id.in_(sa.select(Station.id).where(Station.shop_id == shop_id)))
    if status_:
        stmt = stmt.where(Placement.status == status_)
    rows, page = page_query(db, stmt.order_by(Placement.started_at.desc(), Placement.id), cursor, limit)
    codes = svc.station_codes(db, [r.station_id for r in rows])
    return {"data": [placement_out(r, codes) for r in rows], "page": page}


@router.post(
    "/plants/{plant_id}/placements",
    response_model=s.Placement,
    status_code=status.HTTP_201_CREATED,
    operation_id="startOjt",
)
def start_ojt(plant_id: str, body: s.PlacementCreate, user: FloorUser, db: DB) -> Any:
    pid = _plant(user, plant_id)
    seat = svc.seat_row(db, pid, body.seat_id)
    check_shop(db, user, pid, seat.shop_id)
    p = svc.start_ojt(db, pid, seat.id, body.employee_id, body.station_code, actor_id(user))
    codes = svc.station_codes(db, [p.station_id])
    name = svc.employee_row(db, pid, body.employee_id).name
    log_activity(db, user, pid, seat.shop_id, "started OJT", f"{name} at {codes[p.station_id]}", "/stations")
    return placement_out(p, codes)


@router.post(
    "/plants/{plant_id}/placements/{placement_id}/stop", response_model=s.Placement, operation_id="stopPlacement"
)
def stop_placement(plant_id: str, placement_id: str, body: s.StopInput, user: FloorUser, db: DB) -> Any:
    pid = _plant(user, plant_id)
    p = svc.stop_placement(db, pid, as_uuid(placement_id, "placement"), body.note, actor_id(user))
    return placement_out(p, svc.station_codes(db, [p.station_id]))


# ---------------------------------------------------------------- change requests
@router.post(
    "/plants/{plant_id}/level-change-requests",
    response_model=s.ChangeResult,
    status_code=status.HTTP_201_CREATED,
    operation_id="requestLevelChange",
)
def request_level_change(plant_id: str, body: s.LevelChangeRequestInput, user: LevelAsker, db: DB) -> Any:
    pid = _plant(user, plant_id)
    emp = svc.employee_row(db, pid, body.employee_id)
    check_shop(db, user, pid, emp.shop_id)
    return svc.request_level_change(
        db, pid, body.employee_id, body.station_code, body.to_level, body.reason, actor_id(user)
    )


@router.post(
    "/plants/{plant_id}/station-change-requests",
    response_model=s.ChangeResult,
    status_code=status.HTTP_201_CREATED,
    operation_id="requestStationChange",
)
def request_station_change(plant_id: str, body: s.StationChangeRequestInput, user: MasterOwner, db: DB) -> Any:
    pid = _plant(user, plant_id)
    require_caps(db, user, pid, "masters")
    check_shop(db, user, pid, body.shop_id)
    upsert = [rules.StationData(u.code, u.name, u.line, u.area, u.maru, u.four_m) for u in body.upsert]
    return svc.request_station_change(db, pid, body.shop_id, body.title, upsert, body.retire_codes, actor_id(user))


# ---------------------------------------------------------------- imports
def parse_multipart(content_type: str, body: bytes) -> tuple[dict[str, str], dict[str, tuple[str, bytes]]]:
    """Fields and files of a multipart/form-data body, with the standard library (no python-multipart).
    Returns ({field: text}, {field: (filename, bytes)})."""
    if not content_type.lower().startswith("multipart/form-data"):
        raise invalid("send the files as multipart/form-data")
    msg = BytesParser(policy=policy.HTTP).parsebytes(
        b"Content-Type: " + content_type.encode("latin-1") + b"\r\n\r\n" + body
    )
    if not msg.is_multipart():
        raise invalid("send the files as multipart/form-data")
    fields: dict[str, str] = {}
    files: dict[str, tuple[str, bytes]] = {}
    for part in msg.iter_parts():
        name = part.get_param("name", header="content-disposition")
        if not isinstance(name, str):
            continue
        raw = part.get_payload(decode=True)
        data = raw if isinstance(raw, bytes) else b""
        filename = part.get_filename()
        if filename is not None:
            files[name] = (filename, data)
        else:
            fields[name] = data.decode("utf-8", errors="replace").strip()
    return fields, files


@router.post(
    "/plants/{plant_id}/station-imports",
    response_model=s.StationImport,
    status_code=status.HTTP_201_CREATED,
    operation_id="uploadStationFiles",
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["shop_id"],
                        "properties": {
                            "shop_id": {"type": "string", "format": "uuid"},
                            **{f: {"type": "string", "format": "binary"} for f in UPLOAD_FIELDS},
                        },
                    }
                }
            },
        }
    },
)
async def upload_station_files(plant_id: str, request: Request, user: MasterOwner, db: DB) -> Any:
    body = await request.body()
    limit = get_settings().import_max_bytes
    if len(body) > limit:
        raise invalid(f"the files are larger than {limit // (1024 * 1024)} MB")
    fields, files = parse_multipart(request.headers.get("content-type", ""), body)
    pid = _plant(user, plant_id)
    shop_id = as_uuid(fields.get("shop_id", ""), "shop")

    def work() -> Any:
        require_caps(db, user, pid, "masters")
        check_shop(db, user, pid, shop_id)
        books: dict[str, dict[str, list[Row]]] = {}
        names: dict[str, str] = {}
        for f in UPLOAD_FIELDS:
            if f in files and files[f][1]:
                try:
                    books[f] = read_workbook(files[f][1])
                except XlsxError as exc:
                    raise invalid(f"{f}: {exc}") from exc
                names[f] = files[f][0]
        return import_out(svc.upload_import(db, pid, shop_id, books, names, actor_id(user)))

    return await run_in_threadpool(work)


@router.get(
    "/plants/{plant_id}/station-imports/{import_id}", response_model=s.StationImport, operation_id="getStationImport"
)
def get_station_import(plant_id: str, import_id: str, user: MasterOwner, db: DB) -> Any:
    pid = _plant(user, plant_id)
    row = svc.get_import(db, pid, as_uuid(import_id, "station import"))
    check_shop(db, user, pid, row.shop_id)
    return import_out(row)


@router.post(
    "/plants/{plant_id}/station-imports/{import_id}/apply",
    response_model=s.StationImport,
    operation_id="applyStationImport",
)
def apply_station_import(plant_id: str, import_id: str, body: s.StationImportApply, user: MasterOwner, db: DB) -> Any:
    pid = _plant(user, plant_id)
    require_caps(db, user, pid, "masters")
    row = svc.get_import(db, pid, as_uuid(import_id, "station import"))
    check_shop(db, user, pid, row.shop_id)
    row = svc.apply_import(db, pid, row.id, body.accept_check_keys, actor_id(user))
    log_activity(db, user, pid, row.shop_id, "loaded", "station files", "/stations")
    return import_out(row)


# ---------------------------------------------------------------- gaps and leads
@router.get("/plants/{plant_id}/station-gaps", response_model=s.StationGapPage, operation_id="listStationGaps")
def list_station_gaps(
    plant_id: str,
    user: AnyUser,
    db: DB,
    shop_id: Annotated[uuid.UUID, Query()],
    cursor: Cursor = None,
    limit: Limit = DEFAULT_LIMIT,
) -> Any:
    pid = _plant(user, plant_id)
    svc.shops_in_scope(db, pid, shop_id)
    data, page = page_of(svc.gaps(db, pid, shop_id), cursor, limit)
    return {"data": data, "page": page}


@router.get("/plants/{plant_id}/station-leads", response_model=s.StationLeadPage, operation_id="listStationLeads")
def list_station_leads(
    plant_id: str,
    user: AnyUser,
    db: DB,
    shop_id: ShopQ = None,
    include_offline: Annotated[bool, Query()] = False,
    cursor: Cursor = None,
    limit: Limit = DEFAULT_LIMIT,
) -> Any:
    pid = _plant(user, plant_id)
    stmt = sa.select(StationLead).where(StationLead.plant_id == pid)
    if shop_id:
        stmt = stmt.where(StationLead.shop_id == shop_id)
    leads = (
        db.execute(
            stmt.order_by(
                StationLead.shop_id, StationLead.origin, StationLead.role, StationLead.group_code, StationLead.staff_no
            )
        )
        .scalars()
        .all()
    )
    emp_names = {
        r.id: r.name
        for r in db.execute(
            sa.select(svc.employee_t.c.id, svc.employee_t.c.name).where(
                svc.employee_t.c.id.in_([x.employee_id for x in leads if x.employee_id])
            )
        )
    }
    rows: list[dict[str, Any]] = [
        {
            "shop_id": x.shop_id,
            "kind": "line" if x.origin == "deployment" else "role",
            "code": x.role,
            "employee_id": x.employee_id,
            "name": emp_names.get(x.employee_id) or parse.name_for(x.staff_no),
            "group_code": x.group_code,
            "staff_no": x.staff_no,
        }
        for x in leads
    ]
    if include_offline:
        ostmt = sa.select(Offline).where(Offline.plant_id == pid)
        if shop_id:
            ostmt = ostmt.where(Offline.shop_id == shop_id)
        for o in db.execute(ostmt.order_by(Offline.shop_id, Offline.label)).scalars():
            rows.append(
                {
                    "shop_id": o.shop_id,
                    "kind": "offline",
                    "code": o.label,
                    "employee_id": None,
                    "name": parse.name_for(o.staff_no) if o.staff_no else "",
                    "staff_no": o.staff_no,
                }
            )
    data, page = page_of(rows, cursor, limit)
    return {"data": data, "page": page}
