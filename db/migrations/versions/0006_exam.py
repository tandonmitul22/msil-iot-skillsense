"""Exam sessions (W2-5).

Revision ID: 0006_exam
Revises: 0005_papers
Create Date: 2026-12-28

- exam_session: one open test (pre-test, test, retest) of a batch or an assessment run, with the per-person
  time limit fixed when it opens and the paper version pinned (docs/api/exam-flow.md).
- attempt.session_id, attempt.deadline_at (server clock: started_at + limit), attempt.submit_reason
  (user | time_up | session_closed), attempt.question_keys (the questions drawn for this person, so a resume
  shows the same set even if teaching changes while the test is open).
- attempt_answer.client_seq (the newest save wins) and attempt_answer.client_time (audit only, never trusted).
- One open attempt per person per session: partial unique index on (session_id, employee_id).
Hand-written, same conventions as 0001_initial.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0006_exam"
down_revision = "0005_papers"
branch_labels = None
depends_on = None

TSTZ = sa.TIMESTAMP(timezone=True)
SHARE_MODES = ["devices", "desk", "paper", "screen"]


def _in(col: str, values: list[str], nullable: bool = False) -> str:
    vals = ", ".join(f"'{v}'" for v in values)
    cond = f"{col} IN ({vals})"
    return f"{col} IS NULL OR {cond}" if nullable else cond


def upgrade() -> None:
    op.create_table(
        "exam_session",
        sa.Column("id", UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("plant_id", UUID(as_uuid=True), sa.ForeignKey("plant.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("created_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("created_by", UUID(as_uuid=True), sa.ForeignKey("app_user.id", ondelete="SET NULL"), nullable=True),
        sa.Column("batch_id", UUID(as_uuid=True), sa.ForeignKey("batch.id", ondelete="CASCADE"), nullable=True),
        sa.Column("run_id", UUID(as_uuid=True), sa.ForeignKey("assessment_run.id", ondelete="CASCADE"), nullable=True),
        sa.Column(
            "batch_test_id", UUID(as_uuid=True), sa.ForeignKey("batch_test.id", ondelete="CASCADE"), nullable=True
        ),
        sa.Column("test_key", sa.Text, nullable=True),
        sa.Column("test_index", sa.Integer, nullable=True),
        sa.Column("phase", sa.Text, nullable=False),
        sa.Column("share_mode", sa.Text, nullable=False),
        sa.Column("status", sa.Text, nullable=False, server_default="open"),
        sa.Column("limit_min", sa.Integer, nullable=True),
        sa.Column("opened_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("closed_at", TSTZ, nullable=True),
        sa.Column(
            "paper_version_id",
            UUID(as_uuid=True),
            sa.ForeignKey("paper_version.id", ondelete="RESTRICT"),
            nullable=True,
        ),
        sa.CheckConstraint(_in("phase", ["pre", "test", "retest"]), name="ck_exam_session_phase"),
        sa.CheckConstraint(_in("share_mode", SHARE_MODES), name="ck_exam_session_share_mode"),
        sa.CheckConstraint(_in("status", ["open", "closed"]), name="ck_exam_session_status"),
        sa.CheckConstraint("limit_min IS NULL OR limit_min BETWEEN 1 AND 240", name="ck_exam_session_limit_min"),
        sa.CheckConstraint("num_nonnulls(batch_id, run_id) = 1", name="ck_exam_session_one_parent"),
    )
    op.create_index("ix_exam_session_plant_id", "exam_session", ["plant_id"])
    op.create_index("ix_exam_session_batch_id", "exam_session", ["batch_id"])
    op.create_index("ix_exam_session_run_id", "exam_session", ["run_id"])
    op.create_index("ix_exam_session_batch_test_id", "exam_session", ["batch_test_id"])
    op.create_index("ix_exam_session_paper_version_id", "exam_session", ["paper_version_id"])
    # One open session per batch (or run) at a time.
    op.create_index(
        "uq_exam_session_batch_open",
        "exam_session",
        ["batch_id"],
        unique=True,
        postgresql_where=sa.text("status = 'open' AND batch_id IS NOT NULL"),
    )
    op.create_index(
        "uq_exam_session_run_open",
        "exam_session",
        ["run_id"],
        unique=True,
        postgresql_where=sa.text("status = 'open' AND run_id IS NOT NULL"),
    )
    op.execute(
        "CREATE TRIGGER trg_exam_session_updated_at BEFORE UPDATE ON exam_session "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at()"
    )

    op.add_column(
        "attempt",
        sa.Column(
            "session_id", UUID(as_uuid=True), sa.ForeignKey("exam_session.id", ondelete="CASCADE"), nullable=True
        ),
    )
    op.add_column("attempt", sa.Column("deadline_at", TSTZ, nullable=True))
    op.add_column("attempt", sa.Column("submit_reason", sa.Text, nullable=True))
    op.add_column("attempt", sa.Column("question_keys", JSONB, nullable=True))
    op.create_check_constraint(
        "ck_attempt_submit_reason", "attempt", _in("submit_reason", ["user", "time_up", "session_closed"], True)
    )
    op.create_index(
        "uq_attempt_session_open",
        "attempt",
        ["session_id", "employee_id"],
        unique=True,
        postgresql_where=sa.text("superseded_at IS NULL AND session_id IS NOT NULL"),
    )
    # The deadline sweeper looks for answering attempts past their deadline.
    op.create_index(
        "ix_attempt_deadline_answering",
        "attempt",
        ["deadline_at"],
        postgresql_where=sa.text("status = 'Answering' AND deadline_at IS NOT NULL"),
    )

    op.add_column("attempt_answer", sa.Column("client_seq", sa.Integer, nullable=False, server_default="0"))
    op.add_column("attempt_answer", sa.Column("client_time", TSTZ, nullable=True))
    op.create_check_constraint("ck_attempt_answer_client_seq", "attempt_answer", "client_seq >= 0")


def downgrade() -> None:
    op.drop_constraint("ck_attempt_answer_client_seq", "attempt_answer", type_="check")
    op.drop_column("attempt_answer", "client_time")
    op.drop_column("attempt_answer", "client_seq")
    op.drop_index("ix_attempt_deadline_answering", table_name="attempt")
    op.drop_index("uq_attempt_session_open", table_name="attempt")
    op.drop_constraint("ck_attempt_submit_reason", "attempt", type_="check")
    op.drop_column("attempt", "question_keys")
    op.drop_column("attempt", "submit_reason")
    op.drop_column("attempt", "deadline_at")
    op.drop_column("attempt", "session_id")
    op.drop_table("exam_session")
