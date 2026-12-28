"""Column gaps for papers and assessments (W2-4).

Revision ID: 0005_papers
Revises: 0004_content
Create Date: 2026-12-28

- paper_question.q_type also takes the spec's types (truefalse, text, photo) next to the prototype's
  single / multi / okng / subjective.
- paper_question.extra and paper_version.settings_extra keep question fields and paper settings the API
  accepts but the schema has no column for, so an approved version gives back exactly what was sent.
- assessment_run.points: the OK/NG sheet copied from the live assessment paper when the run starts
  (later paper edits do not change a run).
Hand-written, same conventions as 0001_initial. UPGRADE / DOWNGRADE are plain SQL so tests can apply them.
"""

from __future__ import annotations

from alembic import op

revision = "0005_papers"
down_revision = "0004_content"
branch_labels = None
depends_on = None

QTYPES_OLD = ("single", "multi", "okng", "subjective")
QTYPES_NEW = (*QTYPES_OLD, "truefalse", "text", "photo")


def _check(values: tuple[str, ...]) -> str:
    return ", ".join(f"'{v}'" for v in values)


UPGRADE: list[str] = [
    "ALTER TABLE paper_question DROP CONSTRAINT ck_paper_question_q_type",
    f"ALTER TABLE paper_question ADD CONSTRAINT ck_paper_question_q_type CHECK (q_type IN ({_check(QTYPES_NEW)}))",
    "ALTER TABLE paper_question ADD COLUMN extra JSONB",
    "ALTER TABLE paper_version ADD COLUMN settings_extra JSONB",
    "ALTER TABLE assessment_run ADD COLUMN points JSONB",
]

DOWNGRADE: list[str] = [
    "ALTER TABLE assessment_run DROP COLUMN points",
    "ALTER TABLE paper_version DROP COLUMN settings_extra",
    "ALTER TABLE paper_question DROP COLUMN extra",
    "ALTER TABLE paper_question DROP CONSTRAINT ck_paper_question_q_type",
    # Rows of the new types are mapped back first so the old check can be added again.
    "UPDATE paper_question SET q_type = 'single' WHERE q_type = 'truefalse'",
    "UPDATE paper_question SET q_type = 'subjective' WHERE q_type IN ('text', 'photo')",
    f"ALTER TABLE paper_question ADD CONSTRAINT ck_paper_question_q_type CHECK (q_type IN ({_check(QTYPES_OLD)}))",
]


def upgrade() -> None:
    for sql in UPGRADE:
        op.execute(sql)


def downgrade() -> None:
    for sql in DOWNGRADE:
        op.execute(sql)
