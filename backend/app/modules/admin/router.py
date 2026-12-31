"""/admin endpoints (docs/api/openapi.yaml tag Admin). Every route but login and refresh needs a platform admin
token (scope platform_admin); refresh is authenticated by the refresh token itself."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_session
from app.core.errors import ProblemError
from app.modules.admin import auth, service
from app.modules.admin import schemas as s
from app.modules.admin.auth import CurrentAdmin, get_current_admin
from app.modules.admin.models import PlatformAdmin
from app.modules.auth.service import CommitThenFail
from app.modules.masters.common import DEFAULT_LIMIT, MAX_LIMIT, page_query
from app.modules.stations.router import parse_multipart
from app.modules.stations.xlsx import Row, XlsxError, read_workbook

router = APIRouter(prefix="/admin", tags=["Admin"])
DB = Annotated[Session, Depends(get_session)]
Admin = Annotated[CurrentAdmin, Depends(get_current_admin)]
Cursor = Annotated[str | None, Query()]
Limit = Annotated[int, Query(ge=1, le=MAX_LIMIT)]


def _committing[T](session: Session, fn: Callable[[], T]) -> T:
    """On CommitThenFail keep its writes (failure count, revoked family), then answer with the problem."""
    try:
        return fn()
    except CommitThenFail as exc:
        session.commit()
        raise exc.problem from None


# ---------------------------------------------------------------- auth
@router.post("/auth/login", response_model=s.AdminTokenPair, operation_id="adminLogin")
def admin_login(body: s.AdminLogin, session: DB) -> dict[str, Any]:
    return _committing(session, lambda: auth.login(session, body.login, body.password))


@router.post("/auth/refresh", response_model=s.AdminTokenPair, operation_id="adminRefresh")
def admin_refresh(body: s.AdminRefresh, session: DB) -> dict[str, Any]:
    return _committing(session, lambda: auth.refresh(session, body.refresh_token))


@router.post(
    "/auth/logout", status_code=status.HTTP_204_NO_CONTENT, response_class=Response, operation_id="adminLogout"
)
def admin_logout(body: s.AdminRefresh, session: DB, admin: Admin) -> Response:
    row = session.get(PlatformAdmin, admin.id)
    if row is not None:
        auth.logout(session, row, body.refresh_token)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me", response_model=s.AdminMe, operation_id="adminMe")
def admin_me(admin: Admin) -> dict[str, Any]:
    return {"id": admin.id, "login": admin.login, "name": admin.name}


# ---------------------------------------------------------------- plants
@router.get("/plants", response_model=s.Page[s.AdminPlant], operation_id="adminListPlants")
def list_plants(session: DB, admin: Admin, cursor: Cursor = None, limit: Limit = DEFAULT_LIMIT) -> dict[str, Any]:
    rows, page = page_query(session, service.plants_query(), cursor, limit)
    return {"data": rows, "page": page}


@router.post(
    "/plants", response_model=s.AdminPlant, status_code=status.HTTP_201_CREATED, operation_id="adminCreatePlant"
)
def create_plant(body: s.PlantInput, session: DB, admin: Admin) -> Any:
    return service.create_plant(session, admin, body.code, body.name, body.location)


@router.patch("/plants/{plant_id}", response_model=s.AdminPlant, operation_id="adminUpdatePlant")
def update_plant(plant_id: uuid.UUID, body: s.PlantPatch, session: DB, admin: Admin) -> Any:
    return service.update_plant(session, admin, plant_id, body.model_dump(exclude_unset=True))


@router.delete(
    "/plants/{plant_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="adminDeletePlant",
)
def delete_plant(plant_id: uuid.UUID, session: DB, admin: Admin) -> Response:
    service.delete_plant(session, admin, plant_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/plants/{plant_id}/station-settings", response_model=s.StationSettings, operation_id="adminGetStationSettings"
)
def get_station_settings(plant_id: uuid.UUID, session: DB, admin: Admin) -> dict[str, Any]:
    return service.station_settings(service.get_plant(session, plant_id))


@router.put(
    "/plants/{plant_id}/station-settings", response_model=s.StationSettings, operation_id="adminSetStationSettings"
)
def set_station_settings(
    plant_id: uuid.UUID, body: s.StationSettingsInput, session: DB, admin: Admin
) -> dict[str, Any]:
    return service.set_station_settings(session, admin, plant_id, body.maru_code or None, body.ojt_code or None)


# ---------------------------------------------------------------- shops
@router.get("/plants/{plant_id}/shops", response_model=s.Page[s.AdminShop], operation_id="adminListShops")
def list_shops(
    plant_id: uuid.UUID, session: DB, admin: Admin, cursor: Cursor = None, limit: Limit = DEFAULT_LIMIT
) -> dict[str, Any]:
    service.get_plant(session, plant_id)
    rows, page = page_query(session, service.shops_query(plant_id), cursor, limit)
    return {"data": rows, "page": page}


@router.post(
    "/plants/{plant_id}/shops",
    response_model=s.AdminShop,
    status_code=status.HTTP_201_CREATED,
    operation_id="adminCreateShop",
)
def create_shop(plant_id: uuid.UUID, body: s.ShopInput, session: DB, admin: Admin) -> Any:
    return service.create_shop(session, admin, plant_id, body.model_dump())


@router.patch("/plants/{plant_id}/shops/{shop_id}", response_model=s.AdminShop, operation_id="adminUpdateShop")
def update_shop(plant_id: uuid.UUID, shop_id: uuid.UUID, body: s.ShopPatch, session: DB, admin: Admin) -> Any:
    return service.update_shop(session, admin, plant_id, shop_id, body.model_dump(exclude_unset=True))


@router.delete(
    "/plants/{plant_id}/shops/{shop_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="adminDeleteShop",
)
def delete_shop(plant_id: uuid.UUID, shop_id: uuid.UUID, session: DB, admin: Admin) -> Response:
    service.delete_shop(session, admin, plant_id, shop_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- roles and users
@router.get("/plants/{plant_id}/roles", response_model=s.Page[s.AdminRole], operation_id="adminListRoles")
def list_roles(
    plant_id: uuid.UUID, session: DB, admin: Admin, cursor: Cursor = None, limit: Limit = DEFAULT_LIMIT
) -> dict[str, Any]:
    service.get_plant(session, plant_id)
    rows, page = page_query(session, service.roles_query(plant_id), cursor, limit)
    data = [{"id": r.id, "plant_id": r.plant_id, "code": r.code, "name": r.name, "scope": r.scope} for r in rows]
    return {"data": data, "page": page}


@router.get("/plants/{plant_id}/role-tree", response_model=s.RoleTree, operation_id="adminRoleTree")
def role_tree(plant_id: uuid.UUID, session: DB, admin: Admin) -> dict[str, Any]:
    from app.modules.org.functions import FUNCTIONS, SCREENS

    service.get_plant(session, plant_id)
    return {
        "roles": service.roles_out(session, plant_id),
        "screens": [{"key": k, "label": v} for k, v in SCREENS],
        "functions": [{"key": f.key, "screen": f.screen, "label": f.label} for f in FUNCTIONS if not f.hidden],
    }


def _node(session: Session, plant_id: uuid.UUID, role_id: uuid.UUID) -> dict[str, Any]:
    return next(r for r in service.roles_out(session, plant_id) if r["id"] == role_id)


@router.post(
    "/plants/{plant_id}/roles",
    response_model=s.RoleNode,
    status_code=status.HTTP_201_CREATED,
    operation_id="adminCreateRole",
)
def create_role(plant_id: uuid.UUID, body: s.RoleCreate, session: DB, admin: Admin) -> dict[str, Any]:
    role = service.create_role(session, admin, plant_id, body.model_dump())
    return _node(session, plant_id, role.id)


@router.patch("/plants/{plant_id}/roles/{role_id}", response_model=s.RoleNode, operation_id="adminUpdateRole")
def update_role(
    plant_id: uuid.UUID, role_id: uuid.UUID, body: s.RoleChange, session: DB, admin: Admin
) -> dict[str, Any]:
    service.update_role(session, admin, plant_id, role_id, body.model_dump(exclude_unset=True))
    return _node(session, plant_id, role_id)


@router.put(
    "/plants/{plant_id}/roles/{role_id}/switches", response_model=s.RoleNode, operation_id="adminSetRoleSwitches"
)
def set_role_switches(
    plant_id: uuid.UUID, role_id: uuid.UUID, body: s.RoleSwitches, session: DB, admin: Admin
) -> dict[str, Any]:
    service.set_role_switches(session, admin, plant_id, role_id, body.switches)
    return _node(session, plant_id, role_id)


@router.delete(
    "/plants/{plant_id}/roles/{role_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="adminDeleteRole",
)
def delete_role(plant_id: uuid.UUID, role_id: uuid.UUID, session: DB, admin: Admin) -> Response:
    service.delete_role(session, admin, plant_id, role_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- rewards (levels, badges, certificates)
def _reward(r: Any) -> dict[str, Any]:
    return {"id": str(r.id), "code": r.code, "name": r.name, "kind": r.kind, "order": r.sort_order}


@router.get("/plants/{plant_id}/rewards", operation_id="adminListRewards")
def list_rewards(plant_id: uuid.UUID, session: DB, admin: Admin) -> dict[str, Any]:
    from app.modules.masters import service as ms

    service.get_plant(session, plant_id)
    return {"data": [_reward(r) for r in session.scalars(ms.list_outcomes(plant_id))]}


@router.post("/plants/{plant_id}/rewards", status_code=status.HTTP_201_CREATED, operation_id="adminCreateReward")
def create_reward(plant_id: uuid.UUID, body: dict[str, Any], session: DB, admin: Admin) -> dict[str, Any]:
    from app.modules.masters import service as ms

    service.get_plant(session, plant_id)
    kind = body.get("kind")
    if kind not in ("Level", "Badge", "Certificate"):
        raise ProblemError(422, "validation", "Pick Level, Badge or Certificate")
    # No "valid for": a reward lasts as long as the training's "Expires in" (issue 2). Stored as 0.
    return _reward(
        ms.create_outcome(session, plant_id, None, str(body.get("name") or ""), kind, int(body.get("order") or 0), 0)
    )


@router.patch("/plants/{plant_id}/rewards/{reward_id}", operation_id="adminUpdateReward")
def update_reward(
    plant_id: uuid.UUID, reward_id: uuid.UUID, body: dict[str, Any], session: DB, admin: Admin
) -> dict[str, Any]:
    from app.modules.masters import service as ms

    ch: dict[str, Any] = {k: body[k] for k in ("name", "kind", "order") if k in body}
    return _reward(ms.update_outcome(session, plant_id, reward_id, ch))


@router.delete(
    "/plants/{plant_id}/rewards/{reward_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="adminDeleteReward",
)
def delete_reward(plant_id: uuid.UUID, reward_id: uuid.UUID, session: DB, admin: Admin) -> Response:
    from app.modules.masters import service as ms

    ms.delete_outcome(session, plant_id, reward_id, None)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/plants/{plant_id}/users", response_model=s.Page[s.AdminUser], operation_id="adminListUsers")
def list_users(
    plant_id: uuid.UUID, session: DB, admin: Admin, cursor: Cursor = None, limit: Limit = DEFAULT_LIMIT
) -> dict[str, Any]:
    service.get_plant(session, plant_id)
    rows, page = page_query(session, service.users_query(plant_id), cursor, limit)
    return {"data": service.users_out(session, rows), "page": page}


@router.post(
    "/plants/{plant_id}/users",
    response_model=s.AdminUser,
    status_code=status.HTTP_201_CREATED,
    operation_id="adminCreateUser",
)
def create_user(plant_id: uuid.UUID, body: s.UserInput, session: DB, admin: Admin) -> dict[str, Any]:
    user = service.create_user(session, admin, plant_id, body.model_dump())
    return service.users_out(session, [user])[0]


@router.patch("/plants/{plant_id}/users/{user_id}", response_model=s.AdminUser, operation_id="adminUpdateUser")
def update_user(plant_id: uuid.UUID, user_id: uuid.UUID, body: s.UserPatch, session: DB, admin: Admin) -> Any:
    user = service.update_user(session, admin, plant_id, user_id, body.model_dump(exclude_unset=True))
    return service.users_out(session, [user])[0]


@router.delete(
    "/plants/{plant_id}/users/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="adminDeleteUser",
)
def delete_user(plant_id: uuid.UUID, user_id: uuid.UUID, session: DB, admin: Admin) -> Response:
    service.delete_user(session, admin, plant_id, user_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/plants/{plant_id}/users/{user_id}/roles/{user_role_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="adminRemoveUserRole",
)
def remove_user_role(
    plant_id: uuid.UUID, user_id: uuid.UUID, user_role_id: uuid.UUID, session: DB, admin: Admin
) -> Response:
    service.remove_user_role(session, admin, plant_id, user_id, user_role_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- uploads
async def _multipart(request: Request) -> tuple[dict[str, str], dict[str, tuple[str, bytes]]]:
    body = await request.body()
    limit = get_settings().import_max_bytes
    if len(body) > limit:
        raise ProblemError(413, "validation-failed", f"the file is larger than {limit // (1024 * 1024)} MB")
    return parse_multipart(request.headers.get("content-type", ""), body)


_UPLOAD_DOC: dict[str, Any] = {
    "requestBody": {
        "required": True,
        "content": {
            "multipart/form-data": {
                "schema": {
                    "type": "object",
                    "required": ["file"],
                    "properties": {"file": {"type": "string", "format": "binary"}},
                }
            }
        },
    }
}


@router.post(
    "/plants/{plant_id}/hr-imports",
    response_model=s.HrImportResult,
    operation_id="adminImportHr",
    openapi_extra=_UPLOAD_DOC,
)
async def import_hr(plant_id: uuid.UUID, request: Request, session: DB, admin: Admin) -> Any:
    _, files = await _multipart(request)
    if "file" not in files or not files["file"][1]:
        raise service.invalid("file", "attach the HR file (.csv)")
    data = files["file"][1]
    return await run_in_threadpool(service.import_hr, session, admin, plant_id, data)


def _read(field: str, data: bytes) -> dict[str, list[Row]]:
    try:
        return read_workbook(data)
    except XlsxError as exc:
        raise service.invalid(field, str(exc)) from exc


@router.post(
    "/plants/{plant_id}/station-imports",
    response_model=s.StationPreview,
    status_code=status.HTTP_201_CREATED,
    operation_id="adminUploadStations",
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["shop_id", "file"],
                        "properties": {
                            "shop_id": {"type": "string", "format": "uuid"},
                            "file": {"type": "string", "format": "binary"},
                        },
                    }
                }
            },
        }
    },
)
async def upload_stations(plant_id: uuid.UUID, request: Request, session: DB, admin: Admin) -> Any:
    fields, files = await _multipart(request)
    try:
        shop_id = uuid.UUID(fields.get("shop_id", ""))
    except ValueError as exc:
        raise service.invalid("shop_id", "pick the shop") from exc

    def work() -> Any:
        books, names = service.books_from_files(files, _read)
        return service.upload_stations(session, admin, plant_id, shop_id, books, names)

    return await run_in_threadpool(work)


@router.post(
    "/plants/{plant_id}/station-imports/{import_id}/apply",
    response_model=s.StationApplied,
    operation_id="adminApplyStations",
)
def apply_stations(
    plant_id: uuid.UUID, import_id: uuid.UUID, session: DB, admin: Admin, body: s.StationApply | None = None
) -> Any:
    accept = body.accept_check_keys if body is not None else None
    return service.apply_stations(session, admin, plant_id, import_id, accept)


# ---------------------------------------------------------------- catalogue
@router.get("/plants/{plant_id}/catalogue", response_model=s.Page[s.CatalogueEntry], operation_id="adminListCatalogue")
def list_catalogue(
    plant_id: uuid.UUID, session: DB, admin: Admin, cursor: Cursor = None, limit: Limit = DEFAULT_LIMIT
) -> dict[str, Any]:
    service.get_plant(session, plant_id)
    rows, page = page_query(session, service.catalogue_query(plant_id), cursor, limit)
    return {"data": [service.catalogue_out(c) for c in rows], "page": page}


@router.post(
    "/plants/{plant_id}/catalogue",
    response_model=s.CatalogueEntry,
    status_code=status.HTTP_201_CREATED,
    operation_id="adminCreateCatalogue",
)
def create_catalogue(plant_id: uuid.UUID, body: s.CatalogueInput, session: DB, admin: Admin) -> dict[str, Any]:
    return service.catalogue_out(service.create_entry(session, admin, plant_id, body.model_dump()))


@router.patch(
    "/plants/{plant_id}/catalogue/{entry_id}", response_model=s.CatalogueEntry, operation_id="adminUpdateCatalogue"
)
def update_catalogue(
    plant_id: uuid.UUID, entry_id: uuid.UUID, body: s.CataloguePatch, session: DB, admin: Admin
) -> dict[str, Any]:
    c = service.update_entry(session, admin, plant_id, entry_id, body.model_dump(exclude_unset=True))
    return service.catalogue_out(c)


@router.delete(
    "/plants/{plant_id}/catalogue/{entry_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="adminDeleteCatalogue",
)
def delete_catalogue(plant_id: uuid.UUID, entry_id: uuid.UUID, session: DB, admin: Admin) -> Response:
    service.delete_entry(session, admin, plant_id, entry_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
