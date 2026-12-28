"""Assessments endpoints (docs/api/openapi.yaml tag Assessments). Paths are relative to /api/v1.

`openAssessmentSession` (tag Exam) belongs to W2-5; it calls `service.open_sitting`.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, get_current_user, require_roles
from app.core.db import get_session
from app.modules.assessments import schemas
from app.modules.assessments import service as svc
from app.modules.papers.http import actor_of, service_errors
from app.modules.papers.schemas import ChangeResult, DocState

router = APIRouter(tags=["Assessments"])

AUTHORS = ("central", "pctl", "vic", "sadmin")
RUN_STARTERS = frozenset({"central", "sadmin", "cc", "ct", "sup", "lic", "sic"})

DB = Annotated[Session, Depends(get_session)]
Any_ = Annotated[CurrentUser, Depends(require_roles())]
Author = Annotated[CurrentUser, Depends(require_roles(*AUTHORS))]
# @evaluator / @step_holder operations: the service checks the run's evaluator and the pending step's role.
Caller = Annotated[CurrentUser, Depends(get_current_user)]
IfMatch = Annotated[str, Header(alias="If-Match", description="ETag from the last read (meta.etag)")]
Cursor = Annotated[str | None, Query()]
Limit = Annotated[int, Query(ge=1, le=200)]
BASE = "/plants/{plant_id}"


def _doc(db: Session, a: Any, response: Response | None = None) -> dict[str, Any]:
    doc = svc.to_document(db, a)
    if response is not None:
        response.headers["ETag"] = doc["meta"]["etag"]
    return doc


@router.get(f"{BASE}/assessments", response_model=schemas.AssessmentPage, operation_id="listAssessments")
def list_assessments(
    plant_id: uuid.UUID,
    user: Any_,
    db: DB,
    shop_id: uuid.UUID | None = None,
    state: DocState | None = None,
    code: str | None = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        data, page = svc.list_assessments(
            db, actor, shop_id=shop_id, state=state, code=code, cursor=cursor, limit=limit
        )
    return {"data": data, "page": page}


@router.post(
    f"{BASE}/assessments",
    response_model=schemas.AssessmentDocument,
    status_code=status.HTTP_201_CREATED,
    operation_id="createAssessment",
)
def create_assessment(
    plant_id: uuid.UUID, body: schemas.AssessmentCreate, user: Author, db: DB, response: Response
) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        return _doc(db, svc.create(db, actor, body.shop_id, body.content), response)


@router.get(
    f"{BASE}/assessments/{{assessment_id}}", response_model=schemas.AssessmentDocument, operation_id="getAssessment"
)
def get_assessment(
    plant_id: uuid.UUID, assessment_id: uuid.UUID, user: Any_, db: DB, response: Response
) -> dict[str, Any]:
    actor_of(user, plant_id)
    with service_errors():
        return _doc(db, svc.get_assessment(db, plant_id, assessment_id), response)


@router.put(
    f"{BASE}/assessments/{{assessment_id}}/draft",
    response_model=schemas.AssessmentDocument,
    operation_id="saveAssessmentDraft",
)
def save_assessment_draft(
    plant_id: uuid.UUID,
    assessment_id: uuid.UUID,
    body: schemas.AssessmentContent,
    if_match: IfMatch,
    user: Author,
    db: DB,
    response: Response,
) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        return _doc(db, svc.save_draft(db, actor, assessment_id, body, if_match), response)


@router.delete(
    f"{BASE}/assessments/{{assessment_id}}/draft",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="discardAssessmentDraft",
)
def discard_assessment_draft(
    plant_id: uuid.UUID, assessment_id: uuid.UUID, if_match: IfMatch, user: Author, db: DB
) -> Response:
    actor = actor_of(user, plant_id)
    with service_errors():
        svc.discard_draft(db, actor, assessment_id, if_match)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    f"{BASE}/assessments/{{assessment_id}}/submissions",
    response_model=ChangeResult,
    status_code=status.HTTP_201_CREATED,
    operation_id="publishAssessment",
)
def publish_assessment(
    plant_id: uuid.UUID, assessment_id: uuid.UUID, body: schemas.SubmissionInput, user: Author, db: DB
) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        return svc.publish(db, actor, assessment_id, body.note)


@router.get(f"{BASE}/assessment-runs", response_model=schemas.RunPage, operation_id="listAssessmentRuns")
def list_assessment_runs(
    plant_id: uuid.UUID,
    user: Any_,
    db: DB,
    shop_id: uuid.UUID | None = None,
    assessment_id: uuid.UUID | None = None,
    employee_id: uuid.UUID | None = None,
    open: bool | None = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> dict[str, Any]:  # noqa: A002
    actor = actor_of(user, plant_id)
    with service_errors():
        data, page = svc.list_runs(
            db,
            actor,
            shop_id=shop_id,
            assessment_id=assessment_id,
            employee_id=employee_id,
            open_only=open,
            cursor=cursor,
            limit=limit,
        )
    return {"data": data, "page": page}


@router.post(
    f"{BASE}/assessment-runs",
    response_model=schemas.AssessmentRun,
    status_code=status.HTTP_201_CREATED,
    operation_id="startAssessmentRun",
)
def start_assessment_run(
    plant_id: uuid.UUID, body: schemas.AssessmentRunCreate, user: Caller, db: DB
) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    if not (actor.roles & RUN_STARTERS) and not (actor.user_id and body.evaluator_id == actor.user_id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="role not allowed")
    with service_errors():
        run = svc.start_run(
            db,
            actor,
            assessment_id=body.assessment_id,
            employee_ids=body.employee_ids,
            start_on=body.start_on,
            name=body.name,
            evaluator_id=body.evaluator_id,
        )
        return svc.run_view(db, run)


@router.get(f"{BASE}/assessment-runs/{{run_id}}", response_model=schemas.AssessmentRun, operation_id="getAssessmentRun")
def get_assessment_run(plant_id: uuid.UUID, run_id: uuid.UUID, user: Any_, db: DB) -> dict[str, Any]:
    actor_of(user, plant_id)
    with service_errors():
        return svc.run_view(db, svc.get_run(db, plant_id, run_id))


SCORE = f"{BASE}/assessment-runs/{{run_id}}/scores/{{employee_id}}/{{test_index}}"


@router.put(SCORE, response_model=schemas.AssessmentRun, operation_id="setAssessmentScore")
def set_assessment_score(
    plant_id: uuid.UUID,
    run_id: uuid.UUID,
    employee_id: uuid.UUID,
    test_index: int,
    body: schemas.Entry,
    user: Caller,
    db: DB,
) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        run = svc.set_score(db, actor, run_id, employee_id, test_index, body)
        return svc.run_view(db, run)


@router.delete(SCORE, status_code=status.HTTP_204_NO_CONTENT, operation_id="reopenAssessmentScore")
def reopen_assessment_score(
    plant_id: uuid.UUID, run_id: uuid.UUID, employee_id: uuid.UUID, test_index: int, user: Caller, db: DB
) -> Response:
    actor = actor_of(user, plant_id)
    with service_errors():
        svc.reopen_score(db, actor, run_id, employee_id, test_index)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    f"{BASE}/assessment-runs/{{run_id}}/finished-tests",
    response_model=schemas.AssessmentRun,
    operation_id="finishAssessmentTest",
)
def finish_assessment_test(
    plant_id: uuid.UUID, run_id: uuid.UUID, body: schemas.FinishTestInput, user: Caller, db: DB
) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        return svc.run_view(db, svc.finish_test(db, actor, run_id, body.absent_employee_ids))


@router.post(
    f"{BASE}/assessment-runs/{{run_id}}/result-approvals",
    response_model=schemas.AssessmentRun,
    operation_id="sendAssessmentResults",
)
def send_assessment_results(plant_id: uuid.UUID, run_id: uuid.UUID, user: Caller, db: DB) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        return svc.run_view(db, svc.send_results(db, actor, run_id))


@router.post(
    f"{BASE}/assessment-runs/{{run_id}}/result-approvals/approve",
    response_model=schemas.AssessmentRun,
    operation_id="approveAssessmentResults",
)
def approve_assessment_results(
    plant_id: uuid.UUID, run_id: uuid.UUID, body: schemas.ApproveInput, user: Caller, db: DB
) -> dict[str, Any]:
    actor = actor_of(user, plant_id)
    with service_errors():
        return svc.run_view(db, svc.approve_results(db, actor, run_id, body.note))
