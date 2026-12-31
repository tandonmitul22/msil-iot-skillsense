"""People endpoints: employees, removals, moves, overrides, retrains, profile, photo, imports, intake batches."""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable, Iterable
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, get_current_user, require_roles
from app.core.config import get_settings
from app.core.db import get_session
from app.core.errors import ProblemError
from app.modules.org.access import authorize, forbidden, is_trainee, plant_of, staff_plant
from app.modules.org.paging import paginate
from app.modules.org.schemas import Page
from app.modules.people import files, hr_review, service
from app.modules.people.models import Employee as EmployeeRow
from app.modules.people.models import IntakeBatch as IntakeBatchRow
from app.modules.people.schemas import (
    Employee,
    EmployeeImportResult,
    EmployeeInput,
    EmployeeMoveInput,
    EmployeePatch,
    EmployeeProfile,
    EmployeeRemovalInput,
    HrReview,
    HrReviewPage,
    HrReviewResolve,
    IntakeBatch,
    IntakeBatchInput,
    OverrideBulkInput,
    RetrainInput,
)

router = APIRouter(tags=["People"])
DB = Annotated[Session, Depends(get_session)]
User = Annotated[CurrentUser, Depends(get_current_user)]
Cursor = Annotated[str | None, Query(max_length=512)]
Limit = Annotated[int, Query(ge=1, le=200)]
PEOPLE_ROLES = ("central", "pctl", "sadmin", "cc", "sup", "lic", "hr")
RETRAIN_ROLES = (*PEOPLE_ROLES, "mgr")
PeopleUser = Annotated[CurrentUser, Depends(require_roles(*PEOPLE_ROLES))]
RetrainUser = Annotated[CurrentUser, Depends(require_roles(*RETRAIN_ROLES))]


def _uid(user: CurrentUser) -> uuid.UUID:
    return uuid.UUID(user.user_id)


def _authorize_shops(
    session: Session, user: CurrentUser, plant_id: uuid.UUID, shop_ids: Iterable[uuid.UUID], roles: tuple[str, ...]
) -> None:
    for sid in set(shop_ids):
        authorize(session, user, plant_id, roles=roles, cap="people", shop_id=sid)


def _read_or_self(user: CurrentUser, plant_id: uuid.UUID, employee_id: uuid.UUID) -> None:
    """x-roles ['@any', 'self']: staff of the plant, or the trainee themself."""
    plant_of(user, plant_id)
    if is_trainee(user) and user.user_id != str(employee_id):
        raise forbidden("a trainee may read only their own record")


def _body(max_bytes: Callable[[], int]) -> Callable[[Request], Awaitable[tuple[str | None, bytes]]]:
    async def read(request: Request) -> tuple[str | None, bytes]:
        cap = max_bytes()
        declared = request.headers.get("content-length")
        if declared and declared.isdigit() and int(declared) > cap + 64 * 1024:
            raise ProblemError(422, "validation-failed", f"The upload is larger than {cap // 1024} KB")
        chunks: list[bytes] = []
        size = 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > cap + 64 * 1024:  # room for the multipart framing
                raise ProblemError(422, "validation-failed", f"The upload is larger than {cap // 1024} KB")
            chunks.append(chunk)
        return request.headers.get("content-type"), b"".join(chunks)

    return read


PhotoBody = Annotated[tuple[str | None, bytes], Depends(_body(lambda: get_settings().photo_max_bytes))]
ImportBody = Annotated[tuple[str | None, bytes], Depends(_body(lambda: get_settings().import_max_bytes))]


def _one(session: Session, e: EmployeeRow) -> dict[str, Any]:
    return service.employees_out(session, [e])[0]


# ---------------------------------------------------------------- employees
@router.get("/plants/{plant_id}/employees", response_model=Page[Employee], operation_id="listEmployees")
def list_employees(
    plant_id: uuid.UUID,
    session: DB,
    user: User,
    shop_id: uuid.UUID | None = None,
    category_id: uuid.UUID | None = None,
    intake_batch_id: uuid.UUID | None = None,
    emp_no: Annotated[str | None, Query(max_length=32)] = None,
    q: Annotated[str | None, Query(max_length=100)] = None,
    pending: bool | None = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> dict[str, Any]:
    staff_plant(user, plant_id)
    stmt = service.employees_query(
        plant_id,
        shop_id=shop_id,
        category_id=category_id,
        intake_batch_id=intake_batch_id,
        emp_no=emp_no,
        q=q,
        pending=pending,
    )
    rows, page = paginate(session, stmt, sort_col=EmployeeRow.emp_no, id_col=EmployeeRow.id, cursor=cursor, limit=limit)
    return {"data": service.employees_out(session, rows), "page": page}


@router.post(
    "/plants/{plant_id}/employees",
    response_model=Employee,
    status_code=status.HTTP_201_CREATED,
    operation_id="createEmployee",
)
def create_employee(plant_id: uuid.UUID, body: EmployeeInput, session: DB, user: PeopleUser) -> dict[str, Any]:
    staff_plant(user, plant_id)
    authorize(session, user, plant_id, roles=PEOPLE_ROLES, cap="people", shop_id=body.shop_id)
    e = service.create_employee(
        session,
        plant_id,
        _uid(user),
        emp_no=body.emp_no,
        name=body.name,
        shop_id=body.shop_id,
        category_id=body.category_id,
        shift=body.shift,
        intake_batch_id=body.intake_batch_id,
        source=body.source,
    )
    return _one(session, e)


@router.get("/plants/{plant_id}/employees/{employee_id}", response_model=Employee, operation_id="getEmployee")
def get_employee(plant_id: uuid.UUID, employee_id: uuid.UUID, session: DB, user: User) -> dict[str, Any]:
    _read_or_self(user, plant_id, employee_id)
    return _one(session, service.get_employee(session, plant_id, employee_id))


@router.patch("/plants/{plant_id}/employees/{employee_id}", response_model=Employee, operation_id="updateEmployee")
def update_employee(
    plant_id: uuid.UUID, employee_id: uuid.UUID, body: EmployeePatch, session: DB, user: PeopleUser
) -> dict[str, Any]:
    staff_plant(user, plant_id)
    e = service.get_employee(session, plant_id, employee_id)
    authorize(session, user, plant_id, roles=PEOPLE_ROLES, cap="people", shop_id=e.shop_id)
    service.update_employee(session, plant_id, e, body.model_dump(exclude_unset=True))
    return _one(session, e)


@router.post(
    "/plants/{plant_id}/employee-removals",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="removeEmployees",
)
def remove_employees(plant_id: uuid.UUID, body: EmployeeRemovalInput, session: DB, user: PeopleUser) -> Response:
    staff_plant(user, plant_id)
    emps = service.employees_for(session, plant_id, body.employee_ids)
    _authorize_shops(session, user, plant_id, (e.shop_id for e in emps), PEOPLE_ROLES)
    service.remove_employees(session, emps, _uid(user))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/plants/{plant_id}/employee-moves",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="moveEmployees",
)
def move_employees(plant_id: uuid.UUID, body: EmployeeMoveInput, session: DB, user: PeopleUser) -> Response:
    staff_plant(user, plant_id)
    emps = service.employees_for(session, plant_id, body.employee_ids)
    _authorize_shops(session, user, plant_id, (e.shop_id for e in emps), PEOPLE_ROLES)
    service.move_employees(session, plant_id, emps, body.intake_batch_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put(
    "/plants/{plant_id}/employee-overrides",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="setEmployeeOverrides",
)
def set_employee_overrides(plant_id: uuid.UUID, body: OverrideBulkInput, session: DB, user: PeopleUser) -> Response:
    staff_plant(user, plant_id)
    emps = service.employees_for(session, plant_id, body.employee_ids)
    _authorize_shops(session, user, plant_id, (e.shop_id for e in emps), PEOPLE_ROLES)
    override = body.override.model_dump() if body.override else None
    service.set_overrides(session, plant_id, emps, body.training_ids, override, _uid(user))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/plants/{plant_id}/employees/{employee_id}/retrains",
    response_model=Employee,
    status_code=status.HTTP_201_CREATED,
    operation_id="markRetrain",
)
def mark_retrain(
    plant_id: uuid.UUID, employee_id: uuid.UUID, body: RetrainInput, session: DB, user: RetrainUser
) -> dict[str, Any]:
    staff_plant(user, plant_id)
    e = service.get_employee(session, plant_id, employee_id)
    authorize(session, user, plant_id, roles=RETRAIN_ROLES, cap="people", shop_id=e.shop_id)
    service.mark_retrain(session, plant_id, e, body.training_ids, body.reason, _uid(user))
    return _one(session, e)


# ---------------------------------------------------------------- profile and photo
def _photo_url(plant_id: uuid.UUID, employee_id: uuid.UUID) -> str:
    return f"/api/v1/plants/{plant_id}/employees/{employee_id}/photo"


@router.get(
    "/plants/{plant_id}/employees/{employee_id}/profile",
    response_model=EmployeeProfile,
    operation_id="getEmployeeProfile",
)
def get_employee_profile(plant_id: uuid.UUID, employee_id: uuid.UUID, session: DB, user: User) -> dict[str, Any]:
    _read_or_self(user, plant_id, employee_id)
    e = service.get_employee(session, plant_id, employee_id)
    return service.profile(session, e, _photo_url(plant_id, employee_id))


@router.get(
    "/plants/{plant_id}/employees/{employee_id}/photo",
    response_class=FileResponse,
    operation_id="getEmployeePhoto",
)
def get_employee_photo(plant_id: uuid.UUID, employee_id: uuid.UUID, session: DB, user: User) -> FileResponse:
    _read_or_self(user, plant_id, employee_id)
    e = service.get_employee(session, plant_id, employee_id)
    path = files.resolve_under(get_settings().upload_dir, e.photo_path) if e.photo_path else None
    if path is None:
        raise ProblemError(404, "not-found", "No photo")
    media = "image/png" if path.suffix == ".png" else "image/jpeg"
    return FileResponse(
        path, media_type=media, headers={"Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff"}
    )


@router.put(
    "/plants/{plant_id}/employees/{employee_id}/photo",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    operation_id="setEmployeePhoto",
)
def set_employee_photo(
    plant_id: uuid.UUID, employee_id: uuid.UUID, upload: PhotoBody, session: DB, user: PeopleUser
) -> Response:
    staff_plant(user, plant_id)
    e = service.get_employee(session, plant_id, employee_id)
    authorize(session, user, plant_id, roles=PEOPLE_ROLES, cap="people", shop_id=e.shop_id)
    part = files.parse_multipart(*upload).get("file")
    if part is None or not part.data:
        raise ProblemError(
            422,
            "validation-failed",
            "Send the photo in the field 'file'",
            errors=[{"field": "file", "message": "required"}],
        )
    if len(part.data) > get_settings().photo_max_bytes:
        raise ProblemError(
            422, "validation-failed", "The photo is larger than 2 MB", errors=[{"field": "file", "message": "max 2 MB"}]
        )
    rel = service.photo_rel_path(e, files.photo_kind(part.data))
    files.save_file(get_settings().upload_dir, rel, part.data)
    e.photo_path = rel
    session.flush()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- imports
@router.post(
    "/plants/{plant_id}/employee-imports",
    response_model=EmployeeImportResult,
    response_model_exclude_none=True,
    status_code=status.HTTP_201_CREATED,
    operation_id="importEmployees",
)
def import_employees(plant_id: uuid.UUID, upload: ImportBody, session: DB, user: PeopleUser) -> dict[str, Any]:
    staff_plant(user, plant_id)
    parts = files.parse_multipart(*upload)
    shop_part, file_part = parts.get("shop_id"), parts.get("file")
    try:
        shop_id = uuid.UUID(shop_part.data.decode().strip()) if shop_part else None
    except (ValueError, UnicodeDecodeError):
        shop_id = None
    if shop_id is None or file_part is None:
        raise ProblemError(
            422,
            "validation-failed",
            "Send shop_id and file",
            errors=[{"field": "shop_id" if shop_id is None else "file", "message": "required"}],
        )
    authorize(session, user, plant_id, roles=PEOPLE_ROLES, cap="people", shop_id=shop_id)
    rows = files.read_sheet(file_part.filename, file_part.data)
    return service.import_employees(session, plant_id, shop_id, _uid(user), rows)


# ---------------------------------------------------------------- intake batches
@router.get("/plants/{plant_id}/intake-batches", response_model=Page[IntakeBatch], operation_id="listIntakeBatches")
def list_intake_batches(
    plant_id: uuid.UUID,
    session: DB,
    user: User,
    shop_id: uuid.UUID | None = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> dict[str, Any]:
    staff_plant(user, plant_id)
    stmt = service.intake_batches_query(plant_id, shop_id)
    rows, page = paginate(
        session, stmt, sort_col=IntakeBatchRow.code, id_col=IntakeBatchRow.id, cursor=cursor, limit=limit
    )
    return {"data": rows, "page": page}


@router.post(
    "/plants/{plant_id}/intake-batches",
    response_model=IntakeBatch,
    status_code=status.HTTP_201_CREATED,
    operation_id="createIntakeBatch",
)
def create_intake_batch(plant_id: uuid.UUID, body: IntakeBatchInput, session: DB, user: PeopleUser) -> IntakeBatchRow:
    staff_plant(user, plant_id)
    authorize(session, user, plant_id, roles=PEOPLE_ROLES, cap="people", shop_id=body.shop_id)
    return service.create_intake_batch(
        session,
        plant_id,
        _uid(user),
        shop_id=body.shop_id,
        name=body.name,
        category_id=body.category_id,
        start_on=body.start_on,
        shift=body.shift,
    )


# ---------------------------------------------------------------- HR check list (issues 31, 32)
@router.get("/plants/{plant_id}/hr-reviews", response_model=HrReviewPage, operation_id="listHrReviews")
def list_hr_reviews(
    plant_id: uuid.UUID,
    session: DB,
    user: PeopleUser,
    status_: Annotated[Literal["open", "resolved", "ignored"] | None, Query(alias="status")] = None,
    shop_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    staff_plant(user, plant_id)
    authorize(session, user, plant_id, roles=PEOPLE_ROLES, cap="people", shop_id=shop_id)
    return {"data": [hr_review.review_out(r) for r in hr_review.list_reviews(session, plant_id, status_, shop_id)]}


@router.post(
    "/plants/{plant_id}/hr-reviews/{review_id}/resolve", response_model=HrReview, operation_id="resolveHrReview"
)
def resolve_hr_review(
    plant_id: uuid.UUID, review_id: uuid.UUID, body: HrReviewResolve, session: DB, user: PeopleUser
) -> dict[str, Any]:
    staff_plant(user, plant_id)
    r = hr_review.get_review(session, plant_id, review_id)
    authorize(session, user, plant_id, roles=PEOPLE_ROLES, cap="people", shop_id=body.shop_id or r.shop_id)
    return hr_review.review_out(hr_review.resolve(session, r, body.model_dump(), _uid(user)))
