"""Validates a JSON body against a schema from the OpenAPI document (JSON Schema 2020-12, as OpenAPI 3.1 uses)."""

from __future__ import annotations

from typing import Any

from jsonschema import Draft202012Validator


def validator_for(spec: dict[str, Any], schema: dict[str, Any]) -> Draft202012Validator:
    # Local refs (#/components/schemas/X) resolve against this wrapper, which carries the spec's components.
    root = {**schema, "components": spec.get("components", {})}
    return Draft202012Validator(root)


def errors_for(spec: dict[str, Any], schema: dict[str, Any], body: Any) -> list[str]:
    return [
        f"{'/'.join(map(str, e.absolute_path)) or '<root>'}: {e.message}"
        for e in validator_for(spec, schema).iter_errors(body)
    ]


def response_schema(spec: dict[str, Any], operation: dict[str, Any], status: str) -> dict[str, Any] | None:
    """Schema of one response of an operation (JSON or problem+json), following a $ref'd response."""
    responses = operation.get("responses", {})
    resp = responses.get(status) or responses.get("default")
    if resp is None:
        return None
    if "$ref" in resp:
        target: Any = spec
        for part in resp["$ref"].lstrip("#/").split("/"):
            target = target[part]
        resp = target
    content = resp.get("content", {})
    for media in ("application/json", "application/problem+json"):
        if media in content and "schema" in content[media]:
            schema = content[media]["schema"]
            return schema if isinstance(schema, dict) else None
    return None
