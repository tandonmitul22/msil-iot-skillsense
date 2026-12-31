"""Screens and functions a role can be given (the admin Roles screen).

A role holds caps "scr:<screen>" (the screen shows in the menu) and "fn:<function>" (the actions inside it).
A function works only when its screen is on too. Each function lists the API operations it opens
(operation_id, or the route function name where a route has none). The gate (org/gate.py) checks them.

There are no starter roles: the admin makes every role and sets its switches. Approvals are not here:
workflows decide who approves.
"""

from __future__ import annotations

from dataclasses import dataclass

SCREENS: tuple[tuple[str, str], ...] = (
    ("trainings", "Trainings"),
    ("pathways", "Pathways"),
    ("papers", "Papers"),
    ("workflows", "Workflows"),
    ("stations", "Stations"),
    ("masters", "Masters"),
    ("evaluator", "Evaluator"),
    ("overview", "Overview"),
    ("employees", "Employees"),
)
SCREEN_LABEL = dict(SCREENS)

# Feature flag (30 Dec): Enterprise trainings are hidden for now. The code stays; set True to bring the
# "Enterprise trainings" switch back on the admin Roles screen. Frontend twin: frontend\src\features.ts.
ENTERPRISE_ON = False


@dataclass(frozen=True)
class Function:
    key: str
    screen: str
    label: str
    ops: tuple[str, ...]
    defer: bool = False  # the batch's or run's named evaluator may still do it (checked later in the service)
    hidden: bool = False  # left out of the admin Roles screen (the switch still exists and is checked)


FUNCTIONS: tuple[Function, ...] = (
    Function("trainings.create", "trainings", "Create", ("createTraining",)),
    Function(
        "trainings.edit",
        "trainings",
        "Edit and send for review",
        (
            "saveTrainingDraft",
            "discardTrainingDraft",
            "restoreTrainingVersion",
            "submitTrainings",
            "setTrainingCategory",
            "dismissSuggestion",
            "syncRefresherTraining",
            "setMainHeads",
            "removeMainHead",
        ),
    ),
    Function("trainings.close", "trainings", "Close", ("closeTraining",)),
    Function("trainings.material", "trainings", "Upload material", ("uploadMaterial",)),
    Function("trainings.workflow", "trainings", "Set workflow", ("setTrainingWorkflow",)),
    Function("trainings.refresher", "trainings", "Refresher trainings", ("createRefresherTraining",), defer=True),
    # No route of its own: create / edit / close / delete of a training with enterprise=true checks it
    # (trainings\service.py). A holder's Enterprise changes go live at once, with no workflow.
    Function("trainings.enterprise", "trainings", "Enterprise trainings", (), hidden=not ENTERPRISE_ON),
    Function(
        "pathways.edit",
        "pathways",
        "Create, edit and send for review",
        (
            "createPathway",
            "savePathwayDraft",
            "discardPathwayDraft",
            "restorePathwayVersion",
            "submitPathway",
            "placePathway",
            "previewPathwayCopy",
            "copyPathway",
        ),
    ),
    Function("pathways.order", "pathways", "Change order", ("changePathwaySequence",)),
    Function("pathways.assign", "pathways", "Assign to people", ("assignPathway", "rekeyPathway")),
    Function(
        "pathways.groups", "pathways", "Groups", ("createPathwayGroup", "renamePathwayGroup", "deletePathwayGroup")
    ),
    Function("pathways.delete", "pathways", "Delete", ("deletePathway",)),
    Function("papers.open", "papers", "Open papers", ("getPaper", "listPaperVersions")),
    Function(
        "papers.write",
        "papers",
        "Write and send for review",
        ("startPaper", "savePaperDraft", "discardPaperDraft", "submitPapers", "uploadPaperMedia"),
    ),
    Function("papers.restore", "papers", "Restore old version", ("restorePaperVersion",)),
    Function(
        "workflows.edit",
        "workflows",
        "Create and edit",
        ("createWorkflow", "saveWorkflow", "ensureShopWorkflow", "setWorkflowSetup"),
    ),
    Function("workflows.delete", "workflows", "Delete", ("deleteWorkflow",)),
    Function("workflows.refresher", "workflows", "Refresher rules", ("setRefresherFlow", "deleteRefresherFlow")),
    Function(
        "stations.seats",
        "stations",
        "Allocate seats",
        ("allocateSeat", "freeSeat", "applySeatAllocations", "proposeSeatAllocations", "confirmSeatPlan"),
    ),
    Function("stations.ojt", "stations", "Start or stop OJT", ("startOjt", "stopPlacement")),
    Function("stations.level", "stations", "Ask for a level change", ("requestLevelChange",)),
    Function(
        "stations.files",
        "stations",
        "Upload station files",
        ("requestStationChange", "uploadStationFiles", "getStationImport", "applyStationImport"),
    ),
    Function(
        "masters.categories", "masters", "Employee categories", ("createCategory", "updateCategory", "deleteCategory")
    ),
    Function(
        "masters.lists",
        "masters",
        "Levels, badges and triggers",
        (
            "createOutcome",
            "updateOutcome",
            "deleteOutcome",
            "createTriggerEvent",
            "updateTriggerEvent",
            "deleteTriggerEvent",
            "setWisSteps",
        ),
    ),
    Function("masters.give", "masters", "Give roles to people", ("addUserRole", "removeUserRole")),
    Function(
        "evaluator.setup",
        "evaluator",
        "Set up assessments",
        ("createAssessment", "saveAssessmentDraft", "discardAssessmentDraft", "publishAssessment"),
    ),
    Function(
        "evaluator.batch",
        "evaluator",
        "Create and plan batches",
        (
            "create_batch",
            "update_batch",
            "add_members",
            "update_member",
            "remove_member",
            "move_absentees",
            "set_plan",
            "set_tests",
            "change_status",
            "request_start",
            "form_retrain",
        ),
        defer=True,
    ),
    Function(
        "evaluator.scores",
        "evaluator",
        "Attendance and scores",
        (
            "save_test",
            "set_manual_score",
            "set_manual_subtopic",
            "set_check",
            "import_scores",
            "retest",
            "set_delivered",
            "order_second_test",
            "startAssessmentRun",
            "setAssessmentScore",
            "reopenAssessmentScore",
            "finishAssessmentTest",
            "open_batch_session",
            "open_assessment_session",
            "close_session",
            "join_code",
            "list_attempts",
            "issue_sign_in_codes",
            "set_marks",
            "exam_roster",
            "set_exam_attendance",
            "start_exam_session",
        ),
        defer=True,
    ),
    Function("evaluator.results", "evaluator", "Send results", ("send_results", "sendAssessmentResults"), defer=True),
    Function("evaluator.cancel", "evaluator", "Cancel or delete batches", ("cancel_batch", "delete_batch"), defer=True),
    Function("employees.add", "employees", "Add", ("createEmployee", "createIntakeBatch")),
    Function(
        "employees.edit",
        "employees",
        "Edit",
        ("updateEmployee", "setEmployeeOverrides", "setEmployeePhoto", "listHrReviews", "resolveHrReview"),
    ),
    Function("employees.remove", "employees", "Remove or move", ("removeEmployees", "moveEmployees")),
    Function("employees.retrain", "employees", "Mark for retraining", ("markRetrain",)),
    Function("employees.upload", "employees", "Upload Excel", ("importEmployees",)),
    Function("other.jobs", "", "Run data jobs (HR sync)", ("runJob",)),
)

BY_KEY = {f.key: f for f in FUNCTIONS}
BY_OP = {op: f for f in FUNCTIONS for op in f.ops}


# Every role set up with switches holds this mark. A role without it (old data) keeps the old role-code rules.
SET_MARK = "fn:_set"


def fn_cap(key: str) -> str:
    return f"fn:{key}"


def screen_cap(screen: str) -> str:
    return f"scr:{screen}"


def is_switch(cap: str) -> bool:
    return cap.startswith(("fn:", "scr:"))


def allowed(caps: set[str], f: Function) -> bool:
    """On when the function is on and its screen is on (functions with no screen need only themselves)."""
    return fn_cap(f.key) in caps and (not f.screen or screen_cap(f.screen) in caps)
