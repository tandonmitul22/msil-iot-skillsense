/* Types for every schema in docs/api/openapi.yaml (components.schemas, 202 types), for the client in this folder.
   Written from the spec without a code generator in the build (a one-off conversion, then kept by hand): one type
   per schema, same names, snake_case fields as on the wire. A spec change is copied here by hand. */

/** One page of a cursor-paged collection. */
export type Page<T> = { data: T[]; page: PageMeta };

export type Health = {
  status: "ok" | "degraded" | "fail";
  version?: string;
  checks?: {
    database?: "ok" | "fail";
    migrations?: "ok" | "pending";
  };
};

export type PageMeta = {
  /** Opaque; pass as cursor to get the next page. null on the last page. */
  next_cursor: string | null;
  has_more: boolean;
};

/**
 * RFC 9457 problem details. Problem types:
 * - bad-request (400): Malformed request or parameter
 * - idempotency-key-missing (400): Idempotency-Key header missing on an operation that needs it
 * - unauthorized (401): No token, bad token, expired token or wrong credentials
 * - forbidden (403): Role or capability missing, or plant_id not in the token
 * - not-found (404): No such resource in this plant
 * - conflict (409): State does not allow the change (generic)
 * - document-locked (409): The document is in review; withdraw first
 * - paper-missing (409): The test needs a live paper that does not exist yet
 * - topics-not-taught (409): A sub-topic the test covers is not taught yet
 * - session-closed (409): The exam session is closed
 * - attempt-time-up (409): The attempt passed its deadline; it was submitted by the server
 * - attempt-submitted (409): The attempt is already submitted
 * - batch-not-editable (409): The batch is in scoring, approval or done
 * - tests-remaining (409): A planned test is still to give
 * - seats-occupied (409): A station to retire still has people or an open OJT
 * - request-waiting (409): A change of this kind is already waiting for approval
 * - in-use (409): Master row still used (category with people or pathway, outcome on a training)
 * - etag-mismatch (412): If-Match does not match the current ETag; reload and retry
 * - validation-failed (422): Body failed validation; see errors[]
 * - idempotency-key-reuse (422): Same Idempotency-Key sent with another body
 * - rate-limited (429): Too many requests; see Retry-After
 * - internal (500): Unexpected server error; quote trace_id
 * - not-ready (503): Dependency not ready
 */
export type Problem = {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  /** Last segment of type, for clients that switch on it */
  code?: "bad-request" | "idempotency-key-missing" | "unauthorized" | "forbidden" | "not-found" | "conflict" | "document-locked" | "paper-missing" | "topics-not-taught" | "session-closed" | "attempt-time-up" | "attempt-submitted" | "batch-not-editable" | "tests-remaining" | "seats-occupied" | "request-waiting" | "in-use" | "etag-mismatch" | "validation-failed" | "idempotency-key-reuse" | "rate-limited" | "internal" | "not-ready";
  errors?: {
    /** JSON pointer of the bad field, e.g. /employee_ids/2 */
    field: string;
    message: string;
  }[];
  trace_id?: string;
};

export type LoginRequest = {
  login: string;
  password: string;
};

export type EmployeeOtpRequest = {
  /** Optional: the install's plant when left out (one plant per install) */
  plant_id?: string;
  emp_no: string;
};

export type EmployeeLoginRequest = {
  /** Optional: the install's plant when left out (one plant per install) */
  plant_id?: string;
  emp_no: string;
  otp?: string;
  /** Short-lived join token from an exam session QR code */
  qr_token?: string;
};

export type RefreshRequest = {
  refresh_token: string;
};

/** The refresh token is not in the body: it is the httpOnly cookie ss_refresh (W2-8). */
export type TokenPair = {
  access_token: string;
  /** @deprecated Not sent any more */
  refresh_token?: string;
  token_type: "Bearer";
  /** Seconds until the access token expires */
  expires_in: number;
};

export type Cap = "trainings" | "sections" | "pathway" | "scope" | "paper.classroom" | "paper.ojt" | "paper.l4" | "paper.wis" | "paper.refresher" | "paper.msta" | "workflows" | "masters" | "people";

/** Role code from the role master (seeded codes listed in examples) */
export type RoleCode = string;

export type ShopAccess = {
  shop_id: string;
  role_codes: RoleCode[];
  caps: Cap[];
};

export type AppUser = {
  /** Primary key */
  id: string;
  plant_id: string;
  login: string;
  name: string;
  title?: string;
  employee_id?: string | null;
};

export type Me = {
  user: AppUser;
  /** Set for trainee tokens (role self) */
  employee_id?: string | null;
  plant_ids: string[];
  shops: ShopAccess[];
  preferences: {
    current_shop_id?: string | null;
    ai_enabled?: boolean;
  };
  /** Training codes the Stations screens use in this plant (developer admin page; else the backend settings default) */
  station_codes?: { maru_code: string; ojt_code: string };
  /** C: holds the one full-access role (Central). */
  full_access?: boolean;
  features: {
    /** Server feature flag. false in release 1; ai_enabled has no effect then. */
    ai?: boolean;
  };
};

export type MePatch = {
  current_shop_id?: string;
  ai_enabled?: boolean;
};

export type Plant = {
  id: string;
  code: string;
  name: string;
  location?: string;
};

export type Shop = {
  /** Primary key */
  id: string;
  plant_id: string;
  /** e.g. PA-AS1 */
  code: string;
  name: string;
  group_name?: string;
  vertical?: "Production" | "QA";
  short_name?: string;
};

export type Role = {
  /** Primary key */
  id: string;
  plant_id: string;
  code: RoleCode;
  name: string;
  scope: "Enterprise" | "Plant" | "Shop" | "External" | "Trainee";
  caps: Cap[];
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type RoleInput = {
  code?: RoleCode;
  name: string;
  scope: "Enterprise" | "Plant" | "Shop" | "External" | "Trainee";
};

export type RolePatch = {
  name?: string;
  scope?: "Enterprise" | "Plant" | "Shop" | "External" | "Trainee";
};

export type RolePermissions = {
  caps: Cap[];
};

export type UserRole = {
  /** Primary key */
  id: string;
  plant_id: string;
  user_id: string;
  role_id: string;
  /** null for plant and enterprise roles */
  shop_id?: string | null;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type UserRoleInput = {
  user_id: string;
  role_id: string;
  shop_id?: string | null;
};

export type Category = {
  /** Primary key */
  id: string;
  plant_id: string;
  /** e.g. FTE */
  code: string;
  name: string;
  note?: string;
  headcount?: number;
  color?: string;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type CategoryInput = {
  code?: string;
  name: string;
  note?: string;
};

export type CategoryPatch = {
  name?: string;
  note?: string;
};

export type Outcome = {
  /** Primary key */
  id: string;
  plant_id: string;
  code: string;
  name: string;
  kind: "Level" | "Badge" | "Certificate";
  order?: number;
  validity_months?: number;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type OutcomeInput = {
  code?: string;
  name: string;
  kind: "Level" | "Badge" | "Certificate";
  order?: number;
  validity_months?: number;
};

export type OutcomePatch = {
  name?: string;
  kind?: "Level" | "Badge" | "Certificate";
  order?: number;
  validity_months?: number;
};

export type TriggerEvent = {
  /** Primary key */
  id: string;
  plant_id: string;
  code: string;
  name: string;
  source: "HR" | "MES" | "Deployment master" | "WIS" | "Quality" | "Attendance" | "Schedule" | "Manual";
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type TriggerEventInput = {
  code?: string;
  name: string;
  source: "HR" | "MES" | "Deployment master" | "WIS" | "Quality" | "Attendance" | "Schedule" | "Manual";
};

export type TriggerEventPatch = {
  name?: string;
  source?: "HR" | "MES" | "Deployment master" | "WIS" | "Quality" | "Attendance" | "Schedule" | "Manual";
};

export type WisStep = {
  seq: number;
  text: string;
  kind: "safety" | "quality" | "torque" | "normal";
};

export type Station = {
  /** Primary key */
  id: string;
  plant_id: string;
  shop_id?: string | null;
  /** e.g. 24R; unique per plant */
  code: string;
  name: string;
  group_name?: string;
  line?: string;
  area?: string;
  wis_rev?: number;
  maru?: string;
  four_m?: string;
  wis_steps?: WisStep[];
  /** WIS step numbers changed since the last revision */
  changed_steps?: number[];
  retired_at?: string | null;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type WisStepsInput = {
  steps: WisStep[];
  changed_steps?: number[];
};

export type StationInput = {
  code: string;
  name: string;
  line?: string;
  area?: string;
  maru?: string;
  four_m?: string;
};

export type StationChangeRequestInput = {
  shop_id: string;
  title: string;
  upsert?: StationInput[];
  retire_codes?: string[];
};

export type CatalogueTraining = {
  code: string;
  name: string;
  format?: string;
  hours?: number | null;
  subtopics?: string[];
};

export type ChangeResult = {
  /** done = applied now (no workflow for the shop); pending = waits for approval */
  status: "done" | "pending";
  approval_request_id?: string | null;
  resource_id?: string | null;
};

export type Override = {
  training_id: string;
  status: "done" | "skip";
  reason: string;
  by?: string;
  at?: string;
};

export type OverrideInput = {
  status: "done" | "skip";
  reason: string;
};

export type Retrain = {
  training_id: string;
  reason: string;
  at: string;
  by?: string;
};

export type Employee = {
  /** Primary key */
  id: string;
  plant_id: string;
  /** Business key, e.g. EMP-4101 */
  emp_no: string;
  name: string;
  shop_id: string;
  category_id: string;
  /** C: null = not set yet (HR has no shift) */
  shift: "A" | "B" | "C" | null;
  intake_batch_id?: string | null;
  source: "HR" | "Upload" | "Manual";
  joined_at?: string;
  overrides?: Override[];
  retrains?: Retrain[];
  pathway_hold?: {
    from_name?: string;
    at?: string;
  } | null;
  /** Set while an Adding an employee approval is open; the person cannot join batches */
  pending_request_id?: string | null;
  deleted_at?: string | null;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type EmployeeInput = {
  emp_no: string;
  name: string;
  shop_id: string;
  category_id: string;
  shift: "A" | "B" | "C";
  intake_batch_id?: string | null;
  source?: "Upload" | "Manual";
};

export type EmployeePatch = {
  name?: string;
  category_id?: string;
  shift?: "A" | "B" | "C";
  intake_batch_id?: string | null;
};

export type EmployeeRemovalInput = {
  employee_ids: string[];
  reason?: string;
};

export type EmployeeMoveInput = {
  employee_ids: string[];
  /** null takes them out of any intake batch */
  intake_batch_id: string | null;
};

export type OverrideBulkInput = {
  employee_ids: string[];
  training_ids: string[];
  /** null clears the override */
  override: OverrideInput | null;
};

export type RetrainInput = {
  training_ids: string[];
  reason: string;
};

export type HistoryItem = {
  kind: string;
  happened_on: string;
  text?: string;
};

/** HR profile fields (employee_profile, docs/hr-feed.md). Every field is present; null = not recorded. */
export type EmployeeDetails = {
  dob?: string | null;
  gender?: "Male" | "Female" | null;
  blood_group?: string | null;
  mobile?: string | null;
  emergency_contact?: string | null;
  home_address?: string | null;
  languages?: string[] | null;
  designation?: string | null;
  supervisor_name?: string | null;
  supervisor_emp_no?: string | null;
  line?: string | null;
  station_text?: string | null;
  contract?: string | null;
  skill_level_text?: string | null;
  attendance_pct?: number | null;
  kaizens?: number | null;
  safety_days?: number | null;
  /** A list of {level, subject, place, year, score}, or plain text as HR sent it */
  education?: Record<string, unknown>[] | string | null;
};

export type EmployeeProfile = {
  employee_id: string;
  details?: EmployeeDetails;
  history?: HistoryItem[];
  photo_url?: string | null;
};

export type TrainingStanding = {
  training_id: string;
  state: "passed" | "failed" | "in_batch" | "pending" | "refresher_due" | "skipped" | "done_elsewhere" | "at_station" | "in_series" | "de_skilled" | "retrain";
  last_result_id?: string | null;
  due_on?: string | null;
  reason?: string | null;
};

export type Standing = {
  employee_id: string;
  trainings: TrainingStanding[];
  rewards_held?: string[];
};

export type ImportRowError = {
  row: number;
  field?: string;
  message: string;
};

export type EmployeeImportResult = {
  rows_total: number;
  rows_added: number;
  rows_replaced: number;
  errors: ImportRowError[];
  change?: ChangeResult;
};

export type IntakeBatch = {
  /** Primary key */
  id: string;
  plant_id: string;
  shop_id: string;
  /** e.g. B-1207 */
  code: string;
  name: string;
  category_id?: string;
  start_on?: string;
  shift?: "A" | "B" | "C";
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type IntakeBatchInput = {
  shop_id: string;
  name: string;
  category_id: string;
  start_on: string;
  shift: "A" | "B" | "C";
};

/** new = draft only, never approved; live = no draft; draft = live plus a draft; review = draft in an open approval; changes = sent back */
export type DocState = "new" | "live" | "draft" | "review" | "changes";

export type VersionMeta = {
  /** Major version of live; 0 before the first approval */
  version: number;
  /** Sequence-only changes since that version */
  minor: number;
  state: DocState;
  request_id?: string | null;
  sent_back?: {
    by?: string;
    at?: string;
    note?: string;
  } | null;
  etag: string;
  updated_at?: string;
};

export type VersionEntry = {
  version: number;
  minor?: number;
  at: string;
  by: string;
  note?: string;
  kind: "approved" | "sequence" | "direct";
  request_id?: string | null;
};

export type RestoreInput = {
  version: number;
  minor?: number;
};

export type DiffRow = {
  kind: "added" | "removed" | "changed";
  section?: string;
  label: string;
  before?: string | null;
  after?: string | null;
};

export type StepDef = {
  role_code: RoleCode;
  action: "Review" | "Check" | "Approve" | "Inform";
  name?: string;
  people?: string[];
  sign?: "any" | "all" | "n";
  n?: number;
  skip_self?: boolean;
  only_if?: string[];
  due?: Due | null;
  back_to?: "sender" | "previous";
  with_roles?: {
    role_code?: RoleCode;
    people?: string[];
  }[];
  /** Result workflows only: when the step applies */
  when?: "always" | "any_fail" | "all_pass" | "low" | null;
  /** Result workflows only: score (%) below which a `low` step applies */
  low?: number | null;
};

export type Due = {
  days: number;
  then: "remind" | "escalate" | "auto";
  to_role_code?: RoleCode;
};

export type ApprovalPart = {
  kind: "training" | "pathway" | "paper" | "workflow" | "batch" | "employee" | "pathway_delete" | "assessment" | "area" | "level";
  document_id: string;
  label: string;
  version: string;
  change?: "Add" | "Edit" | "Close";
};

export type SubmissionPreview = {
  parts: ApprovalPart[];
  diff: DiffRow[];
  /** null = no workflow: goes live at once */
  steps: StepDef[] | null;
  approval_line?: string;
  blocking_issues?: string[];
};

export type SubmissionInput = {
  note?: string;
};

export type Criterion = {
  type: "Score" | "OkNg" | "None";
  score?: number;
};

export type SubTopic = {
  /** Stable key inside the training */
  subtopic_key: string;
  title: string;
  criterion: Criterion;
};

/** Pass rules. Nested period and plan shapes follow W1-A domain-model.md. */
export type TrainingRules = {
  method: string;
  test_plan?: "post" | "prepost";
  criterion: Criterion;
  reward_ids?: string[];
  freq?: "One time" | "Monthly" | "Quarterly" | "Half-yearly" | "Yearly";
  count?: number;
  result_basis?: string;
  refresher?: Record<string, unknown> | null;
  expiry?: Record<string, unknown> | null;
  expiry_plan?: Record<string, unknown> | null;
  retrigger?: Record<string, unknown> | null;
  api?: Record<string, unknown> | null;
};

export type TrainingContent = {
  code?: string;
  name: string;
  main_head_id: string;
  format: "Classroom" | "E-learning" | "On the floor" | "Practical" | "Drill" | "Workshop";
  hours?: number;
  min_days?: number;
  subtopics: SubTopic[];
  category_ids?: string[];
  for_all?: boolean;
  /** Enterprise training (required for everyone): every shop of the plant must have it. Set in Add / Edit training only. */
  enterprise?: boolean;
  station_codes?: string[];
  station_specific?: boolean;
  paper_type?: string;
  rules: TrainingRules;
  evaluator_role_code?: RoleCode;
  approver_role_codes?: RoleCode[];
  templates?: Record<string, unknown> | null;
  /** Slide version that goes live with this draft */
  material_version?: number | null;
  source?: string;
  source_detail?: string | null;
  closed?: boolean;
  refresher_of_id?: string | null;
  refresher_id?: string | null;
};

/** Result workflow of a training (Workflows, Evaluate and approve) */
export type ResultFlow = {
  conduct_role_code?: RoleCode;
  conduct_people?: string[];
  steps?: StepDef[];
  second_test?: boolean;
  due?: Due | null;
  /** Steps after a second test */
  retest?: StepDef[];
  on_fail?: FailRule | null;
};

/** When a trainee does not pass: re-train and retest the failed sub-topics or all, rounds, what comes after */
export type FailRule = {
  retrain?: "failed" | "all";
  retest?: "failed" | "all";
  tries?: number;
  after?: "decide" | "whole" | "stop";
  decide_role_code?: RoleCode | null;
};

export type TrainingDocument = {
  /** Primary key */
  id: string;
  plant_id: string;
  shop_id: string;
  code: string;
  meta: VersionMeta;
  live: TrainingContent | null;
  draft: TrainingContent | null;
  flow?: ResultFlow | null;
  summary?: {
    badge?: string;
    issues?: string[];
    batches_open?: number;
  } | null;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
  /** A shop's linked copy of an Enterprise training: its source training. Null otherwise. */
  source_training_id?: string | null;
};

export type TrainingCreate = {
  shop_id: string;
  content: TrainingContent;
  note?: string;
  /** Adopt: copy another shop's or the catalogue's training */
  copy_from_training_id?: string;
  /** Also make its refresher training (sent together) */
  with_refresher?: boolean;
};

export type TrainingWorkflowInput = {
  flow?: ResultFlow | null;
  templates?: Record<string, unknown> | null;
};

export type CategoryToggleInput = {
  applies: boolean;
};

export type TrainingSubmissionInput = {
  training_ids: string[];
  reason?: string;
};

export type LogEntry = {
  at: string;
  by: string;
  action: string;
  note?: string | null;
};

export type Slide = {
  n: number;
  title?: string;
  image_url?: string;
};

export type MaterialVersion = {
  material_version: number;
  file_name: string;
  file_url?: string;
  slides?: Slide[];
  at: string;
  by: string;
  note?: string | null;
};

export type MainHead = {
  id: string;
  code?: string;
  name: string;
  station_based: boolean;
  system: boolean;
  note?: string | null;
};

export type MainHeadsInput = {
  heads: {
    id?: string | null;
    code?: string;
    name: string;
    station_based: boolean;
    note?: string | null;
  }[];
};

export type TrainingSuggestion = {
  suggestion_id: string;
  kind?: string;
  title: string;
  source_training_id?: string | null;
  station_code?: string | null;
};

export type DismissInput = {
  suggestion_id: string;
};

export type PathwayScope = {
  shop_id: string;
  category_id: string;
  vertical?: string;
  shop_group?: string;
  area?: string;
  unique_group?: string;
  unique_name?: string;
};

export type PathwayItem = {
  training_id: string;
  lane: "A" | "B" | "C" | "D";
  req: "Mandatory" | "Optional";
  condition?: string | null;
  weightage?: number | null;
  duration_unit?: "Hours" | "Days";
  duration?: number;
  start_day?: number;
  order?: number;
  /** Chosen person per evaluator / approver step */
  assignees?: string[] | null;
};

export type PathwayStage = {
  stage_key: string;
  name: string;
  type: "Classroom" | "Test" | "OJT" | "Practical" | "Allocation" | "Decision";
  conducted_by?: RoleCode;
  decided_by?: RoleCode | null;
  training_ids?: string[];
  needs_previous?: boolean;
  /** Not stored per stage (each evaluator has its own mode in `evaluators`) */
  eval_mode?: "Pass / Fail" | "Score" | "Record only";
  /** {max: n}; an integer n is accepted on input */
  attempts?: Record<string, unknown> | null;
  paper_by?: RoleCode | null;
  /** Parts of the paper owned by another role ({id, name, roleId}) */
  sections?: Record<string, unknown>[];
  /** In order ({id, roleId, mode}) */
  evaluators?: Record<string, unknown>[];
  min_days?: number;
  on_fail?: "Retest" | "Escalate";
  escalate_to?: RoleCode | null;
  decisions?: string[];
  /** Trainings of this stage in order (each after the one above it is passed) */
  in_order?: boolean;
  retriggers?: string[];
  on_refresher_fail?: "Drop one level" | "Remove qualification" | "No change";
  batch_workflow_id?: string | null;
};

export type PathwayContent = {
  scope: PathwayScope;
  items: PathwayItem[];
  journey: {
    start_trigger?: string;
    station_type?: string | null;
    results_workflow_id?: string | null;
    stages: PathwayStage[];
  };
};

export type PathwayDocument = {
  /** Primary key */
  id: string;
  plant_id: string;
  shop_id: string;
  category_id: string;
  pathway_key?: string;
  pathway_group_id?: string | null;
  delete_request_id?: string | null;
  meta: VersionMeta;
  live: PathwayContent | null;
  draft: PathwayContent | null;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type PathwayCreate = {
  content: PathwayContent;
};

/** Change scope (rekey). Only for a pathway that was never live. */
export type PathwayPatch = {
  scope: PathwayScope;
};

export type SequenceChangeInput = {
  items: PathwayItem[];
  note: string;
};

export type PathwaySubmissionInput = {
  note?: string;
  paper_ids?: string[];
};

export type PathwayGroupInput = {
  shop_id: string;
  name: string;
};

export type PathwayGroupPatch = {
  name: string;
};

export type PathwayGroup = {
  /** Primary key */
  id: string;
  plant_id: string;
  shop_id: string;
  name: string;
  color?: string;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type PathwayGroupPlacement = {
  pathway_group_id: string | null;
};

export type CopyPreview = {
  found: string[];
  missing: string[];
};

export type PathwayCopyInput = {
  scope: PathwayScope;
};

export type PathwayCopyResult = {
  pathway_id: string;
  matched: number;
  missing: string[];
};

export type MissingPathway = {
  /** Primary key */
  id: string;
  plant_id: string;
  pathway_key?: string;
  shop_id: string;
  category_id?: string;
  name: string;
  at?: string;
  by?: string;
  employee_ids: string[];
  in_training?: number;
};

export type MissingAssignmentInput = {
  employee_ids: string[];
  category_id: string;
};

export type LibraryEntry = {
  pathway_id: string;
  shop_id?: string;
  category_id?: string;
  name: string;
  trainings?: number;
  version?: string;
};

export type PathwaySummary = {
  pathway_id: string;
  category_id?: string;
  state: DocState;
  trainings?: number;
  people?: number;
  issues?: string[];
};

export type GateQueueGroup = {
  group_key: string;
  pathway_id: string;
  shop_id?: string;
  category_id?: string;
  stage_key: string;
  stage_name?: string;
  decider_role_code?: RoleCode;
  employee_ids: string[];
};

export type GatePass = {
  /** Primary key */
  id: string;
  plant_id?: string;
  employee_id: string;
  pathway_id: string;
  stage_key: string;
  by?: string;
  at: string;
  note?: string | null;
};

export type GatePassInput = {
  pathway_id: string;
  stage_key: string;
  employee_ids: string[];
  note?: string;
};

export type Question = {
  question_key: string;
  /** subjective = the prototype's name for text (written answer); both are stored as sent */
  type: "single" | "multi" | "truefalse" | "text" | "okng" | "photo" | "subjective";
  text: string;
  lang?: string;
  /** What the operator sees, in the paper language */
  op_text?: string;
  input?: "Text" | "Image" | "Audio";
  /** Image of the question (uploaded file path) */
  image?: string | null;
  /** Audio of the question (uploaded file path) */
  audio?: string | null;
  /** Answer key of an OK/NG question. Same visibility as correct */
  okng?: "OK" | "NG";
  /** Model answer of a written question. Same visibility as correct */
  answer_key?: string;
  /** The trainee may answer in writing */
  written?: boolean;
  /** The trainee may answer by voice */
  voice?: boolean;
  voice_eval?: "OK/NG" | "Marks";
  /** Photo evidence with the answer */
  evidence?: "None" | "Optional" | "Required";
  /** Must be answered; its sub-topic must be taught before the test opens */
  mandatory?: boolean;
  options?: string[];
  /** Picture URL per option (same order as options; null = none). Issue 26 */
  option_images?: (string | null)[];
  /** Sound clip URL per option. Issue 27 */
  option_audio?: (string | null)[];
  /** Answer key. Returned only to paper authors and evaluators, never in an attempt */
  correct?: number[];
  marks?: number;
  subtopic?: string | null;
  skill?: string | null;
  group_key?: string | null;
  translations?: Record<string, unknown>;
  /** Where an AI-made question came from */
  ai?: Record<string, unknown> | null;
};

/** POST /plants/{plant_id}/papers/{paper_id}/media: an uploaded picture or sound clip (issues 25-27). */
export type MediaFile = {
  kind: "image" | "audio";
  /** GET it with the token; any person of the plant may read it */
  url: string;
  content_type: string;
  size: number;
};

export type ChecklistStep = {
  step_key: string;
  text: string;
  kind?: string;
  marks?: number;
  /** What to watch for */
  key_point?: string | null;
  /** How the evaluator checks it */
  check?: string | null;
};

export type PaperContent = {
  questions: Question[];
  groups?: Record<string, unknown>[];
  overall_pass: number;
  settings?: Record<string, unknown>;
  checklist?: {
    station_code: string;
    wis_rev?: number;
    steps: ChecklistStep[];
  } | null;
  copied_from?: string | null;
  draw?: Record<string, unknown> | null;
};

export type PaperDocument = {
  /** Primary key */
  id: string;
  plant_id: string;
  shop_id: string;
  paper_key: string;
  training_id?: string | null;
  assessment_id?: string | null;
  variant: "first" | "refresher";
  station_code?: string | null;
  meta: VersionMeta;
  live: PaperContent | null;
  draft: PaperContent | null;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type PaperCreate = {
  shop_id: string;
  training_id?: string;
  assessment_id?: string;
  variant: "first" | "refresher";
  station_code?: string;
  /** Start from a copy of another paper */
  copy_from_paper_id?: string;
};

export type PaperSubmissionInput = {
  paper_ids: string[];
  note?: string;
};

export type PaperRequestInput = {
  shop_id: string;
  training_id: string;
  variant: "first" | "refresher";
  station_code?: string;
  batch_id?: string;
};

export type PaperRequest = {
  /** Primary key */
  id: string;
  plant_id?: string;
  paper_key: string;
  shop_id?: string;
  training_id?: string;
  asked_by?: string[];
  owner_user_ids?: string[];
  batch_id?: string | null;
  status: "open" | "closed";
  at?: string;
};

export type PaperOverviewRow = {
  /** Null for an assessment paper (see assessment_id) */
  training_id?: string | null;
  assessment_id?: string | null;
  paper_id?: string | null;
  paper_key: string;
  label?: string;
  owner_cap?: Cap;
  status: string;
  station_code?: string | null;
  variant?: "first" | "refresher";
  questions?: number;
  version?: number;
  blocking?: number;
  copy_from_paper_id?: string | null;
};

export type AssessmentContent = {
  code?: string;
  name: string;
  category_ids?: string[];
  mode: "marks" | "okng";
  freq: "One time" | "Monthly" | "Quarterly" | "Half-yearly" | "Yearly";
  count: number;
  subtopics: {
    subtopic_key: string;
    title: string;
    marks?: number;
  }[];
  groups?: {
    group_key: string;
    name: string;
    weight?: number;
    pass?: number;
    subtopic_keys?: string[];
  }[];
  overall_pass?: number;
  basis?: string;
  points?: {
    point_key: string;
    subtopic_key: string;
    title: string;
    marks?: number;
  }[];
  evaluator_role_code?: RoleCode;
  approver_role_codes?: RoleCode[];
  reward_ids?: string[];
  station_specific?: boolean;
  station_codes?: string[];
};

export type AssessmentDocument = {
  /** Primary key */
  id: string;
  plant_id: string;
  shop_id: string;
  code: string;
  meta: VersionMeta;
  live: AssessmentContent | null;
  draft: AssessmentContent | null;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type AssessmentCreate = {
  shop_id: string;
  content?: AssessmentContent;
};

export type Entry = {
  /** Sub-topic key to %; null = absent */
  subs?: Record<string, number> | null;
  answers?: Record<string, "OK" | "NG">;
  absent?: boolean;
};

export type RunStep = {
  role_code: RoleCode;
  status: "waiting" | "pending" | "approved";
  by_id?: string | null;
  at?: string | null;
};

export type AssessmentRun = {
  /** Primary key */
  id: string;
  plant_id: string;
  assessment_id: string;
  assessment_version?: number;
  shop_id: string;
  name?: string;
  employee_ids: string[];
  evaluator_id?: string | null;
  dates: string[];
  /** Tests finished so far */
  closed: number;
  scores?: {
    employee_id: string;
    test_index: number;
    entry: Entry;
  }[];
  open_session_id?: string | null;
  done?: boolean;
  approvals?: RunStep[];
  final?: boolean;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type AssessmentRunCreate = {
  assessment_id: string;
  name?: string;
  employee_ids: string[];
  start_on: string;
  evaluator_id?: string;
};

export type FinishTestInput = {
  absent_employee_ids?: string[];
};

export type BatchTest = {
  test_key: string;
  name: string;
  /** Sub-topic titles; empty = whole course */
  topics: string[];
  day: number;
};

export type TakenTest = {
  test_key: string;
  name: string;
  topics?: string[];
  at: string;
  /** devices = trainee tablets/phones (QR), desk = the trainer's desktop, paper = printed, screen = shown on a screen. paper and screen are marked by the evaluator. */
  share_mode?: "devices" | "desk" | "paper" | "screen";
  limit_min?: number | null;
  /** A: the evaluator's roll call of that test (null = no roll call) */
  present_ids?: string[] | null;
  scores: {
    employee_id: string;
    pct: number;
    subs?: Record<string, number>;
    absent?: boolean;
    edited?: boolean;
  }[];
};

export type ResultApprovalStep = {
  seq: number;
  role_code: RoleCode;
  status: "waiting" | "pending" | "approved";
  by_id?: string | null;
  for_ids?: string[];
  at?: string | null;
  note?: string | null;
  need?: number | null;
  signed?: string[];
  with_roles?: RoleCode[];
  signed_roles?: RoleCode[];
  due?: Due | null;
  due_at?: string | null;
  late?: boolean;
};

export type BatchMember = {
  employee_id: string;
  station_code?: string | null;
  check_note?: string | null;
  /** -1 = absent */
  manual_pct?: number | null;
  manual_pre_pct?: number | null;
  manual_subs?: Record<string, number>;
  checks?: Record<string, "OK" | "NG">;
  pre_checks?: Record<string, "OK" | "NG">;
  retest_only?: string[];
  decision?: {
    choice?: string;
    role_code?: RoleCode;
    by?: string;
    at?: string;
  } | null;
  edited?: boolean;
  attempt_id?: string | null;
  attempt_status?: "answering" | "submitted" | null;
  /** A: issue 42/38. Roll call of the shown test (null = no roll call), the status chain, the server's score. */
  present?: boolean | null;
  test_state?: TestState | null;
  auto_score?: { pct: number; pass?: boolean | null; pending?: number; subs?: Record<string, number>; marks_got?: number | null; marks_total?: number | null } | null;
};

export type Batch = {
  /** Primary key */
  id: string;
  plant_id: string;
  shop_id: string;
  training_id: string;
  name: string;
  kind: "new" | "refresher";
  category_ids?: string[];
  members: BatchMember[];
  start_on: string;
  days: number;
  /** Day n date = start_on + offsets[n-1] */
  offsets?: number[];
  /** Sub-topic title to batch days */
  plan?: Record<string, number[]>;
  shift?: string;
  venue?: string;
  evaluator_id?: string;
  status: "planned" | "pre_test_open" | "training" | "test_open" | "scoring" | "approval" | "done" | "cancelled";
  delivered_topics?: string[];
  /** devices = trainee tablets/phones (QR), desk = the trainer's desktop, paper = printed, screen = shown on a screen. paper and screen are marked by the evaluator. */
  share_mode?: "devices" | "desk" | "paper" | "screen";
  open_session_id?: string | null;
  tests?: BatchTest[];
  taken?: TakenTest[];
  final_by?: "average" | "final";
  focus?: string[];
  retest_scope?: "failed" | "all" | null;
  retrain_round?: number | null;
  hold?: {
    request_id?: string;
    status?: "pending" | "returned";
    note?: string | null;
  } | null;
  approvals?: ResultApprovalStep[];
  second_test?: boolean;
  /** Paper version pinned when the first test opened */
  paper?: {
    paper_id?: string;
    version?: number;
    /** The pinned paper_version */
    version_id?: string | null;
  } | null;
  from_batch_id?: string | null;
  moved?: {
    employee_ids?: string[];
    to_batch_id?: string;
    at?: string;
  }[];
  history?: {
    at?: string;
    by?: string;
    what?: string;
  }[];
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type BatchCreate = {
  shop_id: string;
  training_id: string;
  name?: string;
  kind: "new" | "refresher";
  category_ids?: string[];
  employee_ids: string[];
  start_on: string;
  shift: string;
  venue: string;
  evaluator_id?: string;
  days?: number;
  plan?: Record<string, number[]>;
  offsets?: number[];
  tests?: BatchTest[];
  final_by?: "average" | "final";
  focus?: string[];
  retest_scope?: "failed" | "all";
  retrain_round?: number;
  /** employee_id to sub-topics the retest asks */
  retest_only?: Record<string, string[]>;
  /** Retest only: every sub-topic counts as taught */
  no_teaching?: boolean;
};

export type BatchPatch = {
  name?: string;
  start_on?: string;
  shift?: string;
  venue?: string;
  evaluator_id?: string;
};

export type MembersInput = {
  employee_ids: string[];
};

export type BatchMemberPatch = {
  station_code?: string | null;
  check_note?: string | null;
};

export type AbsenteeMoveInput = {
  start_on: string;
};

export type BatchPlanInput = {
  days: number;
  plan: Record<string, number[]>;
  offsets?: number[];
};

export type BatchTestsInput = {
  tests: BatchTest[];
  final_by: "average" | "final";
};

export type DeliveredTopicsInput = {
  topics: string[];
};

export type StatusChangeInput = {
  /** training = pre-test entered; test_open = station checks started; scoring = attendance or marks entered */
  status: "training" | "test_open" | "scoring";
  note?: string;
};

export type ManualScoreInput = {
  phase: "pre" | "test";
  /** null clears; -1 = absent */
  pct: number | null;
};

export type SubtopicScoreInput = {
  pct: number;
};

export type CheckInput = {
  phase: "pre" | "test";
  value: "OK" | "NG";
};

export type RetestInput = {
  employee_ids: string[];
};

export type ScoreImportResult = {
  phase?: "pre" | "test";
  rows: number;
  applied: number;
  errors: ImportRowError[];
  batch?: Batch;
};

export type ApproveInput = {
  note?: string;
};

export type NoteInput = {
  note: string;
};

export type DecisionInput = {
  choice: string;
};

export type RetrainBatchInput = {
  shop_id: string;
  training_id: string;
  employee_ids: string[];
  start_on: string;
};

export type Result = {
  /** Primary key */
  id: string;
  plant_id?: string;
  employee_id: string;
  shop_id?: string;
  training_id: string;
  batch_id?: string | null;
  run_id?: string | null;
  date: string;
  kind?: "new" | "refresher";
  pct: number;
  pass: boolean;
  pre_pct?: number | null;
  subs?: Record<string, number>;
  attempts?: number;
  reward_ids?: string[];
  decision?: string | null;
  retrain?: {
    round?: number;
    focus?: string[];
  } | null;
};

export type RetrainDue = {
  training_id: string;
  employee_id: string;
  focus?: string[];
  retest?: string[];
  round: number;
  last?: boolean;
  decide_role_code?: RoleCode | null;
  date: string;
};

export type RefresherDue = {
  group_key: string;
  training_id: string;
  from_batch_id?: string | null;
  name?: string;
  due_on: string;
  employee_ids: string[];
  start_on?: string;
  refresher_id?: string | null;
  ready?: boolean;
};

export type WaitingList = {
  training_id: string;
  employee_ids: string[];
  not_eligible?: {
    employee_id?: string;
    reason?: string;
  }[];
};

export type ExamSessionCreate = {
  /** devices = trainee tablets/phones (QR), desk = the trainer's desktop, paper = printed, screen = shown on a screen. paper and screen are marked by the evaluator. */
  share_mode: "devices" | "desk" | "paper" | "screen";
  /** Per-person time limit, fixed once the session opens */
  limit_min?: number;
};

export type ExamSession = {
  /** Primary key */
  id: string;
  plant_id: string;
  context: {
    kind: "batch" | "assessment_run";
    batch_id?: string | null;
    run_id?: string | null;
    test_key?: string | null;
    test_index?: number | null;
    phase: "pre" | "test" | "retest";
  };
  /** devices = trainee tablets/phones (QR), desk = the trainer's desktop, paper = printed, screen = shown on a screen. paper and screen are marked by the evaluator. */
  share_mode: "devices" | "desk" | "paper" | "screen";
  status: "open" | "closed";
  limit_min?: number | null;
  opened_at: string;
  closed_at?: string | null;
  /** Null for a training judged without a paper (typed marks, no evaluation) */
  paper: {
    paper_id: string;
    version: number;
  } | null;
  /** URL for the QR code shown to trainees (devices mode) */
  join_url?: string | null;
  /** Server clock when this response was made */
  server_time: string;
  /** A: issue 42. When the evaluator pressed Start test; the 4-digit code; who the trainees wait for. */
  started_at?: string | null;
  code?: string | null;
  evaluator_name?: string | null;
};

export type AttemptStart = {
  /** Desk mode: the trainer starts the attempt for this trainee. Omit with a trainee token. */
  employee_id?: string;
};

/** A drawn question without its answer key */
export type AttemptQuestion = {
  question_key: string;
  type: string;
  /** In the paper language */
  text: string;
  options?: string[];
  marks?: number;
  subtopic?: string | null;
  image_url?: string | null;
  /** A: issue 25-27 media */
  audio_url?: string | null;
  option_images?: (string | null)[];
  option_audio?: (string | null)[];
};

export type AnswerInput = {
  choice?: number[];
  okng?: "OK" | "NG";
  text?: string;
  /** Rises with every save from the device; an older save never overwrites a newer one */
  client_seq: number;
  client_time?: string;
};

export type SavedAnswer = {
  question_key: string;
  client_seq: number;
  saved_at: string;
  server_time: string;
  deadline_at?: string | null;
  remaining_seconds?: number | null;
  /** false when a newer client_seq was already stored */
  applied: boolean;
};

export type AttemptAnswer = {
  question_key: string;
  choice?: number[];
  okng?: "OK" | "NG" | null;
  text?: string | null;
  client_seq?: number;
  /** Evaluator marks (written) or override */
  marks?: number | null;
  override?: boolean;
};

export type Attempt = {
  /** Primary key */
  id: string;
  plant_id: string;
  session_id: string;
  employee_id: string;
  status: "answering" | "submitted";
  /** Server time of start; the per-person clock */
  started_at: string;
  /** started_at + limit; null with no limit */
  deadline_at?: string | null;
  submitted_at?: string | null;
  submit_reason?: "user" | "time_up" | "session_closed" | null;
  server_time: string;
  remaining_seconds?: number | null;
  questions: AttemptQuestion[];
  answers: AttemptAnswer[];
};

export type AttemptSummary = {
  id: string;
  employee_id: string;
  status: "answering" | "submitted";
  started_at?: string;
  deadline_at?: string | null;
  submitted_at?: string | null;
  answered?: number;
  total?: number;
};

export type AttemptSubmitInput = {
  /** time_up = the device clock ran out; the server checks its own clock */
  reason?: "user" | "time_up";
};

export type AttemptReceipt = {
  attempt_id: string;
  status: "submitted";
  submitted_at: string;
  submit_reason?: "user" | "time_up" | "session_closed";
  answered?: number;
  total?: number;
  /** A: issue 42, the last present person submitted, so the test closed by itself */
  session_closed?: boolean;
};

export type AttemptResult = {
  attempt_id: string;
  pct?: number | null;
  pass?: boolean | null;
  /** Written answers still to mark */
  pending_marks: number;
  subs?: Record<string, number>;
  groups?: {
    name?: string;
    pct?: number;
    ok?: boolean;
  }[];
  sub_fails?: string[];
  marks_got?: number | null;
  marks_total?: number | null;
};

export type MarksInput = {
  /** null removes the evaluator's marks (back to the app's marks) */
  marks: number | null;
};

export type SignInCodesRequest = {
  /** Only these people (a tablet that lost its sign-in); all people of the session when left out */
  employee_ids?: string[];
};

export type SignInCode = {
  employee_id: string;
  emp_no: string;
  name: string;
  code: string;
  expires_at: string;
};

export type SignInCodes = {
  data: SignInCode[];
  server_time: string;
};

export type JoinCode = {
  join_url: string;
  qr_token: string;
  expires_at: string;
};

export type RequestStep = {
  seq: number;
  role_code: RoleCode;
  action: "Review" | "Check" | "Approve" | "Inform";
  name?: string | null;
  status: "waiting" | "pending" | "approved" | "sent-back";
  by_id?: string | null;
  at?: string | null;
  note?: string | null;
  people?: string[];
  signed?: string[];
  signed_roles?: RoleCode[];
  with_roles?: RoleCode[];
  due_at?: string | null;
  escalated?: boolean;
};

export type Comment = {
  id: string;
  by: string;
  at: string;
  text: string;
};

export type CommentInput = {
  text: string;
};

export type ApprovalRequest = {
  /** Primary key */
  id: string;
  plant_id: string;
  kind: "training" | "pathway" | "paper" | "workflow" | "batch" | "employee" | "pathway_delete" | "assessment" | "area" | "level";
  shop_id: string;
  parts: ApprovalPart[];
  title: string;
  version?: string;
  /** Frontend route to open */
  link?: string;
  submitted_by: string;
  submitted_at: string;
  note?: string;
  diff?: DiffRow[];
  steps: RequestStep[];
  status: "pending" | "approved" | "sent-back" | "withdrawn";
  comments?: Comment[];
  inform_role_codes?: RoleCode[];
  /** The caller may act on the current step */
  can_act?: boolean;
};

export type WorkflowStep = {
  step_key: string;
  action: "Make" | "Review" | "Approve" | "Inform";
  role_code: RoleCode;
  people?: string[];
  name?: string | null;
  sign?: "any" | "all" | "n";
  n?: number | null;
  skip_self?: boolean;
  due?: Due | null;
  only_if?: string[];
  with_roles?: {
    role_code?: RoleCode;
    people?: string[];
  }[];
};

export type WorkflowInput = {
  /** Null or left out = a plant-wide workflow */
  shop_id?: string | null;
  name: string;
  use: "pathway" | "configuration" | "content" | "paper" | "batch" | "employee" | "pathway_delete" | "stage";
  steps: WorkflowStep[];
  default_for?: {
    heads?: string[];
    methods?: string[];
  } | null;
  back_to?: "sender" | "previous";
  due?: Due | null;
  skip_self?: boolean;
};

export type Workflow = {
  /** Primary key */
  id: string;
  plant_id: string;
  workflow_key?: string;
  /** Null = plant-wide */
  shop_id: string | null;
  name: string;
  use: "pathway" | "configuration" | "content" | "paper" | "batch" | "employee" | "pathway_delete" | "stage";
  steps: WorkflowStep[];
  default_for?: Record<string, unknown> | null;
  back_to?: "sender" | "previous" | null;
  due?: Due | null;
  skip_self?: boolean;
  version?: number;
  history?: VersionEntry[];
  issues?: string[];
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type WorkflowSetup = {
  shop_id?: string;
  done: boolean;
  on: {
    pathway?: boolean;
    configuration?: boolean;
    content?: boolean;
    paper?: boolean;
    batch?: boolean;
    employee?: boolean;
    pathway_delete?: boolean;
    stage?: boolean;
  };
};

export type Lead = {
  n: number;
  unit: "days" | "weeks" | "months";
};

export type RefresherFlow = {
  shop_id?: string;
  check: {
    role_code: RoleCode;
    people?: string[];
    before: Lead;
    wait?: Lead | null;
  };
  batch: {
    role_code: RoleCode;
    people?: string[];
    wait?: Lead | null;
  };
  issues?: string[];
};

export type RefresherTask = {
  /** Primary key */
  id: string;
  plant_id?: string;
  shop_id: string;
  step: "review" | "batch" | "missing";
  training_id: string;
  group_key?: string | null;
  name?: string;
  due_on?: string;
  at?: string;
  auto_on?: string | null;
  people?: string[];
  status: "open" | "done" | "auto";
  closed_on?: string | null;
  made?: string | null;
  ask_role_code?: RoleCode | null;
};

export type Seat = {
  /** Primary key */
  id: string;
  plant_id: string;
  shop_id: string;
  group_code: "A" | "B";
  code: string;
  kind: "station" | "cover";
  label?: string;
  employee_id?: string | null;
  seat_key?: string;
  station_id?: string | null;
};

export type OccupantInput = {
  employee_id: string;
  how?: "allocated" | "auto" | "ojt";
};

export type SeatAllocationInput = {
  items: {
    seat_id: string;
    employee_id: string;
  }[];
};

export type AllocationProposal = {
  group_code: "A" | "B";
  items: {
    seat_id?: string;
    employee_id?: string;
    rank?: number;
    why?: string;
  }[];
  unfilled_seat_ids?: string[];
  left?: { seat_id: string; step: "ojt" | "maru" | "nomentor"; employee_id?: string | null; station_code: string; reason?: string | null }[];
};

export type EmployeeSkill = {
  employee_id: string;
  station_code: string;
  level: number;
  source?: string;
};

export type LevelEvent = {
  /** Primary key */
  id: string;
  plant_id?: string;
  at: string;
  by?: string;
  employee_id: string;
  station_code: string;
  from_level: number;
  to_level: number;
  source: "import" | "ojt" | "l4-test" | "manual" | "expiry" | "deskill";
  ref?: string | null;
  note?: string | null;
};

export type AllocEvent = {
  /** Primary key */
  id: string;
  plant_id?: string;
  at: string;
  by?: string;
  employee_id: string;
  seat_id: string;
  station_code?: string;
  group_code?: "A" | "B";
  how: "allocated" | "auto" | "ojt" | "freed";
};

export type Placement = {
  /** Primary key */
  id: string;
  plant_id?: string;
  employee_id: string;
  station_code: string;
  group_code?: "A" | "B";
  mentor_id: string;
  started_at?: string;
  batch_id?: string | null;
  status: "ojt" | "passed" | "stopped";
  ended_at?: string | null;
  note?: string | null;
};

export type PlacementCreate = {
  seat_id: string;
  employee_id: string;
  station_code?: string;
};

export type StopInput = {
  note?: string;
};

export type LevelChangeRequestInput = {
  employee_id: string;
  station_code: string;
  to_level: number;
  reason: string;
};

export type ImportCheck = {
  check_key: string;
  level: "ok" | "warn" | "bad";
  text: string;
};

export type StationImport = {
  /** Primary key */
  id: string;
  plant_id?: string;
  shop_id: string;
  status: "parsed" | "applied" | "failed";
  files?: string[];
  checks: ImportCheck[];
  diff?: {
    added?: StationInput[];
    changed?: StationInput[];
    retired_codes?: string[];
  };
  counts?: Record<string, unknown>;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
};

export type StationImportApply = {
  /** Warnings the user ticked as accepted */
  accept_check_keys?: string[];
};

export type StationGap = {
  station_code: string;
  group_code: "A" | "B";
  skilled?: number;
  l4?: number;
  trainee?: string | null;
  cover_min?: number;
  issues?: string[];
  seat_id?: string;
  label?: string;
  kinds?: string[];
  steps?: string[];
  employee_id?: string | null;
};

export type StationLead = {
  shop_id?: string;
  /** offline rows come only with include_offline=true */
  kind: "line" | "role" | "offline";
  group_code?: string | null;
  staff_no?: string | null;
  code: string;
  employee_id?: string | null;
  name?: string;
};

export type SeatPlanConfirmation = {
  shop_id: string;
  confirmed_at: string;
  confirmed_by?: string;
};

export type Notice = {
  /** Primary key */
  id: string;
  plant_id?: string;
  shop_id: string;
  kind: "info" | "paper";
  title: string;
  sub?: string | null;
  link: string;
  at: string;
  by?: string | null;
  paper_key?: string | null;
  read: boolean;
};

export type ReadReceiptInput = {
  notice_ids: string[];
};

export type Activity = {
  /** Primary key */
  id: string;
  plant_id?: string;
  shop_id: string;
  at: string;
  by: string;
  verb: string;
  what: string;
  link?: string | null;
};

/** hr-sync = pull HR joiners; approval-deadlines = remind/escalate/auto on late approval steps; batch-deadlines = the same for result approvals; refresher-run = move refresher workflows on; level-sync = write level events of passed OJT/L4 batches */
export type JobName = "hr-sync" | "approval-deadlines" | "batch-deadlines" | "refresher-run" | "level-sync";

export type JobStatus = {
  job: JobName;
  last_run_at?: string | null;
  last_result?: string | null;
  /** hr-sync: joiners waiting in HR */
  pending?: number | null;
  schedule?: string;
};

export type JobRun = {
  run_id: string;
  job: JobName;
  status: "queued" | "running" | "done" | "failed";
  started_at?: string | null;
  finished_at?: string | null;
  summary?: string | null;
};

export type JobRunInput = {
  shop_id?: string;
};

export type PhotoUpload = {
  /** JPEG or PNG, max 2 MB */
  file: Blob;
};

export type MaterialUpload = {
  /** PPT, PPTX or PDF, max 50 MB */
  file: Blob;
  note?: string;
};

export type FileUpload = {
  files: Blob[];
  phase?: "pre" | "test";
};

// A: exam check-in (issue 42)
export type TestState = "not_joined" | "waiting" | "present" | "answering" | "submitted" | "scored" | "to_mark" | "not_submitted" | "absent";
export type CheckInInput = { code?: string; session_id?: string; emp_no?: string };
export type CheckIn = {
  session_id: string;
  employee_id: string;
  emp_no: string;
  name: string;
  title: string;
  evaluator_name?: string | null;
  joined_at?: string | null;
  present: boolean;
  state: "waiting" | "ready" | "answering" | "submitted" | "closed";
  attempt_id?: string | null;
  limit_min?: number | null;
  share_mode: "devices" | "desk" | "paper" | "screen";
  server_time: string;
};
export type RosterRow = {
  employee_id: string;
  emp_no: string;
  name: string;
  state: "not_joined" | "waiting" | "present" | "answering" | "submitted";
  joined_at?: string | null;
  present: boolean;
  attempt_id?: string | null;
  answered: number;
  total: number;
  started_at?: string | null;
  deadline_at?: string | null;
  submitted_at?: string | null;
};
export type Roster = {
  session: ExamSession;
  counts: { members: number; joined: number; present: number; answering: number; submitted: number };
  rows: RosterRow[];
};
export type AttendanceInput = { present: string[] };
// end A: exam check-in

// C: HR check list (issues 31, 32)
export type HrReview = { id: string; plant_id: string; shop_id?: string | null; kind: "status" | "shop" | "category" | "match" | "id_change"; emp_no: string; employee_id?: string | null; candidate_ids: string[]; row: Record<string, unknown>; reason: string; status: "open" | "resolved" | "ignored"; created_at?: string | null; resolved_at?: string | null };
export type HrReviewResolve = { action: "match" | "new" | "ignore"; employee_id?: string; shop_id?: string; category_id?: string; shift?: "A" | "B" | "C" };
