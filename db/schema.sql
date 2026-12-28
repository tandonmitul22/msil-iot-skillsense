-- Skillsense schema, PostgreSQL 16 (W1-A, 28 Dec 2026)
--
-- GENERATED from db/migrations/versions/0001_initial.py with
--   alembic upgrade head --sql
-- Do not edit by hand. Change the migration, then regenerate this file.
-- The Alembic bookkeeping table (alembic_version) is left out.
--
-- Load into an empty database:  psql -v ON_ERROR_STOP=1 -f schema.sql
-- Design notes: docs/schema/domain-model.md

BEGIN;

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
        BEGIN
            NEW.updated_at := now();
            RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;

CREATE TABLE plant (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    location TEXT NOT NULL,
    PRIMARY KEY (id)
);

CREATE UNIQUE INDEX uq_plant_code ON plant (code);

CREATE TABLE app_user (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    login TEXT NOT NULL,
    name TEXT NOT NULL,
    title TEXT DEFAULT '' NOT NULL,
    employee_id UUID,
    password_hash TEXT,
    is_active BOOLEAN DEFAULT true NOT NULL,
    last_login_at TIMESTAMP WITH TIME ZONE,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_app_user_plant_id ON app_user (plant_id);

CREATE UNIQUE INDEX uq_app_user_plant_id_login ON app_user (plant_id, login) WHERE deleted_at IS NULL;

ALTER TABLE plant ADD CONSTRAINT fk_plant_created_by FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL;

CREATE INDEX ix_plant_created_by ON plant (created_by);

CREATE TABLE shop (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    group_name TEXT NOT NULL,
    vertical TEXT NOT NULL,
    short_name TEXT DEFAULT '' NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_shop_vertical CHECK (vertical IN ('Production', 'QA')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_shop_plant_id ON shop (plant_id);

CREATE UNIQUE INDEX uq_shop_plant_id_code ON shop (plant_id, code);

CREATE TABLE role (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    scope TEXT NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_role_scope CHECK (scope IN ('Enterprise', 'Plant', 'Shop', 'External', 'Trainee')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_role_plant_id ON role (plant_id);

CREATE UNIQUE INDEX uq_role_plant_id_code ON role (plant_id, code) WHERE deleted_at IS NULL;

CREATE TABLE role_permission (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    role_id UUID NOT NULL,
    cap TEXT NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_role_permission_cap CHECK (cap IN ('trainings', 'sections', 'pathway', 'scope', 'paper.classroom', 'paper.ojt', 'paper.l4', 'paper.wis', 'paper.refresher', 'paper.msta', 'workflows', 'masters', 'people')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(role_id) REFERENCES role (id) ON DELETE CASCADE
);

CREATE INDEX ix_role_permission_plant_id ON role_permission (plant_id);

CREATE UNIQUE INDEX uq_role_permission_role_id_cap ON role_permission (role_id, cap);

CREATE TABLE user_role (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    user_id UUID NOT NULL,
    role_id UUID NOT NULL,
    shop_id UUID NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(user_id) REFERENCES app_user (id) ON DELETE CASCADE,
    FOREIGN KEY(role_id) REFERENCES role (id) ON DELETE RESTRICT,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_user_role_plant_id ON user_role (plant_id);

CREATE UNIQUE INDEX uq_user_role_user_id_role_id_shop_id ON user_role (user_id, role_id, shop_id) WHERE deleted_at IS NULL;

CREATE INDEX ix_user_role_role_id_shop_id ON user_role (role_id, shop_id);

CREATE INDEX ix_user_role_shop_id ON user_role (shop_id);

CREATE TABLE category (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    note TEXT DEFAULT '' NOT NULL,
    headcount INTEGER DEFAULT '0' NOT NULL,
    color TEXT DEFAULT '#2563eb' NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_category_plant_id ON category (plant_id);

CREATE UNIQUE INDEX uq_category_plant_id_code ON category (plant_id, code) WHERE deleted_at IS NULL;

CREATE TABLE outcome (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    sort_order INTEGER DEFAULT '0' NOT NULL,
    validity_months INTEGER DEFAULT '0' NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_outcome_kind CHECK (kind IN ('Level', 'Badge', 'Certificate')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_outcome_plant_id ON outcome (plant_id);

CREATE UNIQUE INDEX uq_outcome_plant_id_code ON outcome (plant_id, code) WHERE deleted_at IS NULL;

CREATE TABLE trigger_event (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    source TEXT NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_trigger_event_source CHECK (source IN ('HR', 'MES', 'Deployment master', 'WIS', 'Quality', 'Attendance', 'Schedule', 'Manual')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_trigger_event_plant_id ON trigger_event (plant_id);

CREATE UNIQUE INDEX uq_trigger_event_plant_id_code ON trigger_event (plant_id, code) WHERE deleted_at IS NULL;

CREATE TABLE station (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    group_name TEXT DEFAULT 'Assembly' NOT NULL,
    line TEXT DEFAULT '' NOT NULL,
    area TEXT DEFAULT '' NOT NULL,
    wis_rev INTEGER DEFAULT '1' NOT NULL,
    changed_steps INTEGER[],
    maru TEXT DEFAULT '' NOT NULL,
    four_m TEXT DEFAULT '' NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_station_maru CHECK (maru IN ('', 'A', 'A/AR')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_station_plant_id ON station (plant_id);

CREATE UNIQUE INDEX uq_station_shop_id_code ON station (shop_id, code) WHERE deleted_at IS NULL;

CREATE TABLE station_wis_step (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    station_id UUID NOT NULL,
    seq INTEGER NOT NULL,
    step_text TEXT NOT NULL,
    kind TEXT NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_station_wis_step_kind CHECK (kind IN ('safety', 'quality', 'torque', 'normal')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(station_id) REFERENCES station (id) ON DELETE CASCADE
);

CREATE INDEX ix_station_wis_step_plant_id ON station_wis_step (plant_id);

CREATE UNIQUE INDEX uq_station_wis_step_station_id_seq ON station_wis_step (station_id, seq);

CREATE TABLE catalogue_training (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    format TEXT NOT NULL,
    hours NUMERIC(6, 2) NOT NULL,
    subtopics JSONB DEFAULT '[]'::jsonb NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_catalogue_training_format CHECK (format IN ('Classroom', 'E-learning', 'On the floor', 'Practical', 'Drill', 'Workshop')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_catalogue_training_plant_id ON catalogue_training (plant_id);

CREATE UNIQUE INDEX uq_catalogue_training_plant_id_code ON catalogue_training (plant_id, code);

CREATE TABLE activity (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    by_name TEXT NOT NULL,
    verb TEXT NOT NULL,
    what TEXT NOT NULL,
    link_to TEXT,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT
);

CREATE INDEX ix_activity_plant_id ON activity (plant_id);

CREATE INDEX ix_activity_shop_id_created_at ON activity (shop_id, created_at);

CREATE TABLE approval_request (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    version_label TEXT DEFAULT '' NOT NULL,
    link TEXT DEFAULT '' NOT NULL,
    submitted_by UUID,
    submitted_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    note TEXT DEFAULT '' NOT NULL,
    diff JSONB DEFAULT '[]'::jsonb NOT NULL,
    status TEXT DEFAULT 'pending' NOT NULL,
    inform_roles JSONB,
    decided_at TIMESTAMP WITH TIME ZONE,
    withdrawn_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (id),
    CONSTRAINT ck_approval_request_kind CHECK (kind IN ('training', 'pathway', 'paper', 'workflow', 'batch', 'employee', 'pathwayDelete', 'assessment', 'area', 'level')),
    CONSTRAINT ck_approval_request_status CHECK (status IN ('pending', 'approved', 'sent-back', 'withdrawn')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(submitted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_approval_request_plant_id ON approval_request (plant_id);

CREATE INDEX ix_approval_request_shop_id_status ON approval_request (shop_id, status);

CREATE INDEX ix_approval_request_submitted_by ON approval_request (submitted_by);

CREATE TABLE approval_part (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    request_id UUID NOT NULL,
    seq INTEGER DEFAULT '0' NOT NULL,
    kind TEXT NOT NULL,
    doc_key TEXT NOT NULL,
    label TEXT NOT NULL,
    version_label TEXT DEFAULT '' NOT NULL,
    change_kind TEXT,
    payload JSONB,
    PRIMARY KEY (id),
    CONSTRAINT ck_approval_part_kind CHECK (kind IN ('training', 'pathway', 'paper', 'workflow', 'batch', 'employee', 'pathwayDelete', 'assessment', 'area', 'level')),
    CONSTRAINT ck_approval_part_change_kind CHECK (change_kind IS NULL OR change_kind IN ('Add', 'Edit', 'Close')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(request_id) REFERENCES approval_request (id) ON DELETE CASCADE
);

CREATE INDEX ix_approval_part_plant_id ON approval_part (plant_id);

CREATE INDEX ix_approval_part_request_id ON approval_part (request_id);

CREATE INDEX ix_approval_part_kind_doc_key ON approval_part (kind, doc_key);

CREATE TABLE approval_step (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    request_id UUID NOT NULL,
    seq INTEGER NOT NULL,
    role_id UUID NOT NULL,
    action TEXT NOT NULL,
    name TEXT,
    people JSONB,
    sign_all BOOLEAN DEFAULT false NOT NULL,
    sign_n INTEGER,
    skip_self BOOLEAN DEFAULT false NOT NULL,
    only_if JSONB,
    due JSONB,
    back_to TEXT,
    with_roles JSONB,
    status TEXT DEFAULT 'waiting' NOT NULL,
    acted_by UUID,
    acted_at TIMESTAMP WITH TIME ZONE,
    note TEXT,
    signed JSONB,
    signed_roles JSONB,
    due_at TIMESTAMP WITH TIME ZONE,
    escalated BOOLEAN DEFAULT false NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_approval_step_action CHECK (action IN ('Review', 'Check', 'Approve', 'Inform')),
    CONSTRAINT ck_approval_step_status CHECK (status IN ('waiting', 'pending', 'approved', 'sent-back')),
    CONSTRAINT ck_approval_step_back_to CHECK (back_to IS NULL OR back_to IN ('sender', 'previous')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(request_id) REFERENCES approval_request (id) ON DELETE CASCADE,
    FOREIGN KEY(role_id) REFERENCES role (id) ON DELETE RESTRICT,
    FOREIGN KEY(acted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_approval_step_plant_id ON approval_step (plant_id);

CREATE UNIQUE INDEX uq_approval_step_request_id_seq ON approval_step (request_id, seq);

CREATE INDEX ix_approval_step_role_id_status ON approval_step (role_id, status);

CREATE INDEX ix_approval_step_acted_by ON approval_step (acted_by);

CREATE TABLE approval_comment (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    request_id UUID NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(request_id) REFERENCES approval_request (id) ON DELETE CASCADE
);

CREATE INDEX ix_approval_comment_plant_id ON approval_comment (plant_id);

CREATE INDEX ix_approval_comment_request_id_created_at ON approval_comment (request_id, created_at);

CREATE TABLE intake_batch (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    category_id UUID NOT NULL,
    start_on DATE NOT NULL,
    shift TEXT NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_intake_batch_shift CHECK (shift IN ('A', 'B', 'C')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(category_id) REFERENCES category (id) ON DELETE RESTRICT
);

CREATE INDEX ix_intake_batch_plant_id ON intake_batch (plant_id);

CREATE UNIQUE INDEX uq_intake_batch_shop_id_code ON intake_batch (shop_id, code);

CREATE INDEX ix_intake_batch_category_id ON intake_batch (category_id);

CREATE TABLE employee (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    emp_no TEXT NOT NULL,
    name TEXT NOT NULL,
    category_id UUID NOT NULL,
    shift TEXT NOT NULL,
    intake_batch_id UUID,
    source TEXT NOT NULL,
    joined_at TIMESTAMP WITH TIME ZONE NOT NULL,
    pathway_hold_from TEXT,
    pathway_hold_at TIMESTAMP WITH TIME ZONE,
    pending_request_id UUID,
    photo_path TEXT,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_employee_shift CHECK (shift IN ('A', 'B', 'C')),
    CONSTRAINT ck_employee_source CHECK (source IN ('HR', 'Upload', 'Manual')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(category_id) REFERENCES category (id) ON DELETE RESTRICT,
    FOREIGN KEY(intake_batch_id) REFERENCES intake_batch (id) ON DELETE SET NULL,
    FOREIGN KEY(pending_request_id) REFERENCES approval_request (id) ON DELETE SET NULL,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_employee_plant_id ON employee (plant_id);

CREATE UNIQUE INDEX uq_employee_plant_id_emp_no ON employee (plant_id, emp_no) WHERE deleted_at IS NULL;

CREATE INDEX ix_employee_shop_id_category_id ON employee (shop_id, category_id);

CREATE INDEX ix_employee_category_id ON employee (category_id);

CREATE INDEX ix_employee_intake_batch_id ON employee (intake_batch_id);

CREATE INDEX ix_employee_pending_request_id ON employee (pending_request_id);

ALTER TABLE app_user ADD CONSTRAINT fk_app_user_employee_id FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE SET NULL;

CREATE INDEX ix_app_user_employee_id ON app_user (employee_id);

CREATE TABLE employee_profile (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    employee_id UUID NOT NULL,
    dob DATE,
    gender TEXT,
    blood_group TEXT,
    mobile TEXT,
    emergency_contact TEXT,
    home_address TEXT,
    languages TEXT[],
    supervisor_name TEXT,
    line TEXT,
    station_text TEXT,
    contract TEXT,
    skill_level_text TEXT,
    attendance_pct NUMERIC(5, 2),
    kaizens INTEGER,
    safety_days INTEGER,
    education JSONB,
    PRIMARY KEY (id),
    CONSTRAINT ck_employee_profile_gender CHECK (gender IS NULL OR gender IN ('Male', 'Female')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE CASCADE
);

CREATE INDEX ix_employee_profile_plant_id ON employee_profile (plant_id);

CREATE UNIQUE INDEX uq_employee_profile_employee_id ON employee_profile (employee_id);

CREATE TABLE employee_history (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    employee_id UUID NOT NULL,
    happened_on DATE NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    place TEXT,
    PRIMARY KEY (id),
    CONSTRAINT ck_employee_history_kind CHECK (kind IN ('join', 'move', 'role', 'cert', 'award', 'level')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE CASCADE
);

CREATE INDEX ix_employee_history_plant_id ON employee_history (plant_id);

CREATE INDEX ix_employee_history_employee_id_happened_on ON employee_history (employee_id, happened_on);

CREATE TABLE workflow (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID,
    workflow_key TEXT NOT NULL,
    use TEXT NOT NULL,
    version INTEGER DEFAULT '0' NOT NULL,
    minor INTEGER DEFAULT '0' NOT NULL,
    live_version_id UUID,
    draft JSONB,
    request_id UUID,
    sent_back_by UUID,
    sent_back_at TIMESTAMP WITH TIME ZONE,
    sent_back_note TEXT,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_workflow_use CHECK (use IN ('pathway', 'configuration', 'content', 'paper', 'batch', 'employee', 'pathwayDelete', 'stage')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(request_id) REFERENCES approval_request (id) ON DELETE SET NULL,
    FOREIGN KEY(sent_back_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_workflow_plant_id ON workflow (plant_id);

CREATE UNIQUE INDEX uq_workflow_plant_id_workflow_key ON workflow (plant_id, workflow_key) WHERE deleted_at IS NULL;

CREATE INDEX ix_workflow_shop_id_use ON workflow (shop_id, use);

CREATE INDEX ix_workflow_request_id ON workflow (request_id);

CREATE TABLE workflow_version (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    workflow_id UUID NOT NULL,
    version INTEGER NOT NULL,
    minor INTEGER DEFAULT '0' NOT NULL,
    kind TEXT NOT NULL,
    note TEXT DEFAULT '' NOT NULL,
    request_id UUID,
    name TEXT NOT NULL,
    use TEXT NOT NULL,
    steps JSONB DEFAULT '[]'::jsonb NOT NULL,
    default_for JSONB,
    back_to TEXT,
    due JSONB,
    skip_self BOOLEAN DEFAULT false NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_workflow_version_kind CHECK (kind IN ('approved', 'sequence', 'direct')),
    CONSTRAINT ck_workflow_version_use CHECK (use IN ('pathway', 'configuration', 'content', 'paper', 'batch', 'employee', 'pathwayDelete', 'stage')),
    CONSTRAINT ck_workflow_version_back_to CHECK (back_to IS NULL OR back_to IN ('sender', 'previous')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(workflow_id) REFERENCES workflow (id) ON DELETE CASCADE,
    FOREIGN KEY(request_id) REFERENCES approval_request (id) ON DELETE SET NULL
);

CREATE INDEX ix_workflow_version_plant_id ON workflow_version (plant_id);

CREATE UNIQUE INDEX uq_workflow_version_workflow_id_version_minor ON workflow_version (workflow_id, version, minor);

CREATE INDEX ix_workflow_version_request_id ON workflow_version (request_id);

ALTER TABLE workflow ADD CONSTRAINT fk_workflow_live_version_id FOREIGN KEY(live_version_id) REFERENCES workflow_version (id) ON DELETE SET NULL;

CREATE INDEX ix_workflow_live_version_id ON workflow (live_version_id);

CREATE TABLE workflow_setup (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    done BOOLEAN DEFAULT false NOT NULL,
    enabled JSONB DEFAULT '{}'::jsonb NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT
);

CREATE INDEX ix_workflow_setup_plant_id ON workflow_setup (plant_id);

CREATE UNIQUE INDEX uq_workflow_setup_shop_id ON workflow_setup (shop_id);

CREATE TABLE main_head (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    station_based BOOLEAN DEFAULT false NOT NULL,
    is_system BOOLEAN DEFAULT false NOT NULL,
    note TEXT,
    seq INTEGER DEFAULT '0' NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_main_head_plant_id ON main_head (plant_id);

CREATE UNIQUE INDEX uq_main_head_shop_id_code ON main_head (shop_id, code) WHERE deleted_at IS NULL;

CREATE TABLE training (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    code TEXT NOT NULL,
    version INTEGER DEFAULT '0' NOT NULL,
    minor INTEGER DEFAULT '0' NOT NULL,
    live_version_id UUID,
    draft JSONB,
    request_id UUID,
    sent_back_by UUID,
    sent_back_at TIMESTAMP WITH TIME ZONE,
    sent_back_note TEXT,
    result_flow JSONB,
    paper_workflow_id UUID,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(request_id) REFERENCES approval_request (id) ON DELETE SET NULL,
    FOREIGN KEY(sent_back_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(paper_workflow_id) REFERENCES workflow (id) ON DELETE SET NULL,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_training_plant_id ON training (plant_id);

CREATE UNIQUE INDEX uq_training_shop_id_code ON training (shop_id, code) WHERE deleted_at IS NULL;

CREATE INDEX ix_training_request_id ON training (request_id);

CREATE INDEX ix_training_paper_workflow_id ON training (paper_workflow_id);

CREATE TABLE training_material (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    training_id UUID NOT NULL,
    material_version INTEGER NOT NULL,
    file_path TEXT NOT NULL,
    slides JSONB DEFAULT '[]'::jsonb NOT NULL,
    note TEXT,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(training_id) REFERENCES training (id) ON DELETE CASCADE
);

CREATE INDEX ix_training_material_plant_id ON training_material (plant_id);

CREATE UNIQUE INDEX uq_training_material_training_id_material_version ON training_material (training_id, material_version);

CREATE TABLE training_version (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    training_id UUID NOT NULL,
    version INTEGER NOT NULL,
    minor INTEGER DEFAULT '0' NOT NULL,
    kind TEXT NOT NULL,
    note TEXT DEFAULT '' NOT NULL,
    request_id UUID,
    name TEXT NOT NULL,
    head_id UUID NOT NULL,
    format TEXT NOT NULL,
    hours NUMERIC(6, 2) NOT NULL,
    paper_type TEXT DEFAULT 'classroom' NOT NULL,
    source TEXT DEFAULT 'Shop' NOT NULL,
    source_detail TEXT,
    locked BOOLEAN DEFAULT false NOT NULL,
    closed BOOLEAN DEFAULT false NOT NULL,
    spacing JSONB,
    min_days INTEGER,
    station_specific BOOLEAN DEFAULT false NOT NULL,
    for_all BOOLEAN DEFAULT false NOT NULL,
    refresher_for_id UUID,
    material_id UUID,
    evaluator_role_id UUID,
    approver_role_codes JSONB DEFAULT '[]'::jsonb NOT NULL,
    eval_method TEXT NOT NULL,
    api_config JSONB,
    test_plan TEXT DEFAULT 'post' NOT NULL,
    criterion_type TEXT DEFAULT 'Score' NOT NULL,
    criterion_score NUMERIC(5, 2) DEFAULT '70' NOT NULL,
    freq TEXT DEFAULT 'One time' NOT NULL,
    repeat_count INTEGER DEFAULT '1' NOT NULL,
    result_basis TEXT DEFAULT 'average' NOT NULL,
    refresher_n INTEGER,
    refresher_unit TEXT,
    refresher_paper BOOLEAN DEFAULT false NOT NULL,
    expiry_n INTEGER,
    expiry_unit TEXT,
    expiry_plan JSONB,
    retrigger JSONB,
    PRIMARY KEY (id),
    CONSTRAINT ck_training_version_kind CHECK (kind IN ('approved', 'sequence', 'direct')),
    CONSTRAINT ck_training_version_format CHECK (format IN ('Classroom', 'E-learning', 'On the floor', 'Practical', 'Drill', 'Workshop')),
    CONSTRAINT ck_training_version_paper_type CHECK (paper_type IN ('classroom', 'ojt', 'l4', 'wis', 'msta')),
    CONSTRAINT ck_training_version_source CHECK (source IN ('Enterprise', 'Shop', 'Similar shop', 'WIS engine', 'Standard catalogue', 'New in pathway')),
    CONSTRAINT ck_training_version_eval_method CHECK (eval_method IN ('Assessment', 'OkNg', 'API')),
    CONSTRAINT ck_training_version_test_plan CHECK (test_plan IN ('post', 'prepost')),
    CONSTRAINT ck_training_version_criterion_type CHECK (criterion_type IN ('Score', 'None')),
    CONSTRAINT ck_training_version_freq CHECK (freq IN ('One time', 'Monthly', 'Quarterly', 'Half-yearly', 'Yearly')),
    CONSTRAINT ck_training_version_result_basis CHECK (result_basis IN ('each', 'average')),
    CONSTRAINT ck_training_version_refresher_unit CHECK (refresher_unit IS NULL OR refresher_unit IN ('days', 'months', 'years')),
    CONSTRAINT ck_training_version_expiry_unit CHECK (expiry_unit IS NULL OR expiry_unit IN ('days', 'months', 'years')),
    CONSTRAINT ck_training_version_criterion_score_range CHECK (criterion_score BETWEEN 0 AND 100),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(training_id) REFERENCES training (id) ON DELETE CASCADE,
    FOREIGN KEY(request_id) REFERENCES approval_request (id) ON DELETE SET NULL,
    FOREIGN KEY(head_id) REFERENCES main_head (id) ON DELETE RESTRICT,
    FOREIGN KEY(refresher_for_id) REFERENCES training (id) ON DELETE RESTRICT,
    FOREIGN KEY(material_id) REFERENCES training_material (id) ON DELETE SET NULL,
    FOREIGN KEY(evaluator_role_id) REFERENCES role (id) ON DELETE RESTRICT
);

CREATE INDEX ix_training_version_plant_id ON training_version (plant_id);

CREATE UNIQUE INDEX uq_training_version_training_id_version_minor ON training_version (training_id, version, minor);

CREATE INDEX ix_training_version_request_id ON training_version (request_id);

CREATE INDEX ix_training_version_head_id ON training_version (head_id);

CREATE INDEX ix_training_version_refresher_for_id ON training_version (refresher_for_id);

CREATE INDEX ix_training_version_material_id ON training_version (material_id);

CREATE INDEX ix_training_version_evaluator_role_id ON training_version (evaluator_role_id);

ALTER TABLE training ADD CONSTRAINT fk_training_live_version_id FOREIGN KEY(live_version_id) REFERENCES training_version (id) ON DELETE SET NULL;

CREATE INDEX ix_training_live_version_id ON training (live_version_id);

CREATE TABLE training_subtopic (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    training_version_id UUID NOT NULL,
    subtopic_key TEXT NOT NULL,
    seq INTEGER NOT NULL,
    title TEXT NOT NULL,
    criterion_type TEXT DEFAULT 'Score' NOT NULL,
    criterion_score NUMERIC(5, 2) DEFAULT '70' NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_training_subtopic_criterion_type CHECK (criterion_type IN ('Score', 'None')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(training_version_id) REFERENCES training_version (id) ON DELETE CASCADE
);

CREATE INDEX ix_training_subtopic_plant_id ON training_subtopic (plant_id);

CREATE UNIQUE INDEX uq_training_subtopic_training_version_id_seq ON training_subtopic (training_version_id, seq);

CREATE UNIQUE INDEX uq_training_subtopic_version_key ON training_subtopic (training_version_id, subtopic_key);

CREATE TABLE training_version_category (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    training_version_id UUID NOT NULL,
    category_id UUID NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(training_version_id) REFERENCES training_version (id) ON DELETE CASCADE,
    FOREIGN KEY(category_id) REFERENCES category (id) ON DELETE RESTRICT
);

CREATE INDEX ix_training_version_category_plant_id ON training_version_category (plant_id);

CREATE UNIQUE INDEX uq_tv_category ON training_version_category (training_version_id, category_id);

CREATE INDEX ix_training_version_category_category_id ON training_version_category (category_id);

CREATE TABLE training_version_station (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    training_version_id UUID NOT NULL,
    station_id UUID NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(training_version_id) REFERENCES training_version (id) ON DELETE CASCADE,
    FOREIGN KEY(station_id) REFERENCES station (id) ON DELETE RESTRICT
);

CREATE INDEX ix_training_version_station_plant_id ON training_version_station (plant_id);

CREATE UNIQUE INDEX uq_tv_station ON training_version_station (training_version_id, station_id);

CREATE INDEX ix_training_version_station_station_id ON training_version_station (station_id);

CREATE TABLE training_version_reward (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    training_version_id UUID NOT NULL,
    outcome_id UUID NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(training_version_id) REFERENCES training_version (id) ON DELETE CASCADE,
    FOREIGN KEY(outcome_id) REFERENCES outcome (id) ON DELETE RESTRICT
);

CREATE INDEX ix_training_version_reward_plant_id ON training_version_reward (plant_id);

CREATE UNIQUE INDEX uq_tv_reward ON training_version_reward (training_version_id, outcome_id);

CREATE INDEX ix_training_version_reward_outcome_id ON training_version_reward (outcome_id);

CREATE TABLE training_log (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    training_id UUID NOT NULL,
    action TEXT NOT NULL,
    note TEXT,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(training_id) REFERENCES training (id) ON DELETE CASCADE
);

CREATE INDEX ix_training_log_plant_id ON training_log (plant_id);

CREATE INDEX ix_training_log_training_id_created_at ON training_log (training_id, created_at);

CREATE TABLE training_suggestion_dismissal (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    suggestion_key TEXT NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT
);

CREATE INDEX ix_training_suggestion_dismissal_plant_id ON training_suggestion_dismissal (plant_id);

CREATE UNIQUE INDEX uq_training_dismissal ON training_suggestion_dismissal (shop_id, suggestion_key);

CREATE TABLE employee_override (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    employee_id UUID NOT NULL,
    training_id UUID NOT NULL,
    status TEXT NOT NULL,
    reason TEXT NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_employee_override_status CHECK (status IN ('done', 'skip')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE CASCADE,
    FOREIGN KEY(training_id) REFERENCES training (id) ON DELETE RESTRICT,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_employee_override_plant_id ON employee_override (plant_id);

CREATE UNIQUE INDEX uq_employee_override_employee_id_training_id ON employee_override (employee_id, training_id) WHERE deleted_at IS NULL;

CREATE INDEX ix_employee_override_training_id ON employee_override (training_id);

CREATE TABLE employee_retrain (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    employee_id UUID NOT NULL,
    training_id UUID NOT NULL,
    reason TEXT NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE CASCADE,
    FOREIGN KEY(training_id) REFERENCES training (id) ON DELETE RESTRICT
);

CREATE INDEX ix_employee_retrain_plant_id ON employee_retrain (plant_id);

CREATE UNIQUE INDEX uq_employee_retrain_employee_id_training_id ON employee_retrain (employee_id, training_id);

CREATE INDEX ix_employee_retrain_training_id ON employee_retrain (training_id);

CREATE TABLE refresher_flow (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    check_role_id UUID,
    check_people JSONB,
    check_before_n INTEGER DEFAULT '1' NOT NULL,
    check_before_unit TEXT DEFAULT 'months' NOT NULL,
    check_wait_n INTEGER,
    check_wait_unit TEXT,
    batch_role_id UUID,
    batch_people JSONB,
    batch_wait_n INTEGER,
    batch_wait_unit TEXT,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_refresher_flow_check_before_unit CHECK (check_before_unit IN ('days', 'weeks', 'months')),
    CONSTRAINT ck_refresher_flow_check_wait_unit CHECK (check_wait_unit IS NULL OR check_wait_unit IN ('days', 'weeks', 'months')),
    CONSTRAINT ck_refresher_flow_batch_wait_unit CHECK (batch_wait_unit IS NULL OR batch_wait_unit IN ('days', 'weeks', 'months')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(check_role_id) REFERENCES role (id) ON DELETE RESTRICT,
    FOREIGN KEY(batch_role_id) REFERENCES role (id) ON DELETE RESTRICT,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_refresher_flow_plant_id ON refresher_flow (plant_id);

CREATE UNIQUE INDEX uq_refresher_flow_shop_id ON refresher_flow (shop_id) WHERE deleted_at IS NULL;

CREATE INDEX ix_refresher_flow_check_role_id ON refresher_flow (check_role_id);

CREATE INDEX ix_refresher_flow_batch_role_id ON refresher_flow (batch_role_id);

CREATE TABLE refresher_task (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    step TEXT NOT NULL,
    training_id UUID NOT NULL,
    group_key TEXT,
    name TEXT NOT NULL,
    due_on DATE NOT NULL,
    notified_on DATE NOT NULL,
    auto_on DATE,
    people JSONB DEFAULT '[]'::jsonb NOT NULL,
    status TEXT DEFAULT 'open' NOT NULL,
    closed_on DATE,
    made_ref TEXT,
    ask_role_id UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_refresher_task_step CHECK (step IN ('review', 'batch', 'missing')),
    CONSTRAINT ck_refresher_task_status CHECK (status IN ('open', 'done', 'auto')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(training_id) REFERENCES training (id) ON DELETE RESTRICT,
    FOREIGN KEY(ask_role_id) REFERENCES role (id) ON DELETE RESTRICT
);

CREATE INDEX ix_refresher_task_plant_id ON refresher_task (plant_id);

CREATE INDEX ix_refresher_task_shop_id_status ON refresher_task (shop_id, status);

CREATE INDEX ix_refresher_task_training_id ON refresher_task (training_id);

CREATE INDEX ix_refresher_task_ask_role_id ON refresher_task (ask_role_id);

CREATE TABLE pathway_group (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    seq INTEGER DEFAULT '0' NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_pathway_group_plant_id ON pathway_group (plant_id);

CREATE INDEX ix_pathway_group_shop_id ON pathway_group (shop_id);

CREATE TABLE pathway (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    category_id UUID NOT NULL,
    pathway_key TEXT NOT NULL,
    vertical TEXT NOT NULL,
    shop_group TEXT NOT NULL,
    area TEXT DEFAULT 'Functional' NOT NULL,
    unique_group TEXT DEFAULT 'Group 1' NOT NULL,
    unique_name TEXT DEFAULT '' NOT NULL,
    pathway_group_id UUID,
    version INTEGER DEFAULT '0' NOT NULL,
    minor INTEGER DEFAULT '0' NOT NULL,
    live_version_id UUID,
    draft JSONB,
    request_id UUID,
    sent_back_by UUID,
    sent_back_at TIMESTAMP WITH TIME ZONE,
    sent_back_note TEXT,
    delete_request_id UUID,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_pathway_vertical CHECK (vertical IN ('Production', 'QA')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(category_id) REFERENCES category (id) ON DELETE RESTRICT,
    FOREIGN KEY(pathway_group_id) REFERENCES pathway_group (id) ON DELETE SET NULL,
    FOREIGN KEY(request_id) REFERENCES approval_request (id) ON DELETE SET NULL,
    FOREIGN KEY(sent_back_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(delete_request_id) REFERENCES approval_request (id) ON DELETE SET NULL,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_pathway_plant_id ON pathway (plant_id);

CREATE UNIQUE INDEX uq_pathway_plant_id_pathway_key ON pathway (plant_id, pathway_key) WHERE deleted_at IS NULL;

CREATE INDEX ix_pathway_shop_id_category_id ON pathway (shop_id, category_id);

CREATE INDEX ix_pathway_category_id ON pathway (category_id);

CREATE INDEX ix_pathway_pathway_group_id ON pathway (pathway_group_id);

CREATE INDEX ix_pathway_request_id ON pathway (request_id);

CREATE INDEX ix_pathway_delete_request_id ON pathway (delete_request_id);

CREATE TABLE pathway_version (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    pathway_id UUID NOT NULL,
    version INTEGER NOT NULL,
    minor INTEGER DEFAULT '0' NOT NULL,
    kind TEXT NOT NULL,
    note TEXT DEFAULT '' NOT NULL,
    request_id UUID,
    start_trigger_id UUID,
    station_type TEXT,
    results_workflow_id UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_pathway_version_kind CHECK (kind IN ('approved', 'sequence', 'direct')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(pathway_id) REFERENCES pathway (id) ON DELETE CASCADE,
    FOREIGN KEY(request_id) REFERENCES approval_request (id) ON DELETE SET NULL,
    FOREIGN KEY(start_trigger_id) REFERENCES trigger_event (id) ON DELETE RESTRICT,
    FOREIGN KEY(results_workflow_id) REFERENCES workflow (id) ON DELETE SET NULL
);

CREATE INDEX ix_pathway_version_plant_id ON pathway_version (plant_id);

CREATE UNIQUE INDEX uq_pathway_version_pathway_id_version_minor ON pathway_version (pathway_id, version, minor);

CREATE INDEX ix_pathway_version_request_id ON pathway_version (request_id);

CREATE INDEX ix_pathway_version_start_trigger_id ON pathway_version (start_trigger_id);

CREATE INDEX ix_pathway_version_results_workflow_id ON pathway_version (results_workflow_id);

ALTER TABLE pathway ADD CONSTRAINT fk_pathway_live_version_id FOREIGN KEY(live_version_id) REFERENCES pathway_version (id) ON DELETE SET NULL;

CREATE INDEX ix_pathway_live_version_id ON pathway (live_version_id);

CREATE TABLE pathway_item (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    pathway_version_id UUID NOT NULL,
    training_id UUID NOT NULL,
    lane TEXT NOT NULL,
    req TEXT DEFAULT 'Mandatory' NOT NULL,
    condition_text TEXT,
    weightage NUMERIC(5, 2),
    duration_unit TEXT DEFAULT 'Hours' NOT NULL,
    days INTEGER DEFAULT '1' NOT NULL,
    start_day INTEGER DEFAULT '1' NOT NULL,
    seq INTEGER DEFAULT '0' NOT NULL,
    assignees JSONB,
    PRIMARY KEY (id),
    CONSTRAINT ck_pathway_item_lane CHECK (lane IN ('A', 'B', 'C', 'D')),
    CONSTRAINT ck_pathway_item_req CHECK (req IN ('Mandatory', 'Optional', 'Conditional')),
    CONSTRAINT ck_pathway_item_duration_unit CHECK (duration_unit IN ('Hours', 'Days')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(pathway_version_id) REFERENCES pathway_version (id) ON DELETE CASCADE,
    FOREIGN KEY(training_id) REFERENCES training (id) ON DELETE RESTRICT
);

CREATE INDEX ix_pathway_item_plant_id ON pathway_item (plant_id);

CREATE UNIQUE INDEX uq_pathway_item_pathway_version_id_training_id ON pathway_item (pathway_version_id, training_id);

CREATE INDEX ix_pathway_item_training_id ON pathway_item (training_id);

CREATE TABLE pathway_stage (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    pathway_version_id UUID NOT NULL,
    stage_key TEXT NOT NULL,
    seq INTEGER NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    conducted_by_role_id UUID,
    decided_by_role_id UUID,
    paper_by_role_id UUID,
    sections JSONB DEFAULT '[]'::jsonb NOT NULL,
    evaluators JSONB DEFAULT '[]'::jsonb NOT NULL,
    min_days INTEGER DEFAULT '0' NOT NULL,
    attempts INTEGER DEFAULT '3' NOT NULL,
    on_fail TEXT DEFAULT 'Retest' NOT NULL,
    escalate_to_role_id UUID,
    decisions JSONB DEFAULT '[]'::jsonb NOT NULL,
    needs_previous BOOLEAN DEFAULT true NOT NULL,
    in_order BOOLEAN DEFAULT false NOT NULL,
    retriggers JSONB DEFAULT '[]'::jsonb NOT NULL,
    on_refresher_fail TEXT DEFAULT 'No change' NOT NULL,
    batch_workflow_id UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_pathway_stage_type CHECK (type IN ('Classroom', 'Test', 'OJT', 'Practical', 'Allocation', 'Decision')),
    CONSTRAINT ck_pathway_stage_on_fail CHECK (on_fail IN ('Retest', 'Escalate')),
    CONSTRAINT ck_pathway_stage_on_refresher_fail CHECK (on_refresher_fail IN ('Drop one level', 'Remove qualification', 'No change')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(pathway_version_id) REFERENCES pathway_version (id) ON DELETE CASCADE,
    FOREIGN KEY(conducted_by_role_id) REFERENCES role (id) ON DELETE RESTRICT,
    FOREIGN KEY(decided_by_role_id) REFERENCES role (id) ON DELETE RESTRICT,
    FOREIGN KEY(paper_by_role_id) REFERENCES role (id) ON DELETE RESTRICT,
    FOREIGN KEY(escalate_to_role_id) REFERENCES role (id) ON DELETE RESTRICT,
    FOREIGN KEY(batch_workflow_id) REFERENCES workflow (id) ON DELETE SET NULL
);

CREATE INDEX ix_pathway_stage_plant_id ON pathway_stage (plant_id);

CREATE UNIQUE INDEX uq_pathway_stage_pathway_version_id_seq ON pathway_stage (pathway_version_id, seq);

CREATE UNIQUE INDEX uq_pathway_stage_pathway_version_id_stage_key ON pathway_stage (pathway_version_id, stage_key);

CREATE INDEX ix_pathway_stage_stage_key ON pathway_stage (stage_key);

CREATE INDEX ix_pathway_stage_conducted_by_role_id ON pathway_stage (conducted_by_role_id);

CREATE INDEX ix_pathway_stage_decided_by_role_id ON pathway_stage (decided_by_role_id);

CREATE INDEX ix_pathway_stage_paper_by_role_id ON pathway_stage (paper_by_role_id);

CREATE INDEX ix_pathway_stage_escalate_to_role_id ON pathway_stage (escalate_to_role_id);

CREATE INDEX ix_pathway_stage_batch_workflow_id ON pathway_stage (batch_workflow_id);

CREATE TABLE pathway_stage_training (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    pathway_stage_id UUID NOT NULL,
    training_id UUID NOT NULL,
    seq INTEGER DEFAULT '0' NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(pathway_stage_id) REFERENCES pathway_stage (id) ON DELETE CASCADE,
    FOREIGN KEY(training_id) REFERENCES training (id) ON DELETE RESTRICT
);

CREATE INDEX ix_pathway_stage_training_plant_id ON pathway_stage_training (plant_id);

CREATE UNIQUE INDEX uq_pathway_stage_training ON pathway_stage_training (pathway_stage_id, training_id);

CREATE INDEX ix_pathway_stage_training_training_id ON pathway_stage_training (training_id);

CREATE TABLE missing_pathway (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    pathway_key TEXT NOT NULL,
    category_id UUID NOT NULL,
    name TEXT NOT NULL,
    in_training INTEGER DEFAULT '0' NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(category_id) REFERENCES category (id) ON DELETE RESTRICT
);

CREATE INDEX ix_missing_pathway_plant_id ON missing_pathway (plant_id);

CREATE INDEX ix_missing_pathway_shop_id ON missing_pathway (shop_id);

CREATE INDEX ix_missing_pathway_category_id ON missing_pathway (category_id);

CREATE TABLE missing_pathway_member (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    missing_pathway_id UUID NOT NULL,
    employee_id UUID NOT NULL,
    assigned_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(missing_pathway_id) REFERENCES missing_pathway (id) ON DELETE CASCADE,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE CASCADE
);

CREATE INDEX ix_missing_pathway_member_plant_id ON missing_pathway_member (plant_id);

CREATE UNIQUE INDEX uq_missing_pathway_member ON missing_pathway_member (missing_pathway_id, employee_id);

CREATE INDEX ix_missing_pathway_member_employee_id ON missing_pathway_member (employee_id);

CREATE TABLE gate_pass (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    employee_id UUID NOT NULL,
    pathway_id UUID NOT NULL,
    stage_key TEXT NOT NULL,
    note TEXT,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE CASCADE,
    FOREIGN KEY(pathway_id) REFERENCES pathway (id) ON DELETE RESTRICT
);

CREATE INDEX ix_gate_pass_plant_id ON gate_pass (plant_id);

CREATE UNIQUE INDEX uq_gate_pass_employee_id_pathway_id_stage_key ON gate_pass (employee_id, pathway_id, stage_key);

CREATE INDEX ix_gate_pass_pathway_id_stage_key ON gate_pass (pathway_id, stage_key);

CREATE TABLE assessment (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    code TEXT NOT NULL,
    version INTEGER DEFAULT '0' NOT NULL,
    minor INTEGER DEFAULT '0' NOT NULL,
    live_version_id UUID,
    draft JSONB,
    request_id UUID,
    sent_back_by UUID,
    sent_back_at TIMESTAMP WITH TIME ZONE,
    sent_back_note TEXT,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(request_id) REFERENCES approval_request (id) ON DELETE SET NULL,
    FOREIGN KEY(sent_back_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_assessment_plant_id ON assessment (plant_id);

CREATE UNIQUE INDEX uq_assessment_shop_id_code ON assessment (shop_id, code) WHERE deleted_at IS NULL;

CREATE INDEX ix_assessment_request_id ON assessment (request_id);

CREATE TABLE assessment_version (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    assessment_id UUID NOT NULL,
    version INTEGER NOT NULL,
    minor INTEGER DEFAULT '0' NOT NULL,
    kind TEXT NOT NULL,
    note TEXT DEFAULT '' NOT NULL,
    request_id UUID,
    name TEXT NOT NULL,
    mode TEXT DEFAULT 'marks' NOT NULL,
    freq TEXT DEFAULT 'Monthly' NOT NULL,
    test_count INTEGER DEFAULT '1' NOT NULL,
    basis TEXT DEFAULT 'overall' NOT NULL,
    overall_pass NUMERIC(5, 2) DEFAULT '65' NOT NULL,
    subtopics JSONB DEFAULT '[]'::jsonb NOT NULL,
    groups JSONB DEFAULT '[]'::jsonb NOT NULL,
    points JSONB DEFAULT '[]'::jsonb NOT NULL,
    evaluator_role_id UUID,
    approver_role_codes JSONB DEFAULT '[]'::jsonb NOT NULL,
    reward_codes JSONB DEFAULT '[]'::jsonb NOT NULL,
    station_specific BOOLEAN DEFAULT false NOT NULL,
    station_codes JSONB DEFAULT '[]'::jsonb NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_assessment_version_kind CHECK (kind IN ('approved', 'sequence', 'direct')),
    CONSTRAINT ck_assessment_version_mode CHECK (mode IN ('marks', 'okng')),
    CONSTRAINT ck_assessment_version_freq CHECK (freq IN ('One time', 'Monthly', 'Quarterly', 'Half-yearly', 'Yearly')),
    CONSTRAINT ck_assessment_version_basis CHECK (basis IN ('each', 'overall', 'both')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(assessment_id) REFERENCES assessment (id) ON DELETE CASCADE,
    FOREIGN KEY(request_id) REFERENCES approval_request (id) ON DELETE SET NULL,
    FOREIGN KEY(evaluator_role_id) REFERENCES role (id) ON DELETE RESTRICT
);

CREATE INDEX ix_assessment_version_plant_id ON assessment_version (plant_id);

CREATE UNIQUE INDEX uq_assessment_version_assessment_id_version_minor ON assessment_version (assessment_id, version, minor);

CREATE INDEX ix_assessment_version_request_id ON assessment_version (request_id);

CREATE INDEX ix_assessment_version_evaluator_role_id ON assessment_version (evaluator_role_id);

ALTER TABLE assessment ADD CONSTRAINT fk_assessment_live_version_id FOREIGN KEY(live_version_id) REFERENCES assessment_version (id) ON DELETE SET NULL;

CREATE INDEX ix_assessment_live_version_id ON assessment (live_version_id);

CREATE TABLE assessment_version_category (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    assessment_version_id UUID NOT NULL,
    category_id UUID NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(assessment_version_id) REFERENCES assessment_version (id) ON DELETE CASCADE,
    FOREIGN KEY(category_id) REFERENCES category (id) ON DELETE RESTRICT
);

CREATE INDEX ix_assessment_version_category_plant_id ON assessment_version_category (plant_id);

CREATE UNIQUE INDEX uq_av_category ON assessment_version_category (assessment_version_id, category_id);

CREATE INDEX ix_assessment_version_category_category_id ON assessment_version_category (category_id);

CREATE TABLE paper (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    paper_key TEXT NOT NULL,
    training_id UUID,
    assessment_id UUID,
    station_id UUID,
    variant TEXT DEFAULT 'first' NOT NULL,
    version INTEGER DEFAULT '0' NOT NULL,
    minor INTEGER DEFAULT '0' NOT NULL,
    live_version_id UUID,
    draft JSONB,
    request_id UUID,
    sent_back_by UUID,
    sent_back_at TIMESTAMP WITH TIME ZONE,
    sent_back_note TEXT,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_paper_variant CHECK (variant IN ('first', 'refresher')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(training_id) REFERENCES training (id) ON DELETE RESTRICT,
    FOREIGN KEY(assessment_id) REFERENCES assessment (id) ON DELETE RESTRICT,
    FOREIGN KEY(station_id) REFERENCES station (id) ON DELETE RESTRICT,
    FOREIGN KEY(request_id) REFERENCES approval_request (id) ON DELETE SET NULL,
    FOREIGN KEY(sent_back_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_paper_plant_id ON paper (plant_id);

CREATE UNIQUE INDEX uq_paper_plant_id_paper_key ON paper (plant_id, paper_key) WHERE deleted_at IS NULL;

CREATE INDEX ix_paper_shop_id ON paper (shop_id);

CREATE INDEX ix_paper_training_id ON paper (training_id);

CREATE INDEX ix_paper_assessment_id ON paper (assessment_id);

CREATE INDEX ix_paper_station_id ON paper (station_id);

CREATE INDEX ix_paper_request_id ON paper (request_id);

CREATE TABLE paper_version (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    paper_id UUID NOT NULL,
    version INTEGER NOT NULL,
    minor INTEGER DEFAULT '0' NOT NULL,
    kind TEXT NOT NULL,
    note TEXT DEFAULT '' NOT NULL,
    request_id UUID,
    overall_pass NUMERIC(5, 2) DEFAULT '70' NOT NULL,
    attempt_mode TEXT DEFAULT 'Written' NOT NULL,
    shuffle BOOLEAN DEFAULT false NOT NULL,
    out_lang TEXT DEFAULT 'Hinglish' NOT NULL,
    groups JSONB DEFAULT '[]'::jsonb NOT NULL,
    checklist JSONB,
    copied_from TEXT,
    draw JSONB,
    PRIMARY KEY (id),
    CONSTRAINT ck_paper_version_kind CHECK (kind IN ('approved', 'sequence', 'direct')),
    CONSTRAINT ck_paper_version_attempt_mode CHECK (attempt_mode IN ('Written', 'Trainer')),
    CONSTRAINT ck_paper_version_out_lang CHECK (out_lang IN ('Hinglish', 'English', 'Hindi', 'Gujarati')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(paper_id) REFERENCES paper (id) ON DELETE CASCADE,
    FOREIGN KEY(request_id) REFERENCES approval_request (id) ON DELETE SET NULL
);

CREATE INDEX ix_paper_version_plant_id ON paper_version (plant_id);

CREATE UNIQUE INDEX uq_paper_version_paper_id_version_minor ON paper_version (paper_id, version, minor);

CREATE INDEX ix_paper_version_request_id ON paper_version (request_id);

ALTER TABLE paper ADD CONSTRAINT fk_paper_live_version_id FOREIGN KEY(live_version_id) REFERENCES paper_version (id) ON DELETE SET NULL;

CREATE INDEX ix_paper_live_version_id ON paper (live_version_id);

CREATE TABLE paper_question (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    paper_version_id UUID NOT NULL,
    question_key TEXT NOT NULL,
    seq INTEGER NOT NULL,
    q_type TEXT NOT NULL,
    input_kind TEXT DEFAULT 'Text' NOT NULL,
    question_text TEXT NOT NULL,
    lang TEXT DEFAULT 'Hinglish' NOT NULL,
    op_text TEXT DEFAULT '' NOT NULL,
    image_path TEXT,
    audio_path TEXT,
    options JSONB DEFAULT '[]'::jsonb NOT NULL,
    correct SMALLINT[] DEFAULT '{}'::smallint[] NOT NULL,
    okng TEXT DEFAULT 'OK' NOT NULL,
    answer_key TEXT DEFAULT '' NOT NULL,
    written BOOLEAN DEFAULT false NOT NULL,
    voice BOOLEAN DEFAULT false NOT NULL,
    voice_eval TEXT DEFAULT 'Marks' NOT NULL,
    evidence TEXT DEFAULT 'None' NOT NULL,
    marks NUMERIC(6, 2) DEFAULT '1' NOT NULL,
    mandatory BOOLEAN DEFAULT false NOT NULL,
    skill TEXT,
    subtopic TEXT,
    group_key TEXT,
    ai_source JSONB,
    translations JSONB,
    PRIMARY KEY (id),
    CONSTRAINT ck_paper_question_q_type CHECK (q_type IN ('single', 'multi', 'okng', 'subjective')),
    CONSTRAINT ck_paper_question_input_kind CHECK (input_kind IN ('Text', 'Image', 'Audio')),
    CONSTRAINT ck_paper_question_lang CHECK (lang IN ('Hinglish', 'English', 'Hindi', 'Gujarati')),
    CONSTRAINT ck_paper_question_okng CHECK (okng IN ('OK', 'NG')),
    CONSTRAINT ck_paper_question_voice_eval CHECK (voice_eval IN ('OK/NG', 'Marks')),
    CONSTRAINT ck_paper_question_evidence CHECK (evidence IN ('None', 'Optional', 'Required')),
    CONSTRAINT ck_paper_question_skill CHECK (skill IS NULL OR skill IN ('Tightening', 'Torquing', '5S', 'Safety', 'Attitude', 'Quality', 'Others')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(paper_version_id) REFERENCES paper_version (id) ON DELETE CASCADE
);

CREATE INDEX ix_paper_question_plant_id ON paper_question (plant_id);

CREATE UNIQUE INDEX uq_paper_question_paper_version_id_question_key ON paper_question (paper_version_id, question_key);

CREATE INDEX ix_paper_question_paper_version_id_seq ON paper_question (paper_version_id, seq);

CREATE TABLE assessment_run (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    name TEXT NOT NULL,
    assessment_version_id UUID NOT NULL,
    evaluator_id UUID,
    test_dates DATE[] NOT NULL,
    closed_count INTEGER DEFAULT '0' NOT NULL,
    is_done BOOLEAN DEFAULT false NOT NULL,
    is_final BOOLEAN DEFAULT false NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(assessment_version_id) REFERENCES assessment_version (id) ON DELETE RESTRICT,
    FOREIGN KEY(evaluator_id) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_assessment_run_plant_id ON assessment_run (plant_id);

CREATE INDEX ix_assessment_run_shop_id ON assessment_run (shop_id);

CREATE INDEX ix_assessment_run_assessment_version_id ON assessment_run (assessment_version_id);

CREATE INDEX ix_assessment_run_evaluator_id ON assessment_run (evaluator_id);

CREATE TABLE assessment_run_member (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    run_id UUID NOT NULL,
    employee_id UUID NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(run_id) REFERENCES assessment_run (id) ON DELETE CASCADE,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE RESTRICT
);

CREATE INDEX ix_assessment_run_member_plant_id ON assessment_run_member (plant_id);

CREATE UNIQUE INDEX uq_assessment_run_member_run_id_employee_id ON assessment_run_member (run_id, employee_id);

CREATE INDEX ix_assessment_run_member_employee_id ON assessment_run_member (employee_id);

CREATE TABLE assessment_score (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    run_id UUID NOT NULL,
    employee_id UUID NOT NULL,
    test_index INTEGER NOT NULL,
    subs JSONB,
    answers JSONB,
    absent BOOLEAN DEFAULT false NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(run_id) REFERENCES assessment_run (id) ON DELETE CASCADE,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE RESTRICT
);

CREATE INDEX ix_assessment_score_plant_id ON assessment_score (plant_id);

CREATE UNIQUE INDEX uq_assessment_score_run_id_employee_id_test_index ON assessment_score (run_id, employee_id, test_index);

CREATE INDEX ix_assessment_score_employee_id ON assessment_score (employee_id);

CREATE TABLE assessment_sitting (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    run_id UUID NOT NULL,
    test_index INTEGER NOT NULL,
    share_mode TEXT NOT NULL,
    status TEXT DEFAULT 'open' NOT NULL,
    limit_min INTEGER,
    opened_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    paper_version_id UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_assessment_sitting_share_mode CHECK (share_mode IN ('devices', 'desk', 'paper', 'screen')),
    CONSTRAINT ck_assessment_sitting_status CHECK (status IN ('open', 'closed')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(run_id) REFERENCES assessment_run (id) ON DELETE CASCADE,
    FOREIGN KEY(paper_version_id) REFERENCES paper_version (id) ON DELETE RESTRICT
);

CREATE INDEX ix_assessment_sitting_plant_id ON assessment_sitting (plant_id);

CREATE UNIQUE INDEX uq_assessment_sitting_run_id_test_index ON assessment_sitting (run_id, test_index);

CREATE INDEX ix_assessment_sitting_paper_version_id ON assessment_sitting (paper_version_id);

CREATE TABLE batch (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    name TEXT NOT NULL,
    training_id UUID NOT NULL,
    kind TEXT DEFAULT 'new' NOT NULL,
    start_on DATE NOT NULL,
    days INTEGER DEFAULT '1' NOT NULL,
    shift TEXT DEFAULT '' NOT NULL,
    venue TEXT DEFAULT '' NOT NULL,
    evaluator_id UUID,
    status TEXT DEFAULT 'Planned' NOT NULL,
    delivered JSONB DEFAULT '[]'::jsonb NOT NULL,
    plan JSONB,
    day_offsets INTEGER[],
    share_mode TEXT,
    limit_min INTEGER,
    focus JSONB,
    retest_scope TEXT,
    retrain_round INTEGER,
    hold_request_id UUID,
    hold_status TEXT,
    hold_note TEXT,
    second_test BOOLEAN DEFAULT false NOT NULL,
    paper_version_id UUID,
    final_by TEXT DEFAULT 'final' NOT NULL,
    from_batch_id UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_batch_kind CHECK (kind IN ('new', 'refresher')),
    CONSTRAINT ck_batch_status CHECK (status IN ('Planned', 'Pre-test open', 'Training', 'Test open', 'Scoring', 'Approval', 'Done')),
    CONSTRAINT ck_batch_share_mode CHECK (share_mode IS NULL OR share_mode IN ('devices', 'desk', 'paper', 'screen')),
    CONSTRAINT ck_batch_retest_scope CHECK (retest_scope IS NULL OR retest_scope IN ('failed', 'all')),
    CONSTRAINT ck_batch_hold_status CHECK (hold_status IS NULL OR hold_status IN ('pending', 'returned')),
    CONSTRAINT ck_batch_final_by CHECK (final_by IN ('average', 'final')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(training_id) REFERENCES training (id) ON DELETE RESTRICT,
    FOREIGN KEY(evaluator_id) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(hold_request_id) REFERENCES approval_request (id) ON DELETE SET NULL,
    FOREIGN KEY(paper_version_id) REFERENCES paper_version (id) ON DELETE RESTRICT,
    FOREIGN KEY(from_batch_id) REFERENCES batch (id) ON DELETE SET NULL
);

CREATE INDEX ix_batch_plant_id ON batch (plant_id);

CREATE INDEX ix_batch_shop_id_status ON batch (shop_id, status);

CREATE INDEX ix_batch_training_id_start_on ON batch (training_id, start_on);

CREATE INDEX ix_batch_evaluator_id ON batch (evaluator_id);

CREATE INDEX ix_batch_hold_request_id ON batch (hold_request_id);

CREATE INDEX ix_batch_paper_version_id ON batch (paper_version_id);

CREATE INDEX ix_batch_from_batch_id ON batch (from_batch_id);

CREATE TABLE batch_category (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    batch_id UUID NOT NULL,
    category_id UUID NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(batch_id) REFERENCES batch (id) ON DELETE CASCADE,
    FOREIGN KEY(category_id) REFERENCES category (id) ON DELETE RESTRICT
);

CREATE INDEX ix_batch_category_plant_id ON batch_category (plant_id);

CREATE UNIQUE INDEX uq_batch_category_batch_id_category_id ON batch_category (batch_id, category_id);

CREATE INDEX ix_batch_category_category_id ON batch_category (category_id);

CREATE TABLE batch_member (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    batch_id UUID NOT NULL,
    employee_id UUID NOT NULL,
    station_id UUID,
    retest_topics JSONB,
    manual_pct NUMERIC(5, 2),
    manual_absent BOOLEAN DEFAULT false NOT NULL,
    manual_subs JSONB,
    manual_pre_pct NUMERIC(5, 2),
    manual_pre_absent BOOLEAN DEFAULT false NOT NULL,
    checks JSONB,
    pre_checks JSONB,
    check_note TEXT,
    score_edited BOOLEAN DEFAULT false NOT NULL,
    decision_choice TEXT,
    decision_role_id UUID,
    decision_by UUID,
    decision_at TIMESTAMP WITH TIME ZONE,
    moved_to_batch_id UUID,
    moved_at TIMESTAMP WITH TIME ZONE,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(batch_id) REFERENCES batch (id) ON DELETE CASCADE,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE RESTRICT,
    FOREIGN KEY(station_id) REFERENCES station (id) ON DELETE RESTRICT,
    FOREIGN KEY(decision_role_id) REFERENCES role (id) ON DELETE RESTRICT,
    FOREIGN KEY(decision_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(moved_to_batch_id) REFERENCES batch (id) ON DELETE SET NULL,
    FOREIGN KEY(deleted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_batch_member_plant_id ON batch_member (plant_id);

CREATE UNIQUE INDEX uq_batch_member_batch_id_employee_id ON batch_member (batch_id, employee_id) WHERE deleted_at IS NULL;

CREATE INDEX ix_batch_member_employee_id ON batch_member (employee_id);

CREATE INDEX ix_batch_member_station_id ON batch_member (station_id);

CREATE INDEX ix_batch_member_decision_role_id ON batch_member (decision_role_id);

CREATE INDEX ix_batch_member_decision_by ON batch_member (decision_by);

CREATE INDEX ix_batch_member_moved_to_batch_id ON batch_member (moved_to_batch_id);

CREATE TABLE batch_test (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    batch_id UUID NOT NULL,
    test_key TEXT NOT NULL,
    seq INTEGER NOT NULL,
    name TEXT NOT NULL,
    topics JSONB DEFAULT '[]'::jsonb NOT NULL,
    day_no INTEGER DEFAULT '1' NOT NULL,
    held_at TIMESTAMP WITH TIME ZONE,
    share_mode TEXT,
    limit_min INTEGER,
    PRIMARY KEY (id),
    CONSTRAINT ck_batch_test_share_mode CHECK (share_mode IS NULL OR share_mode IN ('devices', 'desk', 'paper', 'screen')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(batch_id) REFERENCES batch (id) ON DELETE CASCADE
);

CREATE INDEX ix_batch_test_plant_id ON batch_test (plant_id);

CREATE UNIQUE INDEX uq_batch_test_batch_id_test_key ON batch_test (batch_id, test_key);

CREATE UNIQUE INDEX uq_batch_test_batch_id_seq ON batch_test (batch_id, seq);

CREATE TABLE batch_test_score (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    batch_test_id UUID NOT NULL,
    employee_id UUID NOT NULL,
    pct NUMERIC(5, 2) DEFAULT '0' NOT NULL,
    subs JSONB DEFAULT '{}'::jsonb NOT NULL,
    absent BOOLEAN DEFAULT false NOT NULL,
    edited BOOLEAN DEFAULT false NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(batch_test_id) REFERENCES batch_test (id) ON DELETE CASCADE,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE RESTRICT
);

CREATE INDEX ix_batch_test_score_plant_id ON batch_test_score (plant_id);

CREATE UNIQUE INDEX uq_batch_test_score_batch_test_id_employee_id ON batch_test_score (batch_test_id, employee_id);

CREATE INDEX ix_batch_test_score_employee_id ON batch_test_score (employee_id);

CREATE TABLE batch_event (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    batch_id UUID NOT NULL,
    what TEXT NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(batch_id) REFERENCES batch (id) ON DELETE CASCADE
);

CREATE INDEX ix_batch_event_plant_id ON batch_event (plant_id);

CREATE INDEX ix_batch_event_batch_id_created_at ON batch_event (batch_id, created_at);

CREATE TABLE attempt (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    batch_id UUID,
    batch_test_id UUID,
    sitting_id UUID,
    phase TEXT DEFAULT 'post' NOT NULL,
    employee_id UUID NOT NULL,
    status TEXT DEFAULT 'Answering' NOT NULL,
    started_at TIMESTAMP WITH TIME ZONE,
    submitted_at TIMESTAMP WITH TIME ZONE,
    superseded_at TIMESTAMP WITH TIME ZONE,
    seeded JSONB,
    PRIMARY KEY (id),
    CONSTRAINT ck_attempt_phase CHECK (phase IN ('pre', 'post')),
    CONSTRAINT ck_attempt_status CHECK (status IN ('Answering', 'Submitted')),
    CONSTRAINT ck_attempt_one_parent CHECK (num_nonnulls(batch_id, sitting_id) = 1),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(batch_id) REFERENCES batch (id) ON DELETE CASCADE,
    FOREIGN KEY(batch_test_id) REFERENCES batch_test (id) ON DELETE CASCADE,
    FOREIGN KEY(sitting_id) REFERENCES assessment_sitting (id) ON DELETE CASCADE,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE RESTRICT
);

CREATE INDEX ix_attempt_plant_id ON attempt (plant_id);

CREATE UNIQUE INDEX uq_attempt_batch_open ON attempt (batch_id, batch_test_id, phase, employee_id) WHERE superseded_at IS NULL AND batch_id IS NOT NULL;

CREATE UNIQUE INDEX uq_attempt_sitting_open ON attempt (sitting_id, employee_id) WHERE superseded_at IS NULL AND sitting_id IS NOT NULL;

CREATE INDEX ix_attempt_batch_test_id ON attempt (batch_test_id);

CREATE INDEX ix_attempt_employee_id ON attempt (employee_id);

CREATE TABLE attempt_answer (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    attempt_id UUID NOT NULL,
    question_key TEXT NOT NULL,
    choice SMALLINT[],
    okng TEXT,
    answer_text TEXT,
    marks NUMERIC(6, 2),
    override BOOLEAN DEFAULT false NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_attempt_answer_okng CHECK (okng IS NULL OR okng IN ('OK', 'NG')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(attempt_id) REFERENCES attempt (id) ON DELETE CASCADE
);

CREATE INDEX ix_attempt_answer_plant_id ON attempt_answer (plant_id);

CREATE UNIQUE INDEX uq_attempt_answer_attempt_id_question_key ON attempt_answer (attempt_id, question_key);

CREATE TABLE result_approval_step (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    batch_id UUID,
    run_id UUID,
    seq INTEGER NOT NULL,
    role_id UUID NOT NULL,
    status TEXT DEFAULT 'waiting' NOT NULL,
    acted_by UUID,
    for_people JSONB,
    acted_at TIMESTAMP WITH TIME ZONE,
    note TEXT,
    need INTEGER,
    signed JSONB,
    with_roles JSONB,
    signed_roles JSONB,
    due JSONB,
    due_at TIMESTAMP WITH TIME ZONE,
    late BOOLEAN DEFAULT false NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_result_approval_step_status CHECK (status IN ('waiting', 'pending', 'approved')),
    CONSTRAINT ck_result_approval_step_one_parent CHECK (num_nonnulls(batch_id, run_id) = 1),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(batch_id) REFERENCES batch (id) ON DELETE CASCADE,
    FOREIGN KEY(run_id) REFERENCES assessment_run (id) ON DELETE CASCADE,
    FOREIGN KEY(role_id) REFERENCES role (id) ON DELETE RESTRICT,
    FOREIGN KEY(acted_by) REFERENCES app_user (id) ON DELETE SET NULL
);

CREATE INDEX ix_result_approval_step_plant_id ON result_approval_step (plant_id);

CREATE INDEX ix_result_approval_step_batch_id_seq ON result_approval_step (batch_id, seq);

CREATE INDEX ix_result_approval_step_run_id_seq ON result_approval_step (run_id, seq);

CREATE INDEX ix_result_approval_step_role_id_status ON result_approval_step (role_id, status);

CREATE INDEX ix_result_approval_step_acted_by ON result_approval_step (acted_by);

CREATE TABLE result (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    employee_id UUID NOT NULL,
    shop_id UUID NOT NULL,
    training_id UUID NOT NULL,
    batch_id UUID,
    result_on DATE NOT NULL,
    kind TEXT DEFAULT 'new' NOT NULL,
    pct NUMERIC(5, 2) NOT NULL,
    passed BOOLEAN NOT NULL,
    pre_pct NUMERIC(5, 2),
    subs JSONB DEFAULT '{}'::jsonb NOT NULL,
    attempts INTEGER DEFAULT '1' NOT NULL,
    decision TEXT,
    retrain JSONB,
    PRIMARY KEY (id),
    CONSTRAINT ck_result_kind CHECK (kind IN ('new', 'refresher')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE RESTRICT,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(training_id) REFERENCES training (id) ON DELETE RESTRICT,
    FOREIGN KEY(batch_id) REFERENCES batch (id) ON DELETE SET NULL
);

CREATE INDEX ix_result_plant_id ON result (plant_id);

CREATE INDEX ix_result_employee_id_training_id_result_on ON result (employee_id, training_id, result_on);

CREATE INDEX ix_result_training_id ON result (training_id);

CREATE INDEX ix_result_shop_id_result_on ON result (shop_id, result_on);

CREATE INDEX ix_result_batch_id ON result (batch_id);

CREATE TABLE result_reward (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    result_id UUID NOT NULL,
    outcome_id UUID NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(result_id) REFERENCES result (id) ON DELETE CASCADE,
    FOREIGN KEY(outcome_id) REFERENCES outcome (id) ON DELETE RESTRICT
);

CREATE INDEX ix_result_reward_plant_id ON result_reward (plant_id);

CREATE UNIQUE INDEX uq_result_reward_result_id_outcome_id ON result_reward (result_id, outcome_id);

CREATE INDEX ix_result_reward_outcome_id ON result_reward (outcome_id);

CREATE TABLE seat (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    seat_key TEXT NOT NULL,
    group_code TEXT NOT NULL,
    kind TEXT NOT NULL,
    code TEXT NOT NULL,
    station_id UUID,
    employee_id UUID,
    import_staff_no TEXT,
    PRIMARY KEY (id),
    CONSTRAINT ck_seat_group_code CHECK (group_code IN ('A', 'B')),
    CONSTRAINT ck_seat_kind CHECK (kind IN ('station', 'cover')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(station_id) REFERENCES station (id) ON DELETE RESTRICT,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE SET NULL
);

CREATE INDEX ix_seat_plant_id ON seat (plant_id);

CREATE UNIQUE INDEX uq_seat_shop_id_seat_key ON seat (shop_id, seat_key);

CREATE INDEX ix_seat_station_id ON seat (station_id);

CREATE INDEX ix_seat_employee_id ON seat (employee_id);

CREATE TABLE alloc_event (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    seat_id UUID NOT NULL,
    employee_id UUID NOT NULL,
    code TEXT NOT NULL,
    group_code TEXT NOT NULL,
    how TEXT NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_alloc_event_group_code CHECK (group_code IN ('A', 'B')),
    CONSTRAINT ck_alloc_event_how CHECK (how IN ('allocated', 'auto', 'ojt', 'freed')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(seat_id) REFERENCES seat (id) ON DELETE CASCADE,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE RESTRICT
);

CREATE INDEX ix_alloc_event_plant_id ON alloc_event (plant_id);

CREATE INDEX ix_alloc_event_shop_id_created_at ON alloc_event (shop_id, created_at);

CREATE INDEX ix_alloc_event_seat_id ON alloc_event (seat_id);

CREATE INDEX ix_alloc_event_employee_id ON alloc_event (employee_id);

CREATE TABLE employee_skill (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    employee_id UUID NOT NULL,
    station_id UUID NOT NULL,
    level SMALLINT NOT NULL,
    source TEXT DEFAULT 'import' NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT ck_employee_skill_level CHECK (level BETWEEN 0 AND 4),
    CONSTRAINT ck_employee_skill_source CHECK (source IN ('import', 'ojt', 'l4-test', 'manual', 'expiry', 'deskill', 'demo')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE CASCADE,
    FOREIGN KEY(station_id) REFERENCES station (id) ON DELETE RESTRICT
);

CREATE INDEX ix_employee_skill_plant_id ON employee_skill (plant_id);

CREATE UNIQUE INDEX uq_employee_skill_employee_id_station_id ON employee_skill (employee_id, station_id);

CREATE INDEX ix_employee_skill_station_id_level ON employee_skill (station_id, level);

CREATE TABLE level_event (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    employee_id UUID NOT NULL,
    station_id UUID NOT NULL,
    from_level SMALLINT NOT NULL,
    to_level SMALLINT NOT NULL,
    source TEXT NOT NULL,
    ref TEXT,
    note TEXT,
    PRIMARY KEY (id),
    CONSTRAINT ck_level_event_source CHECK (source IN ('import', 'ojt', 'l4-test', 'manual', 'expiry', 'deskill')),
    CONSTRAINT ck_level_event_levels CHECK (from_level BETWEEN 0 AND 4 AND to_level BETWEEN 0 AND 4),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE CASCADE,
    FOREIGN KEY(station_id) REFERENCES station (id) ON DELETE RESTRICT
);

CREATE INDEX ix_level_event_plant_id ON level_event (plant_id);

CREATE INDEX ix_level_event_employee_id_created_at ON level_event (employee_id, created_at);

CREATE INDEX ix_level_event_station_id ON level_event (station_id);

CREATE TABLE placement (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    employee_id UUID NOT NULL,
    station_id UUID NOT NULL,
    group_code TEXT NOT NULL,
    mentor_id UUID NOT NULL,
    started_at TIMESTAMP WITH TIME ZONE NOT NULL,
    batch_id UUID,
    status TEXT DEFAULT 'ojt' NOT NULL,
    ended_at TIMESTAMP WITH TIME ZONE,
    note TEXT,
    PRIMARY KEY (id),
    CONSTRAINT ck_placement_group_code CHECK (group_code IN ('A', 'B')),
    CONSTRAINT ck_placement_status CHECK (status IN ('ojt', 'passed', 'stopped')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE CASCADE,
    FOREIGN KEY(station_id) REFERENCES station (id) ON DELETE RESTRICT,
    FOREIGN KEY(mentor_id) REFERENCES employee (id) ON DELETE RESTRICT,
    FOREIGN KEY(batch_id) REFERENCES batch (id) ON DELETE SET NULL
);

CREATE INDEX ix_placement_plant_id ON placement (plant_id);

CREATE INDEX ix_placement_employee_id_status ON placement (employee_id, status);

CREATE INDEX ix_placement_station_id_status ON placement (station_id, status);

CREATE INDEX ix_placement_mentor_id ON placement (mentor_id);

CREATE INDEX ix_placement_batch_id ON placement (batch_id);

CREATE TABLE station_lead (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    group_code TEXT DEFAULT '' NOT NULL,
    role TEXT NOT NULL,
    staff_no TEXT NOT NULL,
    origin TEXT NOT NULL,
    employee_id UUID,
    PRIMARY KEY (id),
    CONSTRAINT ck_station_lead_group_code CHECK (group_code IN ('', 'A', 'B')),
    CONSTRAINT ck_station_lead_role CHECK (role IN ('Shift incharge', 'Line incharge', 'Supervisor')),
    CONSTRAINT ck_station_lead_origin CHECK (origin IN ('deployment', 'role_master')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT,
    FOREIGN KEY(employee_id) REFERENCES employee (id) ON DELETE SET NULL
);

CREATE INDEX ix_station_lead_plant_id ON station_lead (plant_id);

CREATE UNIQUE INDEX uq_station_lead ON station_lead (shop_id, origin, role, group_code, staff_no);

CREATE INDEX ix_station_lead_employee_id ON station_lead (employee_id);

CREATE TABLE station_offline_staff (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    label TEXT NOT NULL,
    staff_no TEXT,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT
);

CREATE INDEX ix_station_offline_staff_plant_id ON station_offline_staff (plant_id);

CREATE UNIQUE INDEX uq_station_offline_staff_shop_id_label ON station_offline_staff (shop_id, label);

CREATE TABLE station_import (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    files JSONB DEFAULT '{}'::jsonb NOT NULL,
    checks JSONB DEFAULT '[]'::jsonb NOT NULL,
    confirmed BOOLEAN DEFAULT false NOT NULL,
    confirmed_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT
);

CREATE INDEX ix_station_import_plant_id ON station_import (plant_id);

CREATE INDEX ix_station_import_shop_id_created_at ON station_import (shop_id, created_at);

CREATE TABLE notice (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    shop_id UUID NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    sub TEXT,
    link_to TEXT DEFAULT '' NOT NULL,
    sent_by TEXT,
    paper_key TEXT,
    closed_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (id),
    CONSTRAINT ck_notice_kind CHECK (kind IN ('info', 'paper')),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(shop_id) REFERENCES shop (id) ON DELETE RESTRICT
);

CREATE INDEX ix_notice_plant_id ON notice (plant_id);

CREATE INDEX ix_notice_shop_id_created_at ON notice (shop_id, created_at);

CREATE INDEX ix_notice_paper_key ON notice (paper_key);

CREATE TABLE notice_recipient (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    plant_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    created_by UUID,
    notice_id UUID NOT NULL,
    user_id UUID NOT NULL,
    read_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (id),
    FOREIGN KEY(plant_id) REFERENCES plant (id) ON DELETE RESTRICT,
    FOREIGN KEY(created_by) REFERENCES app_user (id) ON DELETE SET NULL,
    FOREIGN KEY(notice_id) REFERENCES notice (id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES app_user (id) ON DELETE CASCADE
);

CREATE INDEX ix_notice_recipient_plant_id ON notice_recipient (plant_id);

CREATE UNIQUE INDEX uq_notice_recipient_notice_id_user_id ON notice_recipient (notice_id, user_id);

CREATE INDEX ix_notice_recipient_user_id_read_at ON notice_recipient (user_id, read_at);

CREATE TRIGGER trg_plant_updated_at BEFORE UPDATE ON plant FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_app_user_updated_at BEFORE UPDATE ON app_user FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_shop_updated_at BEFORE UPDATE ON shop FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_role_updated_at BEFORE UPDATE ON role FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_role_permission_updated_at BEFORE UPDATE ON role_permission FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_user_role_updated_at BEFORE UPDATE ON user_role FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_category_updated_at BEFORE UPDATE ON category FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_outcome_updated_at BEFORE UPDATE ON outcome FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_trigger_event_updated_at BEFORE UPDATE ON trigger_event FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_station_updated_at BEFORE UPDATE ON station FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_station_wis_step_updated_at BEFORE UPDATE ON station_wis_step FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_catalogue_training_updated_at BEFORE UPDATE ON catalogue_training FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_activity_updated_at BEFORE UPDATE ON activity FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_approval_request_updated_at BEFORE UPDATE ON approval_request FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_approval_part_updated_at BEFORE UPDATE ON approval_part FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_approval_step_updated_at BEFORE UPDATE ON approval_step FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_approval_comment_updated_at BEFORE UPDATE ON approval_comment FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_intake_batch_updated_at BEFORE UPDATE ON intake_batch FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_employee_updated_at BEFORE UPDATE ON employee FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_employee_profile_updated_at BEFORE UPDATE ON employee_profile FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_employee_history_updated_at BEFORE UPDATE ON employee_history FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_workflow_updated_at BEFORE UPDATE ON workflow FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_workflow_version_updated_at BEFORE UPDATE ON workflow_version FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_workflow_setup_updated_at BEFORE UPDATE ON workflow_setup FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_main_head_updated_at BEFORE UPDATE ON main_head FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_training_updated_at BEFORE UPDATE ON training FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_training_material_updated_at BEFORE UPDATE ON training_material FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_training_version_updated_at BEFORE UPDATE ON training_version FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_training_subtopic_updated_at BEFORE UPDATE ON training_subtopic FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_training_version_category_updated_at BEFORE UPDATE ON training_version_category FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_training_version_station_updated_at BEFORE UPDATE ON training_version_station FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_training_version_reward_updated_at BEFORE UPDATE ON training_version_reward FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_training_log_updated_at BEFORE UPDATE ON training_log FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_training_suggestion_dismissal_updated_at BEFORE UPDATE ON training_suggestion_dismissal FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_employee_override_updated_at BEFORE UPDATE ON employee_override FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_employee_retrain_updated_at BEFORE UPDATE ON employee_retrain FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_refresher_flow_updated_at BEFORE UPDATE ON refresher_flow FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_refresher_task_updated_at BEFORE UPDATE ON refresher_task FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_pathway_group_updated_at BEFORE UPDATE ON pathway_group FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_pathway_updated_at BEFORE UPDATE ON pathway FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_pathway_version_updated_at BEFORE UPDATE ON pathway_version FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_pathway_item_updated_at BEFORE UPDATE ON pathway_item FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_pathway_stage_updated_at BEFORE UPDATE ON pathway_stage FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_pathway_stage_training_updated_at BEFORE UPDATE ON pathway_stage_training FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_missing_pathway_updated_at BEFORE UPDATE ON missing_pathway FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_missing_pathway_member_updated_at BEFORE UPDATE ON missing_pathway_member FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_gate_pass_updated_at BEFORE UPDATE ON gate_pass FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_assessment_updated_at BEFORE UPDATE ON assessment FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_assessment_version_updated_at BEFORE UPDATE ON assessment_version FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_assessment_version_category_updated_at BEFORE UPDATE ON assessment_version_category FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_paper_updated_at BEFORE UPDATE ON paper FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_paper_version_updated_at BEFORE UPDATE ON paper_version FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_paper_question_updated_at BEFORE UPDATE ON paper_question FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_assessment_run_updated_at BEFORE UPDATE ON assessment_run FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_assessment_run_member_updated_at BEFORE UPDATE ON assessment_run_member FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_assessment_score_updated_at BEFORE UPDATE ON assessment_score FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_assessment_sitting_updated_at BEFORE UPDATE ON assessment_sitting FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_batch_updated_at BEFORE UPDATE ON batch FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_batch_category_updated_at BEFORE UPDATE ON batch_category FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_batch_member_updated_at BEFORE UPDATE ON batch_member FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_batch_test_updated_at BEFORE UPDATE ON batch_test FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_batch_test_score_updated_at BEFORE UPDATE ON batch_test_score FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_batch_event_updated_at BEFORE UPDATE ON batch_event FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_attempt_updated_at BEFORE UPDATE ON attempt FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_attempt_answer_updated_at BEFORE UPDATE ON attempt_answer FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_result_approval_step_updated_at BEFORE UPDATE ON result_approval_step FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_result_updated_at BEFORE UPDATE ON result FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_result_reward_updated_at BEFORE UPDATE ON result_reward FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_seat_updated_at BEFORE UPDATE ON seat FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_alloc_event_updated_at BEFORE UPDATE ON alloc_event FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_employee_skill_updated_at BEFORE UPDATE ON employee_skill FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_level_event_updated_at BEFORE UPDATE ON level_event FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_placement_updated_at BEFORE UPDATE ON placement FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_station_lead_updated_at BEFORE UPDATE ON station_lead FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_station_offline_staff_updated_at BEFORE UPDATE ON station_offline_staff FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_station_import_updated_at BEFORE UPDATE ON station_import FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_notice_updated_at BEFORE UPDATE ON notice FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_notice_recipient_updated_at BEFORE UPDATE ON notice_recipient FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;

