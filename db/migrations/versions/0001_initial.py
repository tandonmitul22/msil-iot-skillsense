"""Initial Skillsense schema (W1-A).

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-28

Written by hand from the prototype types in skillsense-prototype/src/store and src/data.
No autogenerate. Field-by-field mapping: docs/schema/type-to-table-map.md.

Conventions (see docs/schema/domain-model.md):
- Every table: id uuid PK, plant_id (except `plant` itself), created_at, updated_at, created_by.
- Soft delete where the prototype deletes, removes or retires: deleted_at, deleted_by.
- Enumerations are text + CHECK constraints (no PG ENUM types), so adding a value is one ALTER.
- Ordered config lists that are read and written whole (workflow steps, result flow, evaluators)
  are JSONB. Inside JSONB, references use business codes (role code, user login, station code).
- updated_at is kept by one trigger function, set_updated_at().
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None

TSTZ = sa.TIMESTAMP(timezone=True)
PCT = sa.Numeric(5, 2)

# Every table this migration creates, in creation order (used for triggers and downgrade).
TABLES: list[str] = []

# FKs added after both tables exist (cycles). Dropped first on downgrade.
LATE_FKS: list[tuple[str, str]] = []


# ---------------------------------------------------------------- helpers
def base(with_plant: bool = True) -> list[sa.Column]:
    cols = [sa.Column("id", UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()"))]
    if with_plant:
        cols.append(sa.Column("plant_id", UUID(as_uuid=True), sa.ForeignKey("plant.id", ondelete="RESTRICT"), nullable=False))
    cols += [
        sa.Column("created_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("created_by", UUID(as_uuid=True), sa.ForeignKey("app_user.id", ondelete="SET NULL"), nullable=True),
    ]
    return cols


def soft() -> list[sa.Column]:
    return [
        sa.Column("deleted_at", TSTZ, nullable=True),
        sa.Column("deleted_by", UUID(as_uuid=True), sa.ForeignKey("app_user.id", ondelete="SET NULL"), nullable=True),
    ]


def fk(col: str, target: str, nullable: bool = False, ondelete: str = "RESTRICT") -> sa.Column:
    return sa.Column(col, UUID(as_uuid=True), sa.ForeignKey(f"{target}.id", ondelete=ondelete), nullable=nullable)


def ck(table: str, col: str, values: list[str], nullable: bool = False) -> sa.CheckConstraint:
    vals = ", ".join("'" + v.replace("'", "''") + "'" for v in values)
    cond = f"{col} IN ({vals})"
    if nullable:
        cond = f"{col} IS NULL OR {cond}"
    return sa.CheckConstraint(cond, name=_name(f"ck_{table}_{col}"))


def _name(n: str) -> str:
    if len(n) > 63:
        raise ValueError(f"identifier longer than 63 chars: {n}")
    return n


def ix(table: str, *cols: str, unique: bool = False, where: str | None = None, name: str | None = None) -> None:
    prefix = "uq" if unique else "ix"
    n = _name(name or f"{prefix}_{table}_{'_'.join(cols)}")
    kw = {"postgresql_where": sa.text(where)} if where else {}
    op.create_index(n, table, list(cols), unique=unique, **kw)


def created(table: str) -> None:
    TABLES.append(table)
    ix(table, "plant_id")


def late_fk(table: str, col: str, target: str, ondelete: str = "SET NULL") -> None:
    name = _name(f"fk_{table}_{col}")
    op.create_foreign_key(name, table, target, [col], ["id"], ondelete=ondelete)
    LATE_FKS.append((table, name))
    ix(table, col)


def doc_header() -> list[sa.Column]:
    """Versioned<T> state on a document header (live is a *_version row, draft is JSON)."""
    return [
        sa.Column("version", sa.Integer, nullable=False, server_default="0"),
        sa.Column("minor", sa.Integer, nullable=False, server_default="0"),
        sa.Column("live_version_id", UUID(as_uuid=True), nullable=True),  # FK added after the version table
        sa.Column("draft", JSONB, nullable=True),
        fk("request_id", "approval_request", nullable=True, ondelete="SET NULL"),
        fk("sent_back_by", "app_user", nullable=True, ondelete="SET NULL"),
        sa.Column("sent_back_at", TSTZ, nullable=True),
        sa.Column("sent_back_note", sa.Text, nullable=True),
    ]


def doc_version(parent: str) -> list[sa.Column]:
    """VersionEntry<T>: one immutable approved (or sequence/direct) version."""
    return [
        fk(f"{parent}_id", parent, ondelete="CASCADE"),
        sa.Column("version", sa.Integer, nullable=False),
        sa.Column("minor", sa.Integer, nullable=False, server_default="0"),
        sa.Column("kind", sa.Text, nullable=False),
        sa.Column("note", sa.Text, nullable=False, server_default=""),
        fk("request_id", "approval_request", nullable=True, ondelete="SET NULL"),
    ]


def doc_version_after(table: str, parent: str) -> None:
    ix(table, f"{parent}_id", "version", "minor", unique=True)
    ix(table, "request_id")


VERSION_KINDS = ["approved", "sequence", "direct"]
SHIFTS = ["A", "B", "C"]
GROUPS = ["A", "B"]
FORMATS = ["Classroom", "E-learning", "On the floor", "Practical", "Drill", "Workshop"]
LANGS = ["Hinglish", "English", "Hindi", "Gujarati"]
SKILLS = ["Tightening", "Torquing", "5S", "Safety", "Attitude", "Quality", "Others"]
FREQS = ["One time", "Monthly", "Quarterly", "Half-yearly", "Yearly"]
PERIOD_UNITS = ["days", "months", "years"]
LEAD_UNITS = ["days", "weeks", "months"]
SHARE_MODES = ["devices", "desk", "paper", "screen"]
FLOW_USES = ["pathway", "configuration", "content", "paper", "batch", "employee", "pathwayDelete", "stage"]
APPROVAL_KINDS = ["training", "pathway", "paper", "workflow", "batch", "employee", "pathwayDelete", "assessment", "area", "level"]
CAPS = ["trainings", "sections", "pathway", "scope", "paper.classroom", "paper.ojt", "paper.l4", "paper.wis",
        "paper.refresher", "paper.msta", "workflows", "masters", "people"]
BATCH_STATUSES = ["Planned", "Pre-test open", "Training", "Test open", "Scoring", "Approval", "Done"]
STAGE_TYPES = ["Classroom", "Test", "OJT", "Practical", "Allocation", "Decision"]


# ---------------------------------------------------------------- upgrade
def upgrade() -> None:
    op.execute(
        """
        CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
        BEGIN
            NEW.updated_at := now();
            RETURN NEW;
        END;
        $$ LANGUAGE plpgsql
        """
    )

    # ============================== Org and masters ==============================
    # plant is the root: no plant_id. created_by FK is added once app_user exists.
    op.create_table(
        "plant",
        sa.Column("id", UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("created_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("created_by", UUID(as_uuid=True), nullable=True),
        sa.Column("code", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("location", sa.Text, nullable=False),
    )
    TABLES.append("plant")
    ix("plant", "code", unique=True)

    op.create_table(
        "app_user",
        sa.Column("id", UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("plant_id", UUID(as_uuid=True), sa.ForeignKey("plant.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("created_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("created_by", UUID(as_uuid=True), sa.ForeignKey("app_user.id", ondelete="SET NULL"), nullable=True),
        sa.Column("login", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("title", sa.Text, nullable=False, server_default=""),
        sa.Column("employee_id", UUID(as_uuid=True), nullable=True),  # FK added after employee
        sa.Column("password_hash", sa.Text, nullable=True),  # argon2; W2-1 owns auth
        sa.Column("is_active", sa.Boolean, nullable=False, server_default=sa.text("true")),
        sa.Column("last_login_at", TSTZ, nullable=True),
        *soft(),
    )
    created("app_user")
    ix("app_user", "plant_id", "login", unique=True, where="deleted_at IS NULL")
    late_fk("plant", "created_by", "app_user")

    op.create_table(
        "shop",
        *base(),
        sa.Column("code", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("group_name", sa.Text, nullable=False),
        sa.Column("vertical", sa.Text, nullable=False),
        sa.Column("short_name", sa.Text, nullable=False, server_default=""),
        ck("shop", "vertical", ["Production", "QA"]),
    )
    created("shop")
    ix("shop", "plant_id", "code", unique=True)

    op.create_table(
        "role",
        *base(),
        sa.Column("code", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("scope", sa.Text, nullable=False),
        *soft(),
        ck("role", "scope", ["Enterprise", "Plant", "Shop", "External", "Trainee"]),
    )
    created("role")
    ix("role", "plant_id", "code", unique=True, where="deleted_at IS NULL")

    op.create_table(
        "role_permission",
        *base(),
        fk("role_id", "role", ondelete="CASCADE"),
        sa.Column("cap", sa.Text, nullable=False),
        ck("role_permission", "cap", CAPS),
    )
    created("role_permission")
    ix("role_permission", "role_id", "cap", unique=True)

    op.create_table(
        "user_role",
        *base(),
        fk("user_id", "app_user", ondelete="CASCADE"),
        fk("role_id", "role"),
        fk("shop_id", "shop"),
        *soft(),
    )
    created("user_role")
    ix("user_role", "user_id", "role_id", "shop_id", unique=True, where="deleted_at IS NULL")
    ix("user_role", "role_id", "shop_id")
    ix("user_role", "shop_id")

    op.create_table(
        "category",
        *base(),
        sa.Column("code", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("note", sa.Text, nullable=False, server_default=""),
        sa.Column("headcount", sa.Integer, nullable=False, server_default="0"),
        sa.Column("color", sa.Text, nullable=False, server_default="#2563eb"),
        *soft(),
    )
    created("category")
    ix("category", "plant_id", "code", unique=True, where="deleted_at IS NULL")

    op.create_table(
        "outcome",
        *base(),
        sa.Column("code", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("kind", sa.Text, nullable=False),
        sa.Column("sort_order", sa.Integer, nullable=False, server_default="0"),
        sa.Column("validity_months", sa.Integer, nullable=False, server_default="0"),
        *soft(),
        ck("outcome", "kind", ["Level", "Badge", "Certificate"]),
    )
    created("outcome")
    ix("outcome", "plant_id", "code", unique=True, where="deleted_at IS NULL")

    op.create_table(
        "trigger_event",
        *base(),
        sa.Column("code", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("source", sa.Text, nullable=False),
        *soft(),
        ck("trigger_event", "source", ["HR", "MES", "Deployment master", "WIS", "Quality", "Attendance", "Schedule", "Manual"]),
    )
    created("trigger_event")
    ix("trigger_event", "plant_id", "code", unique=True, where="deleted_at IS NULL")

    op.create_table(
        "station",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("code", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("group_name", sa.Text, nullable=False, server_default="Assembly"),
        sa.Column("line", sa.Text, nullable=False, server_default=""),
        sa.Column("area", sa.Text, nullable=False, server_default=""),
        sa.Column("wis_rev", sa.Integer, nullable=False, server_default="1"),
        sa.Column("changed_steps", ARRAY(sa.Integer), nullable=True),
        sa.Column("maru", sa.Text, nullable=False, server_default=""),
        sa.Column("four_m", sa.Text, nullable=False, server_default=""),
        *soft(),  # deleted_at = retired
        ck("station", "maru", ["", "A", "A/AR"]),
    )
    created("station")
    ix("station", "shop_id", "code", unique=True, where="deleted_at IS NULL")

    op.create_table(
        "station_wis_step",
        *base(),
        fk("station_id", "station", ondelete="CASCADE"),
        sa.Column("seq", sa.Integer, nullable=False),
        sa.Column("step_text", sa.Text, nullable=False),
        sa.Column("kind", sa.Text, nullable=False),
        ck("station_wis_step", "kind", ["safety", "quality", "torque", "normal"]),
    )
    created("station_wis_step")
    ix("station_wis_step", "station_id", "seq", unique=True)

    op.create_table(
        "catalogue_training",
        *base(),
        sa.Column("code", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("format", sa.Text, nullable=False),
        sa.Column("hours", sa.Numeric(6, 2), nullable=False),
        sa.Column("subtopics", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        ck("catalogue_training", "format", FORMATS),
    )
    created("catalogue_training")
    ix("catalogue_training", "plant_id", "code", unique=True)

    op.create_table(
        "activity",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("by_name", sa.Text, nullable=False),
        sa.Column("verb", sa.Text, nullable=False),
        sa.Column("what", sa.Text, nullable=False),
        sa.Column("link_to", sa.Text, nullable=True),
    )
    created("activity")
    ix("activity", "shop_id", "created_at")

    # ============================== Approvals ==============================
    op.create_table(
        "approval_request",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("kind", sa.Text, nullable=False),
        sa.Column("title", sa.Text, nullable=False),
        sa.Column("version_label", sa.Text, nullable=False, server_default=""),
        sa.Column("link", sa.Text, nullable=False, server_default=""),
        fk("submitted_by", "app_user", nullable=True, ondelete="SET NULL"),
        sa.Column("submitted_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        sa.Column("note", sa.Text, nullable=False, server_default=""),
        sa.Column("diff", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("status", sa.Text, nullable=False, server_default="pending"),
        sa.Column("inform_roles", JSONB, nullable=True),
        sa.Column("decided_at", TSTZ, nullable=True),
        sa.Column("withdrawn_at", TSTZ, nullable=True),  # withdraw = soft close, row kept
        ck("approval_request", "kind", APPROVAL_KINDS),
        ck("approval_request", "status", ["pending", "approved", "sent-back", "withdrawn"]),
    )
    created("approval_request")
    ix("approval_request", "shop_id", "status")
    ix("approval_request", "submitted_by")

    op.create_table(
        "approval_part",
        *base(),
        fk("request_id", "approval_request", ondelete="CASCADE"),
        sa.Column("seq", sa.Integer, nullable=False, server_default="0"),
        sa.Column("kind", sa.Text, nullable=False),
        sa.Column("doc_key", sa.Text, nullable=False),
        sa.Column("label", sa.Text, nullable=False),
        sa.Column("version_label", sa.Text, nullable=False, server_default=""),
        sa.Column("change_kind", sa.Text, nullable=True),
        sa.Column("payload", JSONB, nullable=True),
        ck("approval_part", "kind", APPROVAL_KINDS),
        ck("approval_part", "change_kind", ["Add", "Edit", "Close"], nullable=True),
    )
    created("approval_part")
    ix("approval_part", "request_id")
    ix("approval_part", "kind", "doc_key")

    op.create_table(
        "approval_step",
        *base(),
        fk("request_id", "approval_request", ondelete="CASCADE"),
        sa.Column("seq", sa.Integer, nullable=False),
        fk("role_id", "role"),
        sa.Column("action", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=True),
        sa.Column("people", JSONB, nullable=True),
        sa.Column("sign_all", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("sign_n", sa.Integer, nullable=True),
        sa.Column("skip_self", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("only_if", JSONB, nullable=True),
        sa.Column("due", JSONB, nullable=True),
        sa.Column("back_to", sa.Text, nullable=True),
        sa.Column("with_roles", JSONB, nullable=True),
        sa.Column("status", sa.Text, nullable=False, server_default="waiting"),
        fk("acted_by", "app_user", nullable=True, ondelete="SET NULL"),
        sa.Column("acted_at", TSTZ, nullable=True),
        sa.Column("note", sa.Text, nullable=True),
        sa.Column("signed", JSONB, nullable=True),
        sa.Column("signed_roles", JSONB, nullable=True),
        sa.Column("due_at", TSTZ, nullable=True),
        sa.Column("escalated", sa.Boolean, nullable=False, server_default=sa.text("false")),
        ck("approval_step", "action", ["Review", "Check", "Approve", "Inform"]),
        ck("approval_step", "status", ["waiting", "pending", "approved", "sent-back"]),
        ck("approval_step", "back_to", ["sender", "previous"], nullable=True),
    )
    created("approval_step")
    ix("approval_step", "request_id", "seq", unique=True)
    ix("approval_step", "role_id", "status")
    ix("approval_step", "acted_by")

    op.create_table(
        "approval_comment",
        *base(),
        fk("request_id", "approval_request", ondelete="CASCADE"),
        sa.Column("body", sa.Text, nullable=False),
    )
    created("approval_comment")
    ix("approval_comment", "request_id", "created_at")

    # ============================== People ==============================
    op.create_table(
        "intake_batch",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("code", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        fk("category_id", "category"),
        sa.Column("start_on", sa.Date, nullable=False),
        sa.Column("shift", sa.Text, nullable=False),
        ck("intake_batch", "shift", SHIFTS),
    )
    created("intake_batch")
    ix("intake_batch", "shop_id", "code", unique=True)
    ix("intake_batch", "category_id")

    op.create_table(
        "employee",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("emp_no", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        fk("category_id", "category"),
        sa.Column("shift", sa.Text, nullable=False),
        fk("intake_batch_id", "intake_batch", nullable=True, ondelete="SET NULL"),
        sa.Column("source", sa.Text, nullable=False),
        sa.Column("joined_at", TSTZ, nullable=False),
        sa.Column("pathway_hold_from", sa.Text, nullable=True),
        sa.Column("pathway_hold_at", TSTZ, nullable=True),
        fk("pending_request_id", "approval_request", nullable=True, ondelete="SET NULL"),
        sa.Column("photo_path", sa.Text, nullable=True),
        *soft(),
        ck("employee", "shift", SHIFTS),
        ck("employee", "source", ["HR", "Upload", "Manual"]),
    )
    created("employee")
    ix("employee", "plant_id", "emp_no", unique=True, where="deleted_at IS NULL")
    ix("employee", "shop_id", "category_id")
    ix("employee", "category_id")
    ix("employee", "intake_batch_id")
    ix("employee", "pending_request_id")
    late_fk("app_user", "employee_id", "employee")

    op.create_table(
        "employee_profile",
        *base(),
        fk("employee_id", "employee", ondelete="CASCADE"),
        sa.Column("dob", sa.Date, nullable=True),
        sa.Column("gender", sa.Text, nullable=True),
        sa.Column("blood_group", sa.Text, nullable=True),
        sa.Column("mobile", sa.Text, nullable=True),
        sa.Column("emergency_contact", sa.Text, nullable=True),
        sa.Column("home_address", sa.Text, nullable=True),
        sa.Column("languages", ARRAY(sa.Text), nullable=True),
        sa.Column("supervisor_name", sa.Text, nullable=True),
        sa.Column("line", sa.Text, nullable=True),
        sa.Column("station_text", sa.Text, nullable=True),
        sa.Column("contract", sa.Text, nullable=True),
        sa.Column("skill_level_text", sa.Text, nullable=True),
        sa.Column("attendance_pct", PCT, nullable=True),
        sa.Column("kaizens", sa.Integer, nullable=True),
        sa.Column("safety_days", sa.Integer, nullable=True),
        sa.Column("education", JSONB, nullable=True),
        ck("employee_profile", "gender", ["Male", "Female"], nullable=True),
    )
    created("employee_profile")
    ix("employee_profile", "employee_id", unique=True)

    op.create_table(
        "employee_history",
        *base(),
        fk("employee_id", "employee", ondelete="CASCADE"),
        sa.Column("happened_on", sa.Date, nullable=False),
        sa.Column("kind", sa.Text, nullable=False),
        sa.Column("title", sa.Text, nullable=False),
        sa.Column("place", sa.Text, nullable=True),
        ck("employee_history", "kind", ["join", "move", "role", "cert", "award", "level"]),
    )
    created("employee_history")
    ix("employee_history", "employee_id", "happened_on")

    # ============================== Workflows ==============================
    op.create_table(
        "workflow",
        *base(),
        fk("shop_id", "shop", nullable=True),
        sa.Column("workflow_key", sa.Text, nullable=False),
        sa.Column("use", sa.Text, nullable=False),
        *doc_header(),
        *soft(),
        ck("workflow", "use", FLOW_USES),
    )
    created("workflow")
    ix("workflow", "plant_id", "workflow_key", unique=True, where="deleted_at IS NULL")
    ix("workflow", "shop_id", "use")
    ix("workflow", "request_id")

    op.create_table(
        "workflow_version",
        *base(),
        *doc_version("workflow"),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("use", sa.Text, nullable=False),
        sa.Column("steps", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("default_for", JSONB, nullable=True),
        sa.Column("back_to", sa.Text, nullable=True),
        sa.Column("due", JSONB, nullable=True),
        sa.Column("skip_self", sa.Boolean, nullable=False, server_default=sa.text("false")),
        ck("workflow_version", "kind", VERSION_KINDS),
        ck("workflow_version", "use", FLOW_USES),
        ck("workflow_version", "back_to", ["sender", "previous"], nullable=True),
    )
    created("workflow_version")
    doc_version_after("workflow_version", "workflow")
    late_fk("workflow", "live_version_id", "workflow_version")

    op.create_table(
        "workflow_setup",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("done", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("enabled", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")),
    )
    created("workflow_setup")
    ix("workflow_setup", "shop_id", unique=True)

    # ============================== Trainings ==============================
    op.create_table(
        "main_head",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("code", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("station_based", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("is_system", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("note", sa.Text, nullable=True),
        sa.Column("seq", sa.Integer, nullable=False, server_default="0"),
        *soft(),
    )
    created("main_head")
    ix("main_head", "shop_id", "code", unique=True, where="deleted_at IS NULL")

    op.create_table(
        "training",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("code", sa.Text, nullable=False),
        *doc_header(),
        # Not versioned: applied at once to live and draft (trainings.ts setWorkflow).
        sa.Column("result_flow", JSONB, nullable=True),
        fk("paper_workflow_id", "workflow", nullable=True, ondelete="SET NULL"),
        *soft(),  # deleted_at = a never-approved draft was discarded
    )
    created("training")
    ix("training", "shop_id", "code", unique=True, where="deleted_at IS NULL")
    ix("training", "request_id")
    ix("training", "paper_workflow_id")

    op.create_table(
        "training_material",
        *base(),
        fk("training_id", "training", ondelete="CASCADE"),
        sa.Column("material_version", sa.Integer, nullable=False),
        sa.Column("file_path", sa.Text, nullable=False),
        sa.Column("slides", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("note", sa.Text, nullable=True),
    )
    created("training_material")
    ix("training_material", "training_id", "material_version", unique=True)

    op.create_table(
        "training_version",
        *base(),
        *doc_version("training"),
        sa.Column("name", sa.Text, nullable=False),
        fk("head_id", "main_head"),
        sa.Column("format", sa.Text, nullable=False),
        sa.Column("hours", sa.Numeric(6, 2), nullable=False),
        sa.Column("paper_type", sa.Text, nullable=False, server_default="classroom"),
        sa.Column("source", sa.Text, nullable=False, server_default="Shop"),
        sa.Column("source_detail", sa.Text, nullable=True),
        sa.Column("locked", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("closed", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("spacing", JSONB, nullable=True),
        sa.Column("min_days", sa.Integer, nullable=True),
        sa.Column("station_specific", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("for_all", sa.Boolean, nullable=False, server_default=sa.text("false")),
        fk("refresher_for_id", "training", nullable=True),
        fk("material_id", "training_material", nullable=True, ondelete="SET NULL"),
        fk("evaluator_role_id", "role", nullable=True),
        sa.Column("approver_role_codes", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        # Rules
        sa.Column("eval_method", sa.Text, nullable=False),
        sa.Column("api_config", JSONB, nullable=True),
        sa.Column("test_plan", sa.Text, nullable=False, server_default="post"),
        sa.Column("criterion_type", sa.Text, nullable=False, server_default="Score"),
        sa.Column("criterion_score", PCT, nullable=False, server_default="70"),
        sa.Column("freq", sa.Text, nullable=False, server_default="One time"),
        sa.Column("repeat_count", sa.Integer, nullable=False, server_default="1"),
        sa.Column("result_basis", sa.Text, nullable=False, server_default="average"),
        sa.Column("refresher_n", sa.Integer, nullable=True),
        sa.Column("refresher_unit", sa.Text, nullable=True),
        sa.Column("refresher_paper", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("expiry_n", sa.Integer, nullable=True),
        sa.Column("expiry_unit", sa.Text, nullable=True),
        sa.Column("expiry_plan", JSONB, nullable=True),
        sa.Column("retrigger", JSONB, nullable=True),
        ck("training_version", "kind", VERSION_KINDS),
        ck("training_version", "format", FORMATS),
        ck("training_version", "paper_type", ["classroom", "ojt", "l4", "wis", "msta"]),
        ck("training_version", "source", ["Enterprise", "Shop", "Similar shop", "WIS engine", "Standard catalogue", "New in pathway"]),
        ck("training_version", "eval_method", ["Assessment", "OkNg", "API"]),
        ck("training_version", "test_plan", ["post", "prepost"]),
        ck("training_version", "criterion_type", ["Score", "None"]),
        ck("training_version", "freq", FREQS),
        ck("training_version", "result_basis", ["each", "average"]),
        ck("training_version", "refresher_unit", PERIOD_UNITS, nullable=True),
        ck("training_version", "expiry_unit", PERIOD_UNITS, nullable=True),
        sa.CheckConstraint("criterion_score BETWEEN 0 AND 100", name="ck_training_version_criterion_score_range"),
    )
    created("training_version")
    doc_version_after("training_version", "training")
    ix("training_version", "head_id")
    ix("training_version", "refresher_for_id")
    ix("training_version", "material_id")
    ix("training_version", "evaluator_role_id")
    late_fk("training", "live_version_id", "training_version")

    op.create_table(
        "training_subtopic",
        *base(),
        fk("training_version_id", "training_version", ondelete="CASCADE"),
        sa.Column("subtopic_key", sa.Text, nullable=False),
        sa.Column("seq", sa.Integer, nullable=False),
        sa.Column("title", sa.Text, nullable=False),
        sa.Column("criterion_type", sa.Text, nullable=False, server_default="Score"),
        sa.Column("criterion_score", PCT, nullable=False, server_default="70"),
        ck("training_subtopic", "criterion_type", ["Score", "None"]),
    )
    created("training_subtopic")
    ix("training_subtopic", "training_version_id", "seq", unique=True)
    ix("training_subtopic", "training_version_id", "subtopic_key", unique=True, name="uq_training_subtopic_version_key")

    op.create_table(
        "training_version_category",
        *base(),
        fk("training_version_id", "training_version", ondelete="CASCADE"),
        fk("category_id", "category"),
    )
    created("training_version_category")
    ix("training_version_category", "training_version_id", "category_id", unique=True, name="uq_tv_category")
    ix("training_version_category", "category_id")

    op.create_table(
        "training_version_station",
        *base(),
        fk("training_version_id", "training_version", ondelete="CASCADE"),
        fk("station_id", "station"),
    )
    created("training_version_station")
    ix("training_version_station", "training_version_id", "station_id", unique=True, name="uq_tv_station")
    ix("training_version_station", "station_id")

    op.create_table(
        "training_version_reward",
        *base(),
        fk("training_version_id", "training_version", ondelete="CASCADE"),
        fk("outcome_id", "outcome"),
    )
    created("training_version_reward")
    ix("training_version_reward", "training_version_id", "outcome_id", unique=True, name="uq_tv_reward")
    ix("training_version_reward", "outcome_id")

    op.create_table(
        "training_log",
        *base(),
        fk("training_id", "training", ondelete="CASCADE"),
        sa.Column("action", sa.Text, nullable=False),
        sa.Column("note", sa.Text, nullable=True),
    )
    created("training_log")
    ix("training_log", "training_id", "created_at")

    op.create_table(
        "training_suggestion_dismissal",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("suggestion_key", sa.Text, nullable=False),
    )
    created("training_suggestion_dismissal")
    ix("training_suggestion_dismissal", "shop_id", "suggestion_key", unique=True, name="uq_training_dismissal")

    op.create_table(
        "employee_override",
        *base(),
        fk("employee_id", "employee", ondelete="CASCADE"),
        fk("training_id", "training"),
        sa.Column("status", sa.Text, nullable=False),
        sa.Column("reason", sa.Text, nullable=False),
        *soft(),
        ck("employee_override", "status", ["done", "skip"]),
    )
    created("employee_override")
    ix("employee_override", "employee_id", "training_id", unique=True, where="deleted_at IS NULL")
    ix("employee_override", "training_id")

    op.create_table(
        "employee_retrain",
        *base(),
        fk("employee_id", "employee", ondelete="CASCADE"),
        fk("training_id", "training"),
        sa.Column("reason", sa.Text, nullable=False),
    )
    created("employee_retrain")
    ix("employee_retrain", "employee_id", "training_id", unique=True)
    ix("employee_retrain", "training_id")

    op.create_table(
        "refresher_flow",
        *base(),
        fk("shop_id", "shop"),
        fk("check_role_id", "role", nullable=True),
        sa.Column("check_people", JSONB, nullable=True),
        sa.Column("check_before_n", sa.Integer, nullable=False, server_default="1"),
        sa.Column("check_before_unit", sa.Text, nullable=False, server_default="months"),
        sa.Column("check_wait_n", sa.Integer, nullable=True),
        sa.Column("check_wait_unit", sa.Text, nullable=True),
        fk("batch_role_id", "role", nullable=True),
        sa.Column("batch_people", JSONB, nullable=True),
        sa.Column("batch_wait_n", sa.Integer, nullable=True),
        sa.Column("batch_wait_unit", sa.Text, nullable=True),
        *soft(),
        ck("refresher_flow", "check_before_unit", LEAD_UNITS),
        ck("refresher_flow", "check_wait_unit", LEAD_UNITS, nullable=True),
        ck("refresher_flow", "batch_wait_unit", LEAD_UNITS, nullable=True),
    )
    created("refresher_flow")
    ix("refresher_flow", "shop_id", unique=True, where="deleted_at IS NULL")
    ix("refresher_flow", "check_role_id")
    ix("refresher_flow", "batch_role_id")

    op.create_table(
        "refresher_task",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("step", sa.Text, nullable=False),
        fk("training_id", "training"),
        sa.Column("group_key", sa.Text, nullable=True),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("due_on", sa.Date, nullable=False),
        sa.Column("notified_on", sa.Date, nullable=False),
        sa.Column("auto_on", sa.Date, nullable=True),
        sa.Column("people", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("status", sa.Text, nullable=False, server_default="open"),
        sa.Column("closed_on", sa.Date, nullable=True),
        sa.Column("made_ref", sa.Text, nullable=True),
        fk("ask_role_id", "role", nullable=True),
        ck("refresher_task", "step", ["review", "batch", "missing"]),
        ck("refresher_task", "status", ["open", "done", "auto"]),
    )
    created("refresher_task")
    ix("refresher_task", "shop_id", "status")
    ix("refresher_task", "training_id")
    ix("refresher_task", "ask_role_id")

    # ============================== Pathways ==============================
    op.create_table(
        "pathway_group",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("color", sa.Text, nullable=False),
        sa.Column("seq", sa.Integer, nullable=False, server_default="0"),
        *soft(),
    )
    created("pathway_group")
    ix("pathway_group", "shop_id")

    op.create_table(
        "pathway",
        *base(),
        fk("shop_id", "shop"),
        fk("category_id", "category"),
        sa.Column("pathway_key", sa.Text, nullable=False),
        sa.Column("vertical", sa.Text, nullable=False),
        sa.Column("shop_group", sa.Text, nullable=False),
        sa.Column("area", sa.Text, nullable=False, server_default="Functional"),
        sa.Column("unique_group", sa.Text, nullable=False, server_default="Group 1"),
        sa.Column("unique_name", sa.Text, nullable=False, server_default=""),
        fk("pathway_group_id", "pathway_group", nullable=True, ondelete="SET NULL"),
        *doc_header(),
        fk("delete_request_id", "approval_request", nullable=True, ondelete="SET NULL"),
        *soft(),
        ck("pathway", "vertical", ["Production", "QA"]),
    )
    created("pathway")
    ix("pathway", "plant_id", "pathway_key", unique=True, where="deleted_at IS NULL")
    ix("pathway", "shop_id", "category_id")
    ix("pathway", "category_id")
    ix("pathway", "pathway_group_id")
    ix("pathway", "request_id")
    ix("pathway", "delete_request_id")

    op.create_table(
        "pathway_version",
        *base(),
        *doc_version("pathway"),
        fk("start_trigger_id", "trigger_event", nullable=True),
        sa.Column("station_type", sa.Text, nullable=True),
        fk("results_workflow_id", "workflow", nullable=True, ondelete="SET NULL"),
        ck("pathway_version", "kind", VERSION_KINDS),
    )
    created("pathway_version")
    doc_version_after("pathway_version", "pathway")
    ix("pathway_version", "start_trigger_id")
    ix("pathway_version", "results_workflow_id")
    late_fk("pathway", "live_version_id", "pathway_version")

    op.create_table(
        "pathway_item",
        *base(),
        fk("pathway_version_id", "pathway_version", ondelete="CASCADE"),
        fk("training_id", "training"),
        sa.Column("lane", sa.Text, nullable=False),
        sa.Column("req", sa.Text, nullable=False, server_default="Mandatory"),
        sa.Column("condition_text", sa.Text, nullable=True),
        sa.Column("weightage", PCT, nullable=True),
        sa.Column("duration_unit", sa.Text, nullable=False, server_default="Hours"),
        sa.Column("days", sa.Integer, nullable=False, server_default="1"),
        sa.Column("start_day", sa.Integer, nullable=False, server_default="1"),
        sa.Column("seq", sa.Integer, nullable=False, server_default="0"),
        sa.Column("assignees", JSONB, nullable=True),
        ck("pathway_item", "lane", ["A", "B", "C", "D"]),
        ck("pathway_item", "req", ["Mandatory", "Optional", "Conditional"]),
        ck("pathway_item", "duration_unit", ["Hours", "Days"]),
    )
    created("pathway_item")
    ix("pathway_item", "pathway_version_id", "training_id", unique=True)
    ix("pathway_item", "training_id")

    op.create_table(
        "pathway_stage",
        *base(),
        fk("pathway_version_id", "pathway_version", ondelete="CASCADE"),
        sa.Column("stage_key", sa.Text, nullable=False),
        sa.Column("seq", sa.Integer, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("type", sa.Text, nullable=False),
        fk("conducted_by_role_id", "role", nullable=True),
        fk("decided_by_role_id", "role", nullable=True),
        fk("paper_by_role_id", "role", nullable=True),
        sa.Column("sections", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("evaluators", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("min_days", sa.Integer, nullable=False, server_default="0"),
        sa.Column("attempts", sa.Integer, nullable=False, server_default="3"),
        sa.Column("on_fail", sa.Text, nullable=False, server_default="Retest"),
        fk("escalate_to_role_id", "role", nullable=True),
        sa.Column("decisions", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("needs_previous", sa.Boolean, nullable=False, server_default=sa.text("true")),
        sa.Column("in_order", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("retriggers", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("on_refresher_fail", sa.Text, nullable=False, server_default="No change"),
        fk("batch_workflow_id", "workflow", nullable=True, ondelete="SET NULL"),
        ck("pathway_stage", "type", STAGE_TYPES),
        ck("pathway_stage", "on_fail", ["Retest", "Escalate"]),
        ck("pathway_stage", "on_refresher_fail", ["Drop one level", "Remove qualification", "No change"]),
    )
    created("pathway_stage")
    ix("pathway_stage", "pathway_version_id", "seq", unique=True)
    ix("pathway_stage", "pathway_version_id", "stage_key", unique=True)
    ix("pathway_stage", "stage_key")
    ix("pathway_stage", "conducted_by_role_id")
    ix("pathway_stage", "decided_by_role_id")
    ix("pathway_stage", "paper_by_role_id")
    ix("pathway_stage", "escalate_to_role_id")
    ix("pathway_stage", "batch_workflow_id")

    op.create_table(
        "pathway_stage_training",
        *base(),
        fk("pathway_stage_id", "pathway_stage", ondelete="CASCADE"),
        fk("training_id", "training"),
        sa.Column("seq", sa.Integer, nullable=False, server_default="0"),
    )
    created("pathway_stage_training")
    ix("pathway_stage_training", "pathway_stage_id", "training_id", unique=True, name="uq_pathway_stage_training")
    ix("pathway_stage_training", "training_id")

    op.create_table(
        "missing_pathway",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("pathway_key", sa.Text, nullable=False),
        fk("category_id", "category"),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("in_training", sa.Integer, nullable=False, server_default="0"),
    )
    created("missing_pathway")
    ix("missing_pathway", "shop_id")
    ix("missing_pathway", "category_id")

    op.create_table(
        "missing_pathway_member",
        *base(),
        fk("missing_pathway_id", "missing_pathway", ondelete="CASCADE"),
        fk("employee_id", "employee", ondelete="CASCADE"),
        sa.Column("assigned_at", TSTZ, nullable=True),
    )
    created("missing_pathway_member")
    ix("missing_pathway_member", "missing_pathway_id", "employee_id", unique=True, name="uq_missing_pathway_member")
    ix("missing_pathway_member", "employee_id")

    op.create_table(
        "gate_pass",
        *base(),
        fk("employee_id", "employee", ondelete="CASCADE"),
        fk("pathway_id", "pathway"),
        sa.Column("stage_key", sa.Text, nullable=False),
        sa.Column("note", sa.Text, nullable=True),
    )
    created("gate_pass")
    ix("gate_pass", "employee_id", "pathway_id", "stage_key", unique=True)
    ix("gate_pass", "pathway_id", "stage_key")

    # ============================== Assessments (definition) ==============================
    op.create_table(
        "assessment",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("code", sa.Text, nullable=False),
        *doc_header(),
        *soft(),
    )
    created("assessment")
    ix("assessment", "shop_id", "code", unique=True, where="deleted_at IS NULL")
    ix("assessment", "request_id")

    op.create_table(
        "assessment_version",
        *base(),
        *doc_version("assessment"),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("mode", sa.Text, nullable=False, server_default="marks"),
        sa.Column("freq", sa.Text, nullable=False, server_default="Monthly"),
        sa.Column("test_count", sa.Integer, nullable=False, server_default="1"),
        sa.Column("basis", sa.Text, nullable=False, server_default="overall"),
        sa.Column("overall_pass", PCT, nullable=False, server_default="65"),
        sa.Column("subtopics", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("groups", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("points", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        fk("evaluator_role_id", "role", nullable=True),
        sa.Column("approver_role_codes", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("reward_codes", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("station_specific", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("station_codes", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        ck("assessment_version", "kind", VERSION_KINDS),
        ck("assessment_version", "mode", ["marks", "okng"]),
        ck("assessment_version", "freq", FREQS),
        ck("assessment_version", "basis", ["each", "overall", "both"]),
    )
    created("assessment_version")
    doc_version_after("assessment_version", "assessment")
    ix("assessment_version", "evaluator_role_id")
    late_fk("assessment", "live_version_id", "assessment_version")

    op.create_table(
        "assessment_version_category",
        *base(),
        fk("assessment_version_id", "assessment_version", ondelete="CASCADE"),
        fk("category_id", "category"),
    )
    created("assessment_version_category")
    ix("assessment_version_category", "assessment_version_id", "category_id", unique=True, name="uq_av_category")
    ix("assessment_version_category", "category_id")

    # ============================== Papers ==============================
    op.create_table(
        "paper",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("paper_key", sa.Text, nullable=False),
        fk("training_id", "training", nullable=True),
        fk("assessment_id", "assessment", nullable=True),
        fk("station_id", "station", nullable=True),
        sa.Column("variant", sa.Text, nullable=False, server_default="first"),
        *doc_header(),
        *soft(),
        ck("paper", "variant", ["first", "refresher"]),
    )
    created("paper")
    ix("paper", "plant_id", "paper_key", unique=True, where="deleted_at IS NULL")
    ix("paper", "shop_id")
    ix("paper", "training_id")
    ix("paper", "assessment_id")
    ix("paper", "station_id")
    ix("paper", "request_id")

    op.create_table(
        "paper_version",
        *base(),
        *doc_version("paper"),
        sa.Column("overall_pass", PCT, nullable=False, server_default="70"),
        sa.Column("attempt_mode", sa.Text, nullable=False, server_default="Written"),
        sa.Column("shuffle", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("out_lang", sa.Text, nullable=False, server_default="Hinglish"),
        sa.Column("groups", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("checklist", JSONB, nullable=True),
        sa.Column("copied_from", sa.Text, nullable=True),
        sa.Column("draw", JSONB, nullable=True),
        ck("paper_version", "kind", VERSION_KINDS),
        ck("paper_version", "attempt_mode", ["Written", "Trainer"]),
        ck("paper_version", "out_lang", LANGS),
    )
    created("paper_version")
    doc_version_after("paper_version", "paper")
    late_fk("paper", "live_version_id", "paper_version")

    op.create_table(
        "paper_question",
        *base(),
        fk("paper_version_id", "paper_version", ondelete="CASCADE"),
        sa.Column("question_key", sa.Text, nullable=False),
        sa.Column("seq", sa.Integer, nullable=False),
        sa.Column("q_type", sa.Text, nullable=False),
        sa.Column("input_kind", sa.Text, nullable=False, server_default="Text"),
        sa.Column("question_text", sa.Text, nullable=False),
        sa.Column("lang", sa.Text, nullable=False, server_default="Hinglish"),
        sa.Column("op_text", sa.Text, nullable=False, server_default=""),
        sa.Column("image_path", sa.Text, nullable=True),
        sa.Column("audio_path", sa.Text, nullable=True),
        sa.Column("options", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("correct", ARRAY(sa.SmallInteger), nullable=False, server_default=sa.text("'{}'::smallint[]")),
        sa.Column("okng", sa.Text, nullable=False, server_default="OK"),
        sa.Column("answer_key", sa.Text, nullable=False, server_default=""),
        sa.Column("written", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("voice", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("voice_eval", sa.Text, nullable=False, server_default="Marks"),
        sa.Column("evidence", sa.Text, nullable=False, server_default="None"),
        sa.Column("marks", sa.Numeric(6, 2), nullable=False, server_default="1"),
        sa.Column("mandatory", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("skill", sa.Text, nullable=True),
        sa.Column("subtopic", sa.Text, nullable=True),
        sa.Column("group_key", sa.Text, nullable=True),
        sa.Column("ai_source", JSONB, nullable=True),
        sa.Column("translations", JSONB, nullable=True),
        ck("paper_question", "q_type", ["single", "multi", "okng", "subjective"]),
        ck("paper_question", "input_kind", ["Text", "Image", "Audio"]),
        ck("paper_question", "lang", LANGS),
        ck("paper_question", "okng", ["OK", "NG"]),
        ck("paper_question", "voice_eval", ["OK/NG", "Marks"]),
        ck("paper_question", "evidence", ["None", "Optional", "Required"]),
        ck("paper_question", "skill", SKILLS, nullable=True),
    )
    created("paper_question")
    ix("paper_question", "paper_version_id", "question_key", unique=True)
    ix("paper_question", "paper_version_id", "seq")

    # ============================== Assessment runs ==============================
    op.create_table(
        "assessment_run",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("name", sa.Text, nullable=False),
        fk("assessment_version_id", "assessment_version"),
        fk("evaluator_id", "app_user", nullable=True, ondelete="SET NULL"),
        sa.Column("test_dates", ARRAY(sa.Date), nullable=False),
        sa.Column("closed_count", sa.Integer, nullable=False, server_default="0"),
        sa.Column("is_done", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("is_final", sa.Boolean, nullable=False, server_default=sa.text("false")),
    )
    created("assessment_run")
    ix("assessment_run", "shop_id")
    ix("assessment_run", "assessment_version_id")
    ix("assessment_run", "evaluator_id")

    op.create_table(
        "assessment_run_member",
        *base(),
        fk("run_id", "assessment_run", ondelete="CASCADE"),
        fk("employee_id", "employee"),
    )
    created("assessment_run_member")
    ix("assessment_run_member", "run_id", "employee_id", unique=True)
    ix("assessment_run_member", "employee_id")

    op.create_table(
        "assessment_score",
        *base(),
        fk("run_id", "assessment_run", ondelete="CASCADE"),
        fk("employee_id", "employee"),
        sa.Column("test_index", sa.Integer, nullable=False),
        sa.Column("subs", JSONB, nullable=True),
        sa.Column("answers", JSONB, nullable=True),
        sa.Column("absent", sa.Boolean, nullable=False, server_default=sa.text("false")),
    )
    created("assessment_score")
    ix("assessment_score", "run_id", "employee_id", "test_index", unique=True)
    ix("assessment_score", "employee_id")

    op.create_table(
        "assessment_sitting",
        *base(),
        fk("run_id", "assessment_run", ondelete="CASCADE"),
        sa.Column("test_index", sa.Integer, nullable=False),
        sa.Column("share_mode", sa.Text, nullable=False),
        sa.Column("status", sa.Text, nullable=False, server_default="open"),
        sa.Column("limit_min", sa.Integer, nullable=True),
        sa.Column("opened_at", TSTZ, nullable=False, server_default=sa.text("now()")),
        fk("paper_version_id", "paper_version", nullable=True),
        ck("assessment_sitting", "share_mode", SHARE_MODES),
        ck("assessment_sitting", "status", ["open", "closed"]),
    )
    created("assessment_sitting")
    ix("assessment_sitting", "run_id", "test_index", unique=True)
    ix("assessment_sitting", "paper_version_id")

    # ============================== Batches and results ==============================
    op.create_table(
        "batch",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("name", sa.Text, nullable=False),
        fk("training_id", "training"),
        sa.Column("kind", sa.Text, nullable=False, server_default="new"),
        sa.Column("start_on", sa.Date, nullable=False),
        sa.Column("days", sa.Integer, nullable=False, server_default="1"),
        sa.Column("shift", sa.Text, nullable=False, server_default=""),
        sa.Column("venue", sa.Text, nullable=False, server_default=""),
        fk("evaluator_id", "app_user", nullable=True, ondelete="SET NULL"),
        sa.Column("status", sa.Text, nullable=False, server_default="Planned"),
        sa.Column("delivered", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("plan", JSONB, nullable=True),
        sa.Column("day_offsets", ARRAY(sa.Integer), nullable=True),
        sa.Column("share_mode", sa.Text, nullable=True),
        sa.Column("limit_min", sa.Integer, nullable=True),
        sa.Column("focus", JSONB, nullable=True),
        sa.Column("retest_scope", sa.Text, nullable=True),
        sa.Column("retrain_round", sa.Integer, nullable=True),
        fk("hold_request_id", "approval_request", nullable=True, ondelete="SET NULL"),
        sa.Column("hold_status", sa.Text, nullable=True),
        sa.Column("hold_note", sa.Text, nullable=True),
        sa.Column("second_test", sa.Boolean, nullable=False, server_default=sa.text("false")),
        fk("paper_version_id", "paper_version", nullable=True),
        sa.Column("final_by", sa.Text, nullable=False, server_default="final"),
        fk("from_batch_id", "batch", nullable=True, ondelete="SET NULL"),
        ck("batch", "kind", ["new", "refresher"]),
        ck("batch", "status", BATCH_STATUSES),
        ck("batch", "share_mode", SHARE_MODES, nullable=True),
        ck("batch", "retest_scope", ["failed", "all"], nullable=True),
        ck("batch", "hold_status", ["pending", "returned"], nullable=True),
        ck("batch", "final_by", ["average", "final"]),
    )
    created("batch")
    ix("batch", "shop_id", "status")
    ix("batch", "training_id", "start_on")
    ix("batch", "evaluator_id")
    ix("batch", "hold_request_id")
    ix("batch", "paper_version_id")
    ix("batch", "from_batch_id")

    op.create_table(
        "batch_category",
        *base(),
        fk("batch_id", "batch", ondelete="CASCADE"),
        fk("category_id", "category"),
    )
    created("batch_category")
    ix("batch_category", "batch_id", "category_id", unique=True)
    ix("batch_category", "category_id")

    op.create_table(
        "batch_member",
        *base(),
        fk("batch_id", "batch", ondelete="CASCADE"),
        fk("employee_id", "employee"),
        fk("station_id", "station", nullable=True),
        sa.Column("retest_topics", JSONB, nullable=True),
        sa.Column("manual_pct", PCT, nullable=True),
        sa.Column("manual_absent", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("manual_subs", JSONB, nullable=True),
        sa.Column("manual_pre_pct", PCT, nullable=True),
        sa.Column("manual_pre_absent", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("checks", JSONB, nullable=True),
        sa.Column("pre_checks", JSONB, nullable=True),
        sa.Column("check_note", sa.Text, nullable=True),
        sa.Column("score_edited", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("decision_choice", sa.Text, nullable=True),
        fk("decision_role_id", "role", nullable=True),
        fk("decision_by", "app_user", nullable=True, ondelete="SET NULL"),
        sa.Column("decision_at", TSTZ, nullable=True),
        fk("moved_to_batch_id", "batch", nullable=True, ondelete="SET NULL"),
        sa.Column("moved_at", TSTZ, nullable=True),
        *soft(),  # deleted_at = removePerson
    )
    created("batch_member")
    ix("batch_member", "batch_id", "employee_id", unique=True, where="deleted_at IS NULL")
    ix("batch_member", "employee_id")
    ix("batch_member", "station_id")
    ix("batch_member", "decision_role_id")
    ix("batch_member", "decision_by")
    ix("batch_member", "moved_to_batch_id")

    op.create_table(
        "batch_test",
        *base(),
        fk("batch_id", "batch", ondelete="CASCADE"),
        sa.Column("test_key", sa.Text, nullable=False),
        sa.Column("seq", sa.Integer, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("topics", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("day_no", sa.Integer, nullable=False, server_default="1"),
        sa.Column("held_at", TSTZ, nullable=True),
        sa.Column("share_mode", sa.Text, nullable=True),
        sa.Column("limit_min", sa.Integer, nullable=True),
        ck("batch_test", "share_mode", SHARE_MODES, nullable=True),
    )
    created("batch_test")
    ix("batch_test", "batch_id", "test_key", unique=True)
    ix("batch_test", "batch_id", "seq", unique=True)

    op.create_table(
        "batch_test_score",
        *base(),
        fk("batch_test_id", "batch_test", ondelete="CASCADE"),
        fk("employee_id", "employee"),
        sa.Column("pct", PCT, nullable=False, server_default="0"),
        sa.Column("subs", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("absent", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("edited", sa.Boolean, nullable=False, server_default=sa.text("false")),
    )
    created("batch_test_score")
    ix("batch_test_score", "batch_test_id", "employee_id", unique=True)
    ix("batch_test_score", "employee_id")

    op.create_table(
        "batch_event",
        *base(),
        fk("batch_id", "batch", ondelete="CASCADE"),
        sa.Column("what", sa.Text, nullable=False),
    )
    created("batch_event")
    ix("batch_event", "batch_id", "created_at")

    op.create_table(
        "attempt",
        *base(),
        fk("batch_id", "batch", nullable=True, ondelete="CASCADE"),
        fk("batch_test_id", "batch_test", nullable=True, ondelete="CASCADE"),
        fk("sitting_id", "assessment_sitting", nullable=True, ondelete="CASCADE"),
        sa.Column("phase", sa.Text, nullable=False, server_default="post"),
        fk("employee_id", "employee"),
        sa.Column("status", sa.Text, nullable=False, server_default="Answering"),
        sa.Column("started_at", TSTZ, nullable=True),
        sa.Column("submitted_at", TSTZ, nullable=True),
        sa.Column("superseded_at", TSTZ, nullable=True),
        sa.Column("seeded", JSONB, nullable=True),
        ck("attempt", "phase", ["pre", "post"]),
        ck("attempt", "status", ["Answering", "Submitted"]),
        sa.CheckConstraint("num_nonnulls(batch_id, sitting_id) = 1", name="ck_attempt_one_parent"),
    )
    created("attempt")
    ix("attempt", "batch_id", "batch_test_id", "phase", "employee_id",
       unique=True, where="superseded_at IS NULL AND batch_id IS NOT NULL", name="uq_attempt_batch_open")
    ix("attempt", "sitting_id", "employee_id",
       unique=True, where="superseded_at IS NULL AND sitting_id IS NOT NULL", name="uq_attempt_sitting_open")
    ix("attempt", "batch_test_id")
    ix("attempt", "employee_id")

    op.create_table(
        "attempt_answer",
        *base(),
        fk("attempt_id", "attempt", ondelete="CASCADE"),
        sa.Column("question_key", sa.Text, nullable=False),
        sa.Column("choice", ARRAY(sa.SmallInteger), nullable=True),
        sa.Column("okng", sa.Text, nullable=True),
        sa.Column("answer_text", sa.Text, nullable=True),
        sa.Column("marks", sa.Numeric(6, 2), nullable=True),
        sa.Column("override", sa.Boolean, nullable=False, server_default=sa.text("false")),
        ck("attempt_answer", "okng", ["OK", "NG"], nullable=True),
    )
    created("attempt_answer")
    ix("attempt_answer", "attempt_id", "question_key", unique=True)

    op.create_table(
        "result_approval_step",
        *base(),
        fk("batch_id", "batch", nullable=True, ondelete="CASCADE"),
        fk("run_id", "assessment_run", nullable=True, ondelete="CASCADE"),
        sa.Column("seq", sa.Integer, nullable=False),
        fk("role_id", "role"),
        sa.Column("status", sa.Text, nullable=False, server_default="waiting"),
        fk("acted_by", "app_user", nullable=True, ondelete="SET NULL"),
        sa.Column("for_people", JSONB, nullable=True),
        sa.Column("acted_at", TSTZ, nullable=True),
        sa.Column("note", sa.Text, nullable=True),
        sa.Column("need", sa.Integer, nullable=True),
        sa.Column("signed", JSONB, nullable=True),
        sa.Column("with_roles", JSONB, nullable=True),
        sa.Column("signed_roles", JSONB, nullable=True),
        sa.Column("due", JSONB, nullable=True),
        sa.Column("due_at", TSTZ, nullable=True),
        sa.Column("late", sa.Boolean, nullable=False, server_default=sa.text("false")),
        ck("result_approval_step", "status", ["waiting", "pending", "approved"]),
        sa.CheckConstraint("num_nonnulls(batch_id, run_id) = 1", name="ck_result_approval_step_one_parent"),
    )
    created("result_approval_step")
    ix("result_approval_step", "batch_id", "seq")
    ix("result_approval_step", "run_id", "seq")
    ix("result_approval_step", "role_id", "status")
    ix("result_approval_step", "acted_by")

    op.create_table(
        "result",
        *base(),
        fk("employee_id", "employee"),
        fk("shop_id", "shop"),
        fk("training_id", "training"),
        fk("batch_id", "batch", nullable=True, ondelete="SET NULL"),
        sa.Column("result_on", sa.Date, nullable=False),
        sa.Column("kind", sa.Text, nullable=False, server_default="new"),
        sa.Column("pct", PCT, nullable=False),
        sa.Column("passed", sa.Boolean, nullable=False),
        sa.Column("pre_pct", PCT, nullable=True),
        sa.Column("subs", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("attempts", sa.Integer, nullable=False, server_default="1"),
        sa.Column("decision", sa.Text, nullable=True),
        sa.Column("retrain", JSONB, nullable=True),
        ck("result", "kind", ["new", "refresher"]),
    )
    created("result")
    ix("result", "employee_id", "training_id", "result_on")
    ix("result", "training_id")
    ix("result", "shop_id", "result_on")
    ix("result", "batch_id")

    op.create_table(
        "result_reward",
        *base(),
        fk("result_id", "result", ondelete="CASCADE"),
        fk("outcome_id", "outcome"),
    )
    created("result_reward")
    ix("result_reward", "result_id", "outcome_id", unique=True)
    ix("result_reward", "outcome_id")

    # ============================== Stations: seats, skills, OJT ==============================
    op.create_table(
        "seat",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("seat_key", sa.Text, nullable=False),
        sa.Column("group_code", sa.Text, nullable=False),
        sa.Column("kind", sa.Text, nullable=False),
        sa.Column("code", sa.Text, nullable=False),
        fk("station_id", "station", nullable=True),
        fk("employee_id", "employee", nullable=True, ondelete="SET NULL"),
        sa.Column("import_staff_no", sa.Text, nullable=True),
        ck("seat", "group_code", GROUPS),
        ck("seat", "kind", ["station", "cover"]),
    )
    created("seat")
    ix("seat", "shop_id", "seat_key", unique=True)
    ix("seat", "station_id")
    ix("seat", "employee_id")

    op.create_table(
        "alloc_event",
        *base(),
        fk("shop_id", "shop"),
        fk("seat_id", "seat", ondelete="CASCADE"),
        fk("employee_id", "employee"),
        sa.Column("code", sa.Text, nullable=False),
        sa.Column("group_code", sa.Text, nullable=False),
        sa.Column("how", sa.Text, nullable=False),
        ck("alloc_event", "group_code", GROUPS),
        ck("alloc_event", "how", ["allocated", "auto", "ojt", "freed"]),
    )
    created("alloc_event")
    ix("alloc_event", "shop_id", "created_at")
    ix("alloc_event", "seat_id")
    ix("alloc_event", "employee_id")

    op.create_table(
        "employee_skill",
        *base(),
        fk("employee_id", "employee", ondelete="CASCADE"),
        fk("station_id", "station"),
        sa.Column("level", sa.SmallInteger, nullable=False),
        sa.Column("source", sa.Text, nullable=False, server_default="import"),
        sa.CheckConstraint("level BETWEEN 0 AND 4", name="ck_employee_skill_level"),
        ck("employee_skill", "source", ["import", "ojt", "l4-test", "manual", "expiry", "deskill", "demo"]),
    )
    created("employee_skill")
    ix("employee_skill", "employee_id", "station_id", unique=True)
    ix("employee_skill", "station_id", "level")

    op.create_table(
        "level_event",
        *base(),
        fk("employee_id", "employee", ondelete="CASCADE"),
        fk("station_id", "station"),
        sa.Column("from_level", sa.SmallInteger, nullable=False),
        sa.Column("to_level", sa.SmallInteger, nullable=False),
        sa.Column("source", sa.Text, nullable=False),
        sa.Column("ref", sa.Text, nullable=True),
        sa.Column("note", sa.Text, nullable=True),
        ck("level_event", "source", ["import", "ojt", "l4-test", "manual", "expiry", "deskill"]),
        sa.CheckConstraint("from_level BETWEEN 0 AND 4 AND to_level BETWEEN 0 AND 4", name="ck_level_event_levels"),
    )
    created("level_event")
    ix("level_event", "employee_id", "created_at")
    ix("level_event", "station_id")

    op.create_table(
        "placement",
        *base(),
        fk("employee_id", "employee", ondelete="CASCADE"),
        fk("station_id", "station"),
        sa.Column("group_code", sa.Text, nullable=False),
        fk("mentor_id", "employee"),
        sa.Column("started_at", TSTZ, nullable=False),
        fk("batch_id", "batch", nullable=True, ondelete="SET NULL"),
        sa.Column("status", sa.Text, nullable=False, server_default="ojt"),
        sa.Column("ended_at", TSTZ, nullable=True),
        sa.Column("note", sa.Text, nullable=True),
        ck("placement", "group_code", GROUPS),
        ck("placement", "status", ["ojt", "passed", "stopped"]),
    )
    created("placement")
    ix("placement", "employee_id", "status")
    ix("placement", "station_id", "status")
    ix("placement", "mentor_id")
    ix("placement", "batch_id")

    op.create_table(
        "station_lead",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("group_code", sa.Text, nullable=False, server_default=""),
        sa.Column("role", sa.Text, nullable=False),
        sa.Column("staff_no", sa.Text, nullable=False),
        sa.Column("origin", sa.Text, nullable=False),
        fk("employee_id", "employee", nullable=True, ondelete="SET NULL"),
        ck("station_lead", "group_code", ["", "A", "B"]),
        ck("station_lead", "role", ["Shift incharge", "Line incharge", "Supervisor"]),
        ck("station_lead", "origin", ["deployment", "role_master"]),
    )
    created("station_lead")
    ix("station_lead", "shop_id", "origin", "role", "group_code", "staff_no", unique=True, name="uq_station_lead")
    ix("station_lead", "employee_id")

    op.create_table(
        "station_offline_staff",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("label", sa.Text, nullable=False),
        sa.Column("staff_no", sa.Text, nullable=True),
    )
    created("station_offline_staff")
    ix("station_offline_staff", "shop_id", "label", unique=True)

    op.create_table(
        "station_import",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("files", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("checks", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("confirmed", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("confirmed_at", TSTZ, nullable=True),
    )
    created("station_import")
    ix("station_import", "shop_id", "created_at")

    # ============================== Notices ==============================
    op.create_table(
        "notice",
        *base(),
        fk("shop_id", "shop"),
        sa.Column("kind", sa.Text, nullable=False),
        sa.Column("title", sa.Text, nullable=False),
        sa.Column("sub", sa.Text, nullable=True),
        sa.Column("link_to", sa.Text, nullable=False, server_default=""),
        sa.Column("sent_by", sa.Text, nullable=True),
        sa.Column("paper_key", sa.Text, nullable=True),
        sa.Column("closed_at", TSTZ, nullable=True),
        ck("notice", "kind", ["info", "paper"]),
    )
    created("notice")
    ix("notice", "shop_id", "created_at")
    ix("notice", "paper_key")

    op.create_table(
        "notice_recipient",
        *base(),
        fk("notice_id", "notice", ondelete="CASCADE"),
        fk("user_id", "app_user", ondelete="CASCADE"),
        sa.Column("read_at", TSTZ, nullable=True),
    )
    created("notice_recipient")
    ix("notice_recipient", "notice_id", "user_id", unique=True)
    ix("notice_recipient", "user_id", "read_at")

    # ============================== updated_at triggers ==============================
    for t in TABLES:
        op.execute(
            f"CREATE TRIGGER trg_{t}_updated_at BEFORE UPDATE ON {t} "
            f"FOR EACH ROW EXECUTE FUNCTION set_updated_at()"
        )


# ---------------------------------------------------------------- downgrade
# Drops in reverse order. Cycle FKs are dropped first. Fixed lists, so downgrade
# does not depend on upgrade() having run in the same process.
DOWN_LATE_FKS = [
    ("paper", "fk_paper_live_version_id"),
    ("assessment", "fk_assessment_live_version_id"),
    ("pathway", "fk_pathway_live_version_id"),
    ("training", "fk_training_live_version_id"),
    ("workflow", "fk_workflow_live_version_id"),
    ("app_user", "fk_app_user_employee_id"),
    ("plant", "fk_plant_created_by"),
]
DOWN_TABLES = [
    "notice_recipient", "notice",
    "station_import", "station_offline_staff", "station_lead", "placement", "level_event",
    "employee_skill", "alloc_event", "seat",
    "result_reward", "result", "result_approval_step", "attempt_answer", "attempt",
    "batch_event", "batch_test_score", "batch_test", "batch_member", "batch_category", "batch",
    "assessment_sitting", "assessment_score", "assessment_run_member", "assessment_run",
    "paper_question", "paper_version", "paper",
    "assessment_version_category", "assessment_version", "assessment",
    "gate_pass", "missing_pathway_member", "missing_pathway", "pathway_stage_training",
    "pathway_stage", "pathway_item", "pathway_version", "pathway", "pathway_group",
    "refresher_task", "refresher_flow", "employee_retrain", "employee_override",
    "training_suggestion_dismissal", "training_log", "training_version_reward",
    "training_version_station", "training_version_category", "training_subtopic",
    "training_version", "training_material", "training", "main_head",
    "workflow_setup", "workflow_version", "workflow",
    "employee_history", "employee_profile", "employee", "intake_batch",
    "approval_comment", "approval_step", "approval_part", "approval_request",
    "activity", "catalogue_training", "station_wis_step", "station", "trigger_event",
    "outcome", "category", "user_role", "role_permission", "role", "shop", "app_user", "plant",
]


def downgrade() -> None:
    for table, name in DOWN_LATE_FKS:
        op.drop_constraint(name, table, type_="foreignkey")
    for t in DOWN_TABLES:
        op.drop_table(t)
    op.execute("DROP FUNCTION IF EXISTS set_updated_at()")
