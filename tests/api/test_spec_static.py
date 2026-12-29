"""Static contract checks on docs/api/openapi.yaml. No server needed; they run in CI next to the W1-B linter.

They pin the conventions the e2e specs and the k6 load test rely on (see docs/test-plan.md, API-S-*), and that
every business rule ported from the sims has an endpoint to call (API-S-20).
"""

from __future__ import annotations

import re
from typing import Any

import pytest

from conftest import SPEC, op_id, operations, resolve
from schema_check import validator_for

OPS = operations()
PUBLIC = {"getHealthz", "getReadyz", "login", "requestEmployeeOtp", "employeeLogin", "refreshToken"}
PUBLIC |= {"adminLogin", "adminRefresh"}  # developer admin page: the refresh token is the credential


def param_names(op: dict[str, Any], shared: list[dict[str, Any]]) -> set[str]:
    names = set()
    for p in shared + op.get("parameters", []):
        names.add(p["$ref"].rsplit("/", 1)[-1] if "$ref" in p else p.get("name", ""))
    return names


def all_refs(node: Any) -> list[str]:
    if isinstance(node, dict):
        found = [node["$ref"]] if isinstance(node.get("$ref"), str) else []
        return found + [r for v in node.values() for r in all_refs(v)]
    if isinstance(node, list):
        return [r for v in node for r in all_refs(v)]
    return []


def test_api_s01_openapi_31(spec: dict[str, Any]) -> None:
    assert str(spec["openapi"]).startswith("3.1.")


def test_api_s02_operation_ids_unique(spec: dict[str, Any]) -> None:
    ids = [op.get("operationId") for _, _, op, _ in OPS]
    assert all(ids), "every operation has an operationId"
    dupes = sorted({i for i in ids if ids.count(i) > 1})
    assert dupes == []


def test_api_s03_every_ref_resolves(spec: dict[str, Any]) -> None:
    broken = []
    for ref in sorted(set(all_refs(spec))):
        try:
            resolve({"$ref": ref})
        except (KeyError, TypeError):
            broken.append(ref)
    assert broken == []


def test_api_s04_component_schemas_are_valid_json_schema(spec: dict[str, Any]) -> None:
    bad = []
    for name, schema in spec.get("components", {}).get("schemas", {}).items():
        try:
            validator_for(spec, schema).check_schema(schema)
        except Exception as exc:  # noqa: BLE001 - report every bad schema by name
            bad.append(f"{name}: {exc}")
    assert bad == []


@pytest.mark.parametrize("entry", OPS, ids=op_id)
def test_api_s05_every_operation_declares_roles(entry: tuple[str, str, dict[str, Any], list[Any]]) -> None:
    _, _, op, _ = entry
    assert isinstance(op.get("x-roles"), list), "x-roles lists who may call it (empty only for public endpoints)"
    if op["operationId"] not in PUBLIC:
        assert op["x-roles"], "a signed-in endpoint names at least one role"


@pytest.mark.parametrize("entry", OPS, ids=op_id)
def test_api_s06_auth_is_on_unless_public(entry: tuple[str, str, dict[str, Any], list[Any]]) -> None:
    _, _, op, _ = entry
    if op["operationId"] in PUBLIC:
        assert op.get("security") == [], "public endpoints say so explicitly"
    else:
        assert op.get("security") != [], "only the public set may switch auth off"
        assert "401" in op["responses"], "signed-in endpoints document 401"


@pytest.mark.parametrize("entry", [e for e in OPS if e[1].startswith("/plants/{plant_id}")], ids=op_id)
def test_api_s07_plant_scoped_paths_take_plant_id_and_403(entry: tuple[str, str, dict[str, Any], list[Any]]) -> None:
    _, _, op, shared = entry
    assert "PlantId" in param_names(op, shared)
    assert "403" in op["responses"], "a plant not in the token gives 403"


def test_api_s08_errors_are_problem_json(spec: dict[str, Any]) -> None:
    for name, resp in spec["components"]["responses"].items():
        assert list(resp.get("content", {})) == ["application/problem+json"], name


@pytest.mark.parametrize("entry", [e for e in OPS if e[0] == "get"], ids=op_id)
def test_api_s09_collections_are_cursor_paged(entry: tuple[str, str, dict[str, Any], list[Any]]) -> None:
    _, _, op, shared = entry
    schema = op["responses"].get("200", {}).get("content", {}).get("application/json", {}).get("schema", {})
    if {"data", "page"} <= set(schema.get("required", [])):
        assert {"Cursor", "Limit"} <= param_names(op, shared)


@pytest.mark.parametrize(
    "operation_id", ["saveTrainingDraft", "savePathwayDraft", "savePaperDraft", "saveAssessmentDraft"]
)
def test_api_s10_draft_writes_need_if_match_and_412(operation_id: str) -> None:
    op, shared = next((o, s) for _, _, o, s in OPS if o["operationId"] == operation_id)
    assert "IfMatch" in param_names(op, shared)
    assert "412" in op["responses"]


@pytest.mark.parametrize("operation_id", ["saveAnswer", "submitAttempt"])
def test_api_s11_exam_writes_are_idempotent(operation_id: str) -> None:
    op, shared = next((o, s) for _, _, o, s in OPS if o["operationId"] == operation_id)
    assert "IdempotencyKey" in param_names(op, shared)
    assert "409" in op["responses"], "time up / submitted / session closed"


@pytest.mark.parametrize("operation_id", ["login", "requestEmployeeOtp", "employeeLogin"])
def test_api_s12_login_endpoints_are_rate_limited(operation_id: str) -> None:
    op = next(o for _, _, o, _ in OPS if o["operationId"] == operation_id)
    assert "429" in op["responses"]


def test_api_s13_exam_questions_carry_no_answer_key(spec: dict[str, Any]) -> None:
    props = spec["components"]["schemas"]["AttemptQuestion"].get("properties", {})
    leaked = sorted(k for k in props if re.search(r"correct|answer_key|right|okng_expected", k))
    assert leaked == []


def test_api_s14_every_2xx_json_response_has_a_schema(spec: dict[str, Any]) -> None:
    missing = []
    for _, _, op, _ in OPS:
        for status, resp in op["responses"].items():
            if status.startswith("2") and "content" in resp:
                if not any("schema" in media for media in resp["content"].values()):
                    missing.append(f"{op['operationId']} {status}")
    assert missing == []


# API-S-20: each business rule family the e2e specs port from the sims has endpoints to drive it over HTTP.
RULE_ENDPOINTS = {
    "MP setup: trainings, sub-topics, rules, workflow, submit": [
        "createTraining",
        "saveTrainingDraft",
        "setTrainingWorkflow",
        "submitTrainings",
        "discardTrainingDraft",
    ],
    "MP refresher made with its training": ["createRefresherTraining", "syncRefresherTraining"],
    "MP pathway, stages, calendar, submit": ["createPathway", "savePathwayDraft", "submitPathway"],
    "MP papers and their checks": ["startPaper", "savePaperDraft", "submitPapers", "requestPaper"],
    "MP people and approval of a new employee": ["createEmployee", "listEmployees", "getEmployeeStanding"],
    "MP batch, pre-test, test, attendance, score": [
        "createBatch",
        "setDeliveredTopics",
        "openBatchSession",
        "saveBatchTest",
        "setManualScore",
        "setCheck",
        "importBatchScores",
    ],
    "MP result approval and re-training": [
        "sendBatchResults",
        "approveBatchResults",
        "listRetrainDue",
        "formRetrainBatch",
        "decideTrainee",
    ],
    "WF approvals: sign, send back, gates, pathway delete": [
        "approveRequest",
        "sendBackRequest",
        "listGateQueue",
        "approveGate",
        "deletePathway",
        "saveWorkflow",
    ],
    "Exam on tablets": ["employeeLogin", "startAttempt", "saveAnswer", "getAttempt", "submitAttempt", "getJoinCode"],
    "ST seats and allocation": [
        "listSeats",
        "allocateSeat",
        "freeSeat",
        "proposeSeatAllocations",
        "applySeatAllocations",
        "listStationGaps",
    ],
    "ST OJT, levels, area master, files": [
        "startOjt",
        "requestLevelChange",
        "listLevelEvents",
        "requestStationChange",
        "uploadStationFiles",
        "applyStationImport",
    ],
    "AS assessments": [
        "createAssessment",
        "publishAssessment",
        "startAssessmentRun",
        "setAssessmentScore",
        "sendAssessmentResults",
    ],
}


@pytest.mark.parametrize("family", sorted(RULE_ENDPOINTS))
def test_api_s20_rule_families_have_endpoints(family: str) -> None:
    have = {op["operationId"] for _, _, op, _ in OPS}
    assert sorted(set(RULE_ENDPOINTS[family]) - have) == []


def test_spec_loaded() -> None:
    assert SPEC is not None
