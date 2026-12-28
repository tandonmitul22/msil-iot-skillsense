"""Org endpoints: plants, shops, roles and permissions, users, user roles, jobs (openapi tags Org, Masters, Jobs)."""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, get_current_user, require_roles
from app.core.db import get_session
from app.modules.org import jobs, service
from app.modules.org.access import authorize, get_shop, role_rows, roles_in, staff_plant
from app.modules.org.models import AppUser, Plant, Role, Shop, UserRole
from app.modules.org.paging import paginate
from app.modules.org.schemas import AppUser as AppUserOut
from app.modules.org.schemas import (
    JobName,
    JobRun,
    JobRunInput,
    JobStatus,
    Page,
    RoleInput,
    RolePatch,
    RolePermissions,
    UserRoleInput,
)
from app.modules.org.schemas import Plant as PlantOut
from app.modules.org.schemas import Role as RoleOut
from app.modules.org.schemas import Shop as ShopOut
from app.modules.org.schemas import UserRole as UserRoleOut

router = APIRouter()
DB = Annotated[Session, Depends(get_session)]
User = Annotated[CurrentUser, Depends(get_current_user)]
Cursor = Annotated[str | None, Query(max_length=512)]
Limit = Annotated[int, Query(ge=1, le=200)]
MASTERS_ROLES = ("central", "pctl")
ROSTER_ROLES = ("central", "pctl", "sadmin")
Masters = Annotated[CurrentUser, Depends(require_roles(*MASTERS_ROLES))]
Roster = Annotated[CurrentUser, Depends(require_roles(*ROSTER_ROLES))]
Jobs = Annotated[CurrentUser, Depends(require_roles("central", "pctl", "sadmin", "hr"))]


def _uid(user: CurrentUser) -> uuid.UUID:
    return uuid.UUID(user.user_id)


# ---------------------------------------------------------------- plants, shops
@router.get("/plants", tags=["Org"], response_model=Page[PlantOut], operation_id="listPlants")
def list_plants(session: DB, user: User, cursor: Cursor = None, limit: Limit = 50) -> dict[str, Any]:
    pid = staff_plant(user, uuid.UUID(user.plant_id))
    rows, page = paginate(
        session, service.plants_query(pid), sort_col=Plant.code, id_col=Plant.id, cursor=cursor, limit=limit
    )
    return {"data": rows, "page": page}


@router.get("/plants/{plant_id}/shops", tags=["Org"], response_model=Page[ShopOut], operation_id="listShops")
def list_shops(
    plant_id: uuid.UUID, session: DB, user: User, cursor: Cursor = None, limit: Limit = 50
) -> dict[str, Any]:
    staff_plant(user, plant_id)
    rows, page = paginate(
        session, service.shops_query(plant_id), sort_col=Shop.code, id_col=Shop.id, cursor=cursor, limit=limit
    )
    return {"data": rows, "page": page}


# ---------------------------------------------------------------- roles
@router.get("/plants/{plant_id}/roles", tags=["Masters"], response_model=Page[RoleOut], operation_id="listRoles")
def list_roles(
    plant_id: uuid.UUID, session: DB, user: User, cursor: Cursor = None, limit: Limit = 50
) -> dict[str, Any]:
    staff_plant(user, plant_id)
    rows, page = paginate(
        session, service.roles_query(plant_id), sort_col=Role.code, id_col=Role.id, cursor=cursor, limit=limit
    )
    caps = service.caps_by_role(session, [r.id for r in rows])
    return {"data": [service.role_out(r, caps[r.id]) for r in rows], "page": page}


@router.post(
    "/plants/{plant_id}/roles",
    tags=["Masters"],
    response_model=RoleOut,
    status_code=status.HTTP_201_CREATED,
    operation_id="createRole",
)
def create_role(plant_id: uuid.UUID, body: RoleInput, session: DB, user: Masters) -> dict[str, Any]:
    staff_plant(user, plant_id)
    authorize(session, user, plant_id, roles=MASTERS_ROLES, cap="masters")
    role = service.create_role(session, plant_id, _uid(user), code=body.code, name=body.name, scope=body.scope)
    return service.role_out(role, [])


@router.patch("/plants/{plant_id}/roles/{role_id}", tags=["Masters"], response_model=RoleOut, operation_id="updateRole")
def update_role(plant_id: uuid.UUID, role_id: uuid.UUID, body: RolePatch, session: DB, user: Masters) -> dict[str, Any]:
    staff_plant(user, plant_id)
    authorize(session, user, plant_id, roles=MASTERS_ROLES, cap="masters")
    role = service.update_role(session, plant_id, role_id, name=body.name, scope=body.scope)
    return service.role_out(role, service.caps_by_role(session, [role.id])[role.id])


@router.delete(
    "/plants/{plant_id}/roles/{role_id}",
    tags=["Masters"],
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="deleteRole",
)
def delete_role(plant_id: uuid.UUID, role_id: uuid.UUID, session: DB, user: Masters) -> Response:
    staff_plant(user, plant_id)
    authorize(session, user, plant_id, roles=MASTERS_ROLES, cap="masters")
    service.delete_role(session, plant_id, role_id, _uid(user))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put(
    "/plants/{plant_id}/roles/{role_id}/permissions",
    tags=["Masters"],
    response_model=RoleOut,
    operation_id="setRolePermissions",
)
def set_role_permissions(
    plant_id: uuid.UUID, role_id: uuid.UUID, body: RolePermissions, session: DB, user: Masters
) -> dict[str, Any]:
    staff_plant(user, plant_id)
    authorize(session, user, plant_id, roles=MASTERS_ROLES, cap="masters")
    role = service.set_role_caps(session, plant_id, role_id, body.caps, _uid(user))
    return service.role_out(role, service.caps_by_role(session, [role.id])[role.id])


# ---------------------------------------------------------------- users and roster
@router.get("/plants/{plant_id}/users", tags=["Masters"], response_model=Page[AppUserOut], operation_id="listUsers")
def list_users(
    plant_id: uuid.UUID,
    session: DB,
    user: User,
    role_id: uuid.UUID | None = None,
    shop_id: uuid.UUID | None = None,
    q: Annotated[str | None, Query(max_length=100)] = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> dict[str, Any]:
    staff_plant(user, plant_id)
    stmt = service.users_query(plant_id, role_id=role_id, shop_id=shop_id, q=q)
    rows, page = paginate(session, stmt, sort_col=AppUser.name, id_col=AppUser.id, cursor=cursor, limit=limit)
    return {"data": rows, "page": page}


@router.get(
    "/plants/{plant_id}/user-roles", tags=["Masters"], response_model=Page[UserRoleOut], operation_id="listUserRoles"
)
def list_user_roles(
    plant_id: uuid.UUID,
    session: DB,
    user: User,
    shop_id: uuid.UUID | None = None,
    role_id: uuid.UUID | None = None,
    user_id: uuid.UUID | None = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> dict[str, Any]:
    staff_plant(user, plant_id)
    stmt = service.user_roles_query(plant_id, shop_id=shop_id, role_id=role_id, user_id=user_id)
    rows, page = paginate(session, stmt, sort_col=UserRole.id, id_col=UserRole.id, cursor=cursor, limit=limit)
    return {"data": rows, "page": page}


def _held_in(session: Session, user: CurrentUser, plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> set[str]:
    return roles_in(role_rows(session, _uid(user), plant_id), shop_id)


@router.post(
    "/plants/{plant_id}/user-roles",
    tags=["Masters"],
    response_model=UserRoleOut,
    status_code=status.HTTP_201_CREATED,
    operation_id="addUserRole",
)
def add_user_role(plant_id: uuid.UUID, body: UserRoleInput, session: DB, user: Roster) -> UserRole:
    staff_plant(user, plant_id)
    if body.shop_id is not None:
        get_shop(session, plant_id, body.shop_id)
    held = authorize(session, user, plant_id, roles=ROSTER_ROLES, shop_id=body.shop_id)
    return service.add_user_role(
        session, plant_id, _uid(user), held, user_id=body.user_id, role_id=body.role_id, shop_id=body.shop_id
    )


@router.delete(
    "/plants/{plant_id}/user-roles/{user_role_id}",
    tags=["Masters"],
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="removeUserRole",
)
def remove_user_role(plant_id: uuid.UUID, user_role_id: uuid.UUID, session: DB, user: Roster) -> Response:
    staff_plant(user, plant_id)
    ur = service.get_user_role(session, plant_id, user_role_id)
    held = authorize(session, user, plant_id, roles=ROSTER_ROLES, shop_id=ur.shop_id)
    service.remove_user_role(session, plant_id, ur, _uid(user), held)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- jobs
@router.get("/plants/{plant_id}/jobs/{job_name}", tags=["Jobs"], response_model=JobStatus, operation_id="getJobStatus")
def get_job_status(plant_id: uuid.UUID, job_name: JobName, session: DB, user: User) -> dict[str, Any]:
    staff_plant(user, plant_id)
    spec = jobs.job_spec(job_name)
    run = jobs.last_run(session, job_name, plant_id)
    return {
        "job": job_name,
        "last_run_at": (run.finished_at or run.started_at) if run else None,
        "last_result": run.summary if run else None,
        "pending": run.pending if run else None,
        "schedule": spec.schedule,
    }


@router.post(
    "/plants/{plant_id}/jobs/{job_name}/runs",
    tags=["Jobs"],
    response_model=JobRun,
    status_code=status.HTTP_202_ACCEPTED,
    operation_id="runJob",
)
def run_job(
    plant_id: uuid.UUID, job_name: JobName, session: DB, user: Jobs, body: JobRunInput | None = None
) -> dict[str, Any]:
    staff_plant(user, plant_id)
    shop_id = body.shop_id if body else None
    if shop_id is not None:
        get_shop(session, plant_id, shop_id)
    spec = jobs.job_spec(job_name)
    authorize(session, user, plant_id, roles=spec.roles, shop_id=shop_id)
    run = jobs.run_job(session, job_name, plant_id, shop_id=shop_id, started_by=_uid(user))
    return {
        "run_id": run.id,
        "job": run.job_name,
        "status": run.status,
        "started_at": run.started_at,
        "finished_at": run.finished_at,
        "summary": run.summary,
    }
