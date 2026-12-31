"""Papers endpoints (docs/api/openapi.yaml tag Papers). Paths are relative to /api/v1."""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Query, Request, Response, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.auth.deps import CurrentUser, require_roles
from app.core.db import get_session
from app.modules.papers import media, schemas
from app.modules.papers import service as svc
from app.modules.papers.common import Actor
from app.modules.papers.http import actor_of, service_errors

router = APIRouter(tags=["Papers"])

AUTHORS = ("central", "vic", "sadmin", "ct", "cc", "qic", "sup", "lic", "hr")
# getPaper also lists @evaluator and @step_holder; those dynamic holders must hold one of these roles today.
READERS = (*AUTHORS, "mgr", "tm")

DB = Annotated[Session, Depends(get_session)]
Any_ = Annotated[CurrentUser, Depends(require_roles())]
Author = Annotated[CurrentUser, Depends(require_roles(*AUTHORS))]
Reader = Annotated[CurrentUser, Depends(require_roles(*READERS))]
IfMatch = Annotated[str, Header(alias="If-Match", description="ETag from the last read (meta.etag)")]
Cursor = Annotated[str | None, Query()]
Limit = Annotated[int, Query(ge=1, le=200)]
BASE = "/plants/{plant_id}"


def _doc(db: Session, paper: Any, actor: Actor, response: Response | None = None) -> dict[str, Any]:
    doc = svc.to_document(db, paper, actor)
    if response is not None:
        response.headers["ETag"] = doc["meta"]["etag"]
    return doc


@router.get(f"{BASE}/papers", response_model=schemas.PaperPage, operation_id="listPapers")
def list_papers(
    plant_id: uuid.UUID,
    user: Any_,
    db: DB,
    shop_id: uuid.UUID | None = None,
    training_id: uuid.UUID | None = None,
    assessment_id: uuid.UUID | None = None,
    variant: schemas.Variant | None = None,
    station_code: str | None = None,
    state: schemas.DocState | None = None,
    mine: bool = False,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        data, page = svc.list_papers(
            db,
            actor,
            shop_id=shop_id,
            training_id=training_id,
            assessment_id=assessment_id,
            variant=variant,
            station_code=station_code,
            state=state,
            mine=mine,
            cursor=cursor,
            limit=limit,
        )
    return {"data": data, "page": page}


@router.post(
    f"{BASE}/papers",
    response_model=schemas.PaperDocument,
    status_code=status.HTTP_201_CREATED,
    operation_id="startPaper",
)
def start_paper(
    plant_id: uuid.UUID, body: schemas.PaperCreate, user: Author, db: DB, response: Response
) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        p = svc.start_paper(
            db,
            actor,
            shop_id=body.shop_id,
            variant=body.variant,
            training_id=body.training_id,
            assessment_id=body.assessment_id,
            station_code=body.station_code,
            copy_from_paper_id=body.copy_from_paper_id,
        )
        return _doc(db, p, actor, response)


@router.get(f"{BASE}/papers/{{paper_id}}", response_model=schemas.PaperDocument, operation_id="getPaper")
def get_paper(plant_id: uuid.UUID, paper_id: uuid.UUID, user: Reader, db: DB, response: Response) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        return _doc(db, svc.get_paper(db, plant_id, paper_id), actor, response)


@router.put(f"{BASE}/papers/{{paper_id}}/draft", response_model=schemas.PaperDocument, operation_id="savePaperDraft")
def save_paper_draft(
    plant_id: uuid.UUID,
    paper_id: uuid.UUID,
    body: schemas.PaperContent,
    if_match: IfMatch,
    user: Author,
    db: DB,
    response: Response,
) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        return _doc(db, svc.save_draft(db, actor, paper_id, body, if_match), actor, response)


@router.delete(
    f"{BASE}/papers/{{paper_id}}/draft", status_code=status.HTTP_204_NO_CONTENT, operation_id="discardPaperDraft"
)
def discard_paper_draft(plant_id: uuid.UUID, paper_id: uuid.UUID, if_match: IfMatch, user: Author, db: DB) -> Response:
    actor = actor_of(user, plant_id)
    with service_errors():
        svc.discard_draft(db, actor, paper_id, if_match)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    f"{BASE}/papers/{{paper_id}}/draft/restore",
    response_model=schemas.PaperDocument,
    status_code=status.HTTP_201_CREATED,
    operation_id="restorePaperVersion",
)
def restore_paper_version(
    plant_id: uuid.UUID, paper_id: uuid.UUID, body: schemas.RestoreInput, user: Author, db: DB, response: Response
) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        return _doc(db, svc.restore_version(db, actor, paper_id, body.version, body.minor), actor, response)


@router.get(
    f"{BASE}/papers/{{paper_id}}/versions", response_model=schemas.VersionPage, operation_id="listPaperVersions"
)
def list_paper_versions(
    plant_id: uuid.UUID, paper_id: uuid.UUID, user: Reader, db: DB, cursor: Cursor = None, limit: Limit = 50
) -> dict[str, Any]:
    actor_of(user, plant_id)
    with service_errors():
        data, page = svc.list_versions(db, plant_id, paper_id, cursor, limit)
    return {"data": data, "page": page}


@router.post(
    f"{BASE}/paper-submissions",
    response_model=schemas.ChangeResult,
    status_code=status.HTTP_201_CREATED,
    operation_id="submitPapers",
)
def submit_papers(plant_id: uuid.UUID, body: schemas.PaperSubmissionInput, user: Author, db: DB) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        return svc.submit_papers(db, actor, body.paper_ids, body.note)


@router.post(
    f"{BASE}/papers/{{paper_id}}/media",
    response_model=schemas.MediaFile,
    status_code=status.HTTP_201_CREATED,
    operation_id="uploadPaperMedia",
    openapi_extra=media.MULTIPART,
)
async def upload_paper_media(
    plant_id: uuid.UUID, paper_id: uuid.UUID, request: Request, user: Any_, db: DB
) -> dict[str, Any]:
    """Issues 25-27: a picture or sound clip for a question or an answer option. Answers its URL for the draft."""
    paper = await run_in_threadpool(media.writable_paper, db, user, plant_id, paper_id)
    return await media.receive(request, plant_id, paper.id)


@router.get(
    f"{BASE}/papers/{{paper_id}}/media/{{name}}",
    operation_id="getPaperMedia",
    response_class=FileResponse,
    responses={200: {"content": {"application/octet-stream": {"schema": {"type": "string", "format": "binary"}}}}},
)
def get_paper_media(plant_id: uuid.UUID, paper_id: uuid.UUID, name: str, user: Any_, db: DB) -> FileResponse:
    """Any signed-in person of the plant, trainees too (the phone test shows the media)."""
    actor_of(user, plant_id)
    path, ctype = media.file_of(db, plant_id, paper_id, name)
    return FileResponse(path, media_type=ctype, headers={"Cache-Control": "private, max-age=31536000, immutable"})


@router.get(f"{BASE}/paper-overview", response_model=schemas.OverviewPage, operation_id="listPaperOverview")
def list_paper_overview(
    plant_id: uuid.UUID,
    user: Any_,
    db: DB,
    shop_id: uuid.UUID | None = None,
    mine: bool = False,
    assessments: bool = False,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        data, page = svc.overview(
            db, actor, shop_id=shop_id, mine=mine, assessments=assessments, cursor=cursor, limit=limit
        )
    return {"data": data, "page": page}
