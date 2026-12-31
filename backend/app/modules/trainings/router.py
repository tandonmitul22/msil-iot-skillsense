"""Training endpoints (openapi tag Trainings)."""

from __future__ import annotations

import uuid
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Query, Request, Response, status
from fastapi import Path as PathParam
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.auth.deps import CurrentUser, check_plant, require_roles
from app.core.config import get_settings
from app.core import fnstate
from app.core.db import get_session
from app.modules.approvals.service import Actor, actor_for
from app.modules.approvals.shared import forbidden, invalid
from app.modules.trainings import schemas, service, upload

router = APIRouter(tags=["Trainings"])
DB = Annotated[Session, Depends(get_session)]
AnyUser = Annotated[CurrentUser, Depends(require_roles())]
Editor = Annotated[CurrentUser, Depends(require_roles("central", "pctl", "vic", "sadmin"))]
Heads = Annotated[CurrentUser, Depends(require_roles("central", "pctl", "sadmin"))]
FlowEditor = Annotated[CurrentUser, Depends(require_roles("central", "pctl", "sadmin", "tm", "vic"))]
Uploader = Annotated[CurrentUser, Depends(require_roles("central", "pctl", "vic", "sadmin", "ct"))]
Limit = Annotated[int, Query(ge=1, le=200)]
IfMatch = Annotated[str | None, Header(alias="If-Match")]
REFRESHER_ROLES = {"central", "pctl", "vic", "sadmin", "cc"}


def _actor(db: Session, user: CurrentUser, plant_id: uuid.UUID) -> Actor:
    check_plant(user, str(plant_id))
    return actor_for(db, user.user_id, user.roles)


def _doc(db: Session, plant_id: uuid.UUID, t: Any, response: Response) -> dict[str, Any]:
    out = service.one_out(db, plant_id, t)
    response.headers["ETag"] = out["meta"]["etag"]
    return out


def _content(body: schemas.TrainingContent) -> dict[str, Any]:
    return body.model_dump(mode="json", exclude={"code", "templates", "refresher_id"})


@router.get("/plants/{plant_id}/trainings", response_model=schemas.TrainingPage, operation_id="listTrainings")
def list_trainings(
    plant_id: uuid.UUID,
    user: AnyUser,
    db: DB,
    shop_id: uuid.UUID | None = None,
    state: schemas.DocState | None = None,
    code: str | None = None,
    live_only: bool = False,
    category_id: uuid.UUID | None = None,
    main_head_id: uuid.UUID | None = None,
    cursor: str | None = None,
    limit: Limit = 50,
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = service.list_trainings(
        db, plant_id, shop_id, state, code, live_only, category_id, main_head_id, cursor, limit
    )
    return {"data": data, "page": page}


@router.post(
    "/plants/{plant_id}/trainings",
    response_model=schemas.TrainingDocument,
    status_code=status.HTTP_201_CREATED,
    operation_id="createTraining",
)
def create_training(
    plant_id: uuid.UUID, body: schemas.TrainingCreate, user: Editor, db: DB, response: Response
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    data = body.model_dump(mode="json")
    data["content"] = _content(body.content) | ({"code": body.content.code} if body.content.code else {})
    t = service.create_training(db, plant_id, actor, data)
    return _doc(db, plant_id, t, response)


@router.get(
    "/plants/{plant_id}/trainings/{training_id}", response_model=schemas.TrainingDocument, operation_id="getTraining"
)
def get_training(
    plant_id: uuid.UUID, training_id: uuid.UUID, user: AnyUser, db: DB, response: Response
) -> dict[str, Any]:
    check_plant(user, str(plant_id))
    return _doc(db, plant_id, service.get_header(db, plant_id, training_id), response)


@router.put(
    "/plants/{plant_id}/trainings/{training_id}/draft",
    response_model=schemas.TrainingDocument,
    operation_id="saveTrainingDraft",
)
def save_draft(
    plant_id: uuid.UUID,
    training_id: uuid.UUID,
    body: schemas.TrainingContent,
    user: Editor,
    db: DB,
    response: Response,
    if_match: IfMatch = None,
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    t = service.save_draft(db, plant_id, actor, training_id, _content(body), if_match)
    return _doc(db, plant_id, t, response)


@router.delete(
    "/plants/{plant_id}/trainings/{training_id}/draft",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="discardTrainingDraft",
)
def discard_draft(
    plant_id: uuid.UUID, training_id: uuid.UUID, user: Editor, db: DB, if_match: IfMatch = None
) -> Response:
    actor = _actor(db, user, plant_id)
    service.discard_draft(db, plant_id, actor, training_id, if_match)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/plants/{plant_id}/trainings/{training_id}/draft/restore",
    response_model=schemas.TrainingDocument,
    status_code=status.HTTP_201_CREATED,
    operation_id="restoreTrainingVersion",
)
def restore(
    plant_id: uuid.UUID, training_id: uuid.UUID, body: schemas.RestoreInput, user: Editor, db: DB, response: Response
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    return _doc(db, plant_id, service.restore(db, plant_id, actor, training_id, body.version, body.minor), response)


@router.post(
    "/plants/{plant_id}/trainings/{training_id}/closure",
    response_model=schemas.TrainingDocument,
    status_code=status.HTTP_201_CREATED,
    operation_id="closeTraining",
)
def close(plant_id: uuid.UUID, training_id: uuid.UUID, user: Editor, db: DB, response: Response) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    t, warning = service.close(db, plant_id, actor, training_id)
    if warning:
        response.headers["Warning"] = '299 - "' + warning.replace('"', "'") + '"'
    return _doc(db, plant_id, t, response)


@router.put(
    "/plants/{plant_id}/trainings/{training_id}/workflow",
    response_model=schemas.TrainingDocument,
    operation_id="setTrainingWorkflow",
)
def set_workflow(
    plant_id: uuid.UUID,
    training_id: uuid.UUID,
    body: schemas.TrainingWorkflowInput,
    user: FlowEditor,
    db: DB,
    response: Response,
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    flow = body.flow.model_dump(mode="json", exclude_none=True) if body.flow else None
    return _doc(db, plant_id, service.set_workflow(db, plant_id, actor, training_id, flow, body.templates), response)


@router.put(
    "/plants/{plant_id}/trainings/{training_id}/draft/categories/{category_id}",
    response_model=schemas.TrainingDocument,
    operation_id="setTrainingCategory",
)
def set_category(
    plant_id: uuid.UUID,
    training_id: uuid.UUID,
    category_id: uuid.UUID,
    body: schemas.CategoryToggleInput,
    user: Editor,
    db: DB,
    response: Response,
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    return _doc(
        db, plant_id, service.set_category(db, plant_id, actor, training_id, category_id, body.applies), response
    )


@router.post(
    "/plants/{plant_id}/trainings/{training_id}/refresher",
    response_model=schemas.TrainingDocument,
    operation_id="createRefresherTraining",
)
def make_refresher(
    plant_id: uuid.UUID, training_id: uuid.UUID, user: AnyUser, db: DB, response: Response
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    main = service.get_header(db, plant_id, training_id)
    by_role = fnstate.granted() or (bool(set(user.roles) & REFRESHER_ROLES) and not fnstate.denied())
    if not by_role and not service.holds_evaluator(
        db, plant_id, uuid.UUID(user.user_id), main
    ):
        raise forbidden("role not allowed")
    return _doc(db, plant_id, service.make_refresher(db, plant_id, actor, main), response)


@router.post(
    "/plants/{plant_id}/trainings/{training_id}/refresher/sync",
    response_model=schemas.TrainingDocument,
    operation_id="syncRefresherTraining",
)
def sync_refresher(
    plant_id: uuid.UUID, training_id: uuid.UUID, user: Editor, db: DB, response: Response
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    t, labels = service.sync_refresher(db, plant_id, actor, training_id)
    response.headers["X-Overwritten"] = ", ".join(labels)
    return _doc(db, plant_id, t, response)


@router.get(
    "/plants/{plant_id}/trainings/{training_id}/versions",
    response_model=schemas.VersionPage,
    operation_id="listTrainingVersions",
)
def list_versions(
    plant_id: uuid.UUID, training_id: uuid.UUID, user: AnyUser, db: DB, cursor: str | None = None, limit: Limit = 50
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = service.list_versions(db, plant_id, training_id, cursor, limit)
    return {"data": data, "page": page}


@router.get(
    "/plants/{plant_id}/trainings/{training_id}/versions/{version}",
    response_model=schemas.TrainingContent,
    operation_id="getTrainingVersion",
)
def get_version(
    plant_id: uuid.UUID, training_id: uuid.UUID, version: Annotated[int, PathParam(ge=1)], user: AnyUser, db: DB
) -> dict[str, Any]:
    check_plant(user, str(plant_id))
    return service.version_content(db, plant_id, training_id, version)


@router.get(
    "/plants/{plant_id}/trainings/{training_id}/log-entries",
    response_model=schemas.LogPage,
    operation_id="listTrainingLog",
)
def list_log(
    plant_id: uuid.UUID, training_id: uuid.UUID, user: AnyUser, db: DB, cursor: str | None = None, limit: Limit = 50
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = service.list_log(db, plant_id, training_id, cursor, limit)
    return {"data": data, "page": page}


@router.get(
    "/plants/{plant_id}/trainings/{training_id}/materials",
    response_model=schemas.MaterialPage,
    operation_id="listMaterials",
)
def list_materials(
    plant_id: uuid.UUID, training_id: uuid.UUID, user: AnyUser, db: DB, cursor: str | None = None, limit: Limit = 50
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = service.list_materials(db, plant_id, training_id, cursor, limit)
    return {"data": data, "page": page}


_MULTIPART = {
    "requestBody": {
        "required": True,
        "content": {
            "multipart/form-data": {
                "schema": {
                    "type": "object",
                    "required": ["file"],
                    "properties": {
                        "file": {"type": "string", "format": "binary", "description": "PPT, PPTX or PDF, max 50 MB"},
                        "note": {"type": "string"},
                    },
                }
            }
        },
    }
}


@router.post(
    "/plants/{plant_id}/trainings/{training_id}/materials",
    response_model=schemas.MaterialVersion,
    status_code=status.HTTP_201_CREATED,
    operation_id="uploadMaterial",
    openapi_extra=_MULTIPART,
)
async def upload_material(
    plant_id: uuid.UUID, training_id: uuid.UUID, request: Request, user: Uploader, db: DB
) -> dict[str, Any]:
    actor = await run_in_threadpool(_actor, db, user, plant_id)
    t = await run_in_threadpool(service.check_material_target, db, plant_id, training_id, actor)
    root = Path(get_settings().upload_dir)
    cap = get_settings().material_max_bytes
    too_big = f"the file is larger than {cap // (1024 * 1024)} MB"
    boundary = upload.boundary_of(request.headers.get("content-type"))
    tmp = await upload.receive_to_temp(request.stream(), root / "tmp", cap + 1024 * 1024, too_big)
    try:
        parts = upload.split_multipart(tmp, boundary)
        file_part = next((p for p in parts if p.name == "file" and p.filename), None)
        if file_part is None:
            raise invalid("the form needs a file field")
        if file_part.size > cap:
            raise invalid(too_big)
        if not service.material_kind_ok(file_part.filename or "", upload.read_part(tmp, file_part, 8)):
            raise invalid("slides must be a PPT, PPTX or PDF file")
        note_part = next((p for p in parts if p.name == "note"), None)
        note = upload.read_part(tmp, note_part, 2000).decode("utf-8", "replace") if note_part else None
        n = await run_in_threadpool(service.next_material_version, db, t.id)
        rel = f"trainings/{t.id}/v{n}_{service.safe_name(file_part.filename or 'slides')}"
        upload.copy_part(tmp, file_part, root / rel)
    finally:
        tmp.unlink(missing_ok=True)
    m = await run_in_threadpool(service.add_material, db, plant_id, actor, t, n, rel, note)
    return await run_in_threadpool(service.material_out, db, m)


@router.get(
    "/plants/{plant_id}/trainings/{training_id}/materials/{material_version}/file",
    operation_id="downloadMaterial",
    response_class=FileResponse,
    responses={200: {"content": {"application/octet-stream": {"schema": {"type": "string", "format": "binary"}}}}},
)
def download_material(
    plant_id: uuid.UUID, training_id: uuid.UUID, material_version: int, user: AnyUser, db: DB
) -> FileResponse:
    check_plant(user, str(plant_id))
    path, name = service.material_file(db, plant_id, training_id, material_version, get_settings().upload_dir)
    return FileResponse(path, media_type="application/octet-stream", filename=name)


@router.post(
    "/plants/{plant_id}/training-submissions",
    response_model=schemas.ChangeResult,
    status_code=status.HTTP_201_CREATED,
    operation_id="submitTrainings",
)
def submit(plant_id: uuid.UUID, body: schemas.TrainingSubmissionInput, user: Editor, db: DB) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    req = service.submit(db, plant_id, actor, body.training_ids, body.reason)
    return {
        "status": "pending" if req.status == "pending" else "done",
        "approval_request_id": req.id,
        "resource_id": body.training_ids[0] if len(body.training_ids) == 1 else None,
    }


@router.get(
    "/plants/{plant_id}/shops/{shop_id}/main-heads", response_model=schemas.MainHeadPage, operation_id="listMainHeads"
)
def list_heads(
    plant_id: uuid.UUID, shop_id: uuid.UUID, user: AnyUser, db: DB, cursor: str | None = None, limit: Limit = 50
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    from app.modules.approvals import org
    from app.modules.approvals.shared import page_list

    org.shop_row(db, plant_id, shop_id)
    data, page = page_list([service.head_out(h) for h in service.ensure_heads(db, plant_id, shop_id)], cursor, limit)
    return {"data": data, "page": page}


@router.put(
    "/plants/{plant_id}/shops/{shop_id}/main-heads", response_model=list[schemas.MainHead], operation_id="setMainHeads"
)
def set_heads(
    plant_id: uuid.UUID, shop_id: uuid.UUID, body: schemas.MainHeadsInput, user: Heads, db: DB
) -> list[dict[str, Any]]:
    actor = _actor(db, user, plant_id)
    heads = service.set_heads(db, plant_id, actor, shop_id, [h.model_dump(mode="json") for h in body.heads])
    return [service.head_out(h) for h in heads]


@router.post(
    "/plants/{plant_id}/shops/{shop_id}/main-heads/{head_id}/remove",
    response_model=schemas.MainHeadRemoveResult,
    operation_id="removeMainHead",
)
def remove_head(
    plant_id: uuid.UUID, shop_id: uuid.UUID, head_id: uuid.UUID, body: schemas.MainHeadRemoveInput, user: Heads, db: DB
) -> dict[str, Any]:
    """Remove one list section: move its trainings to other sections, or remove them too."""
    actor = _actor(db, user, plant_id)
    return service.remove_head(db, plant_id, actor, shop_id, head_id, body.move, body.remove_trainings)


@router.get(
    "/plants/{plant_id}/shops/{shop_id}/training-suggestions",
    response_model=schemas.SuggestionPage,
    operation_id="listTrainingSuggestions",
)
def list_suggestions(
    plant_id: uuid.UUID, shop_id: uuid.UUID, user: AnyUser, db: DB, cursor: str | None = None, limit: Limit = 50
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    from app.modules.approvals.shared import page_list

    data, page = page_list(service.suggestions(db, plant_id, shop_id), cursor, limit)
    return {"data": data, "page": page}


@router.post(
    "/plants/{plant_id}/shops/{shop_id}/dismissed-suggestions",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="dismissSuggestion",
)
def dismiss(plant_id: uuid.UUID, shop_id: uuid.UUID, body: schemas.DismissInput, user: Editor, db: DB) -> Response:
    actor = _actor(db, user, plant_id)
    service.dismiss(db, plant_id, actor, shop_id, body.suggestion_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
