"""Offline check of docs/api/openapi.yaml (no third-party packages; this PC has no PyYAML or Redocly).

1. Parses the YAML with a strict parser for the block-style subset the spec uses (block maps and lists,
   double-quoted or plain scalars, |- literals, one-line flow lists and flow maps). Anything outside that
   subset, a tab, a duplicate key or an ambiguous plain scalar is an error, so the file stays plain YAML 1.2.
2. Checks the contract rules from docs/build/wave1-brief.md and the W1-B brief: $refs resolve, unique
   operationIds, path parameters declared, x-roles on every secured operation, plant_id scoping, cursor
   pagination on lists, problem+json errors, Idempotency-Key on exam answer save and submit, /healthz and /readyz.
3. Checks that every `METHOD /path` named in action-to-endpoint.md and exam-flow.md exists in the spec.

Usage: python check_openapi.py [--compare spec.json]
CI should also run a full linter (e.g. redocly lint) once one is available offline.
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


class YamlError(Exception):
    pass


# ---------------------------------------------------------------- strict YAML-subset parser
KEY_RE = re.compile(r'^("(?:[^"\\]|\\.)*"|[A-Za-z_$][A-Za-z0-9_\-$./]*):(?: (.*)|)$')
PLAIN_BAD_START = set("@*&!%|>'`?,#[]{}\"")
RESERVED_PLAIN = {"yes", "no", "on", "off", "y", "n", "~"}


def scalar(tok, ln):
    tok = tok.strip()
    if tok.startswith('"'):
        try:
            val, end = json.JSONDecoder().raw_decode(tok)
        except ValueError as e:
            raise YamlError(f"line {ln}: bad quoted string {tok!r}: {e}")
        if tok[end:].strip():
            raise YamlError(f"line {ln}: text after quoted string: {tok!r}")
        return val
    if tok == "null":
        return None
    if tok == "true":
        return True
    if tok == "false":
        return False
    if re.fullmatch(r"-?[0-9]+", tok):
        return int(tok)
    if re.fullmatch(r"-?[0-9]+\.[0-9]+", tok):
        return float(tok)
    if not tok or tok[0] in PLAIN_BAD_START or tok.startswith("- ") or ": " in tok or " #" in tok or tok.endswith(":"):
        raise YamlError(f"line {ln}: plain scalar needs quotes: {tok!r}")
    if tok.lower() in RESERVED_PLAIN:
        raise YamlError(f"line {ln}: YAML 1.1 boolean-like plain scalar must be quoted: {tok!r}")
    return tok


def split_flow(s, ln):
    parts, cur, q, esc = [], "", False, False
    for ch in s:
        if q:
            cur += ch
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                q = False
        elif ch == '"':
            q = True
            cur += ch
        elif ch == ",":
            parts.append(cur)
            cur = ""
        elif ch in "[]{}":
            raise YamlError(f"line {ln}: nested flow collections are outside the subset")
        else:
            cur += ch
    if q:
        raise YamlError(f"line {ln}: unclosed quote in flow collection")
    if cur.strip():
        parts.append(cur)
    return [p.strip() for p in parts]


def inline(v, ln):
    v = v.strip()
    if v == "[]":
        return []
    if v == "{}":
        return {}
    if v.startswith("["):
        if not v.endswith("]"):
            raise YamlError(f"line {ln}: flow list must end on the same line")
        return [scalar(p, ln) for p in split_flow(v[1:-1], ln)]
    if v.startswith("{"):
        if not v.endswith("}"):
            raise YamlError(f"line {ln}: flow map must end on the same line")
        out = {}
        for p in split_flow(v[1:-1], ln):
            m = KEY_RE.match(p.replace(": ", ":\x00", 1).replace("\x00", " "))
            if not m or m.group(2) is None:
                raise YamlError(f"line {ln}: bad flow map entry {p!r}")
            k = json.loads(m.group(1)) if m.group(1).startswith('"') else m.group(1)
            if k in out:
                raise YamlError(f"line {ln}: duplicate key {k!r}")
            out[k] = scalar(m.group(2), ln)
        return out
    return scalar(v, ln)


class Parser:
    def __init__(self, text):
        if "\t" in text:
            raise YamlError(f"line {text[:text.index(chr(9))].count(chr(10)) + 1}: tab character")
        self.raw = text.split("\n")
        self.lines = []  # (indent, content, lineno) of non-blank, non-comment lines
        self.n = 0

    def run(self):
        self.pos = 0
        self.next_lines()
        if not self.lines:
            raise YamlError("empty document")
        val = self.block(self.lines[0][0])
        if self.pos < len(self.lines):
            ind, c, ln = self.lines[self.pos]
            raise YamlError(f"line {ln}: unexpected indentation")
        return val

    def next_lines(self):
        for i, s in enumerate(self.raw, 1):
            if not s.strip() or s.lstrip().startswith("#"):
                continue
            self.lines.append((len(s) - len(s.lstrip(" ")), s.strip(), i))

    def peek(self):
        return self.lines[self.pos] if self.pos < len(self.lines) else None

    def block(self, indent):
        ind, c, ln = self.peek()
        if ind != indent:
            raise YamlError(f"line {ln}: expected indent {indent}, got {ind}")
        if c == "-" or c.startswith("- "):
            return self.seq(indent)
        return self.mapping(indent)

    def literal(self, start_ln, indent, keep):
        body, i = [], start_ln  # raw index of the line after the key (1-based start_ln = key line)
        while i < len(self.raw):
            s = self.raw[i]
            if s.strip() and len(s) - len(s.lstrip(" ")) <= indent:
                break
            body.append(s)
            i += 1
        while body and not body[-1].strip():
            body.pop()
        if not body:
            raise YamlError(f"line {start_ln}: empty literal block")
        base = min(len(s) - len(s.lstrip(" ")) for s in body if s.strip())
        text = "\n".join(s[base:] if s.strip() else "" for s in body)
        while self.pos < len(self.lines) and self.lines[self.pos][2] <= i:
            self.pos += 1
        return text + ("\n" if keep else "")

    def mapping(self, indent):
        out = {}
        while True:
            cur = self.peek()
            if cur is None:
                break
            ind, c, ln = cur
            if ind < indent:
                break
            if ind > indent:
                raise YamlError(f"line {ln}: unexpected indentation")
            if c == "-" or c.startswith("- "):
                raise YamlError(f"line {ln}: list item inside a mapping")
            m = KEY_RE.match(c)
            if not m:
                raise YamlError(f"line {ln}: not a 'key: value' line: {c!r}")
            k = json.loads(m.group(1)) if m.group(1).startswith('"') else m.group(1)
            if k.lower() in RESERVED_PLAIN and not m.group(1).startswith('"'):
                raise YamlError(f"line {ln}: key {k!r} must be quoted")
            if k in out:
                raise YamlError(f"line {ln}: duplicate key {k!r}")
            rest = (m.group(2) or "").strip()
            self.pos += 1
            if rest in ("|", "|-"):
                out[k] = self.literal(ln, ind, rest == "|")
            elif rest == "":
                nxt = self.peek()
                if nxt is None or nxt[0] <= ind:
                    raise YamlError(f"line {ln}: key {k!r} has no value")
                out[k] = self.block(nxt[0])
            else:
                out[k] = inline(rest, ln)
        return out

    def seq(self, indent):
        out = []
        while True:
            cur = self.peek()
            if cur is None or cur[0] < indent:
                break
            ind, c, ln = cur
            if ind > indent:
                raise YamlError(f"line {ln}: unexpected indentation")
            if not (c == "-" or c.startswith("- ")):
                break
            rest = c[2:].strip()
            if not rest:
                raise YamlError(f"line {ln}: empty list item")
            if KEY_RE.match(rest):
                self.pos += 1
                out.append(self._item_map(indent, rest, ln))
            else:
                self.pos += 1
                out.append(inline(rest, ln))
        return out

    def _item_map(self, indent, rest, ln):
        # the first entry sits on the "- " line; the rest follow at indent + 2
        self.lines.insert(self.pos, (indent + 2, rest, ln))
        return self.mapping(indent + 2)


def load(text):
    return Parser(text).run()


# ---------------------------------------------------------------- contract checks
ROLE_CODES = {"central", "pctl", "vic", "sadmin", "hr", "emr", "cc", "ct", "sic", "lic", "sup", "mgr", "qic", "qaqs",
              "safety", "dpm", "tm", "idtr", "self"}
PSEUDO = {"@any", "@step_holder", "@evaluator", "@gate_decider", "@platform_admin"}
METHODS = {"get", "put", "post", "patch", "delete"}
UNSCOPED = {"/healthz", "/readyz", "/me", "/plants"}


def walk(x, fn, path=""):
    fn(x, path)
    if isinstance(x, dict):
        for k, v in x.items():
            walk(v, fn, f"{path}/{k}")
    elif isinstance(x, list):
        for i, v in enumerate(x):
            walk(v, fn, f"{path}/{i}")


def resolve(spec, r):
    node = spec
    for part in r[2:].split("/"):
        part = part.replace("~1", "/").replace("~0", "~")
        if not isinstance(node, dict) or part not in node:
            return None
        node = node[part]
    return node


def check(spec):
    errs = []
    e = errs.append
    if spec.get("openapi") != "3.1.0":
        e("openapi must be 3.1.0")
    for k in ("title", "version"):
        if not spec.get("info", {}).get(k):
            e(f"info.{k} missing")
    if spec.get("servers", [{}])[0].get("url") != "/api/v1":
        e("first server must be /api/v1")
    schemes = spec.get("components", {}).get("securitySchemes", {})
    if schemes.get("bearerAuth", {}).get("scheme") != "bearer" or schemes["bearerAuth"].get("bearerFormat") != "JWT":
        e("bearerAuth must be an http bearer JWT scheme")

    def refcheck(x, p):
        if isinstance(x, dict) and "$ref" in x:
            r = x["$ref"]
            if not r.startswith("#/") or resolve(spec, r) is None:
                e(f"{p}: $ref does not resolve: {r}")
    walk(spec, refcheck)

    ops, opids = [], {}
    for path, item in spec["paths"].items():
        if not path.startswith("/"):
            e(f"path must start with /: {path}")
        if path not in UNSCOPED and not path.startswith(("/auth/", "/admin/", "/plants/{plant_id}/")):
            e(f"{path}: domain path must start with /plants/{{plant_id}}/")
        names = re.findall(r"{(\w+)}", path)
        base_params = item.get("parameters", [])
        for m, o in item.items():
            if m not in METHODS:
                continue
            ops.append((m, path, o))
            oid = o.get("operationId")
            if not oid:
                e(f"{m} {path}: operationId missing")
            elif oid in opids:
                e(f"{m} {path}: duplicate operationId {oid}")
            else:
                opids[oid] = (m, path)
            for k in ("tags", "summary", "responses"):
                if k not in o:
                    e(f"{oid}: {k} missing")
            params = [resolve(spec, p["$ref"]) if "$ref" in p else p for p in base_params + o.get("parameters", [])]
            pnames = {p["name"] for p in params if p and p.get("in") == "path"}
            if pnames != set(names):
                e(f"{oid}: path params {sorted(pnames)} do not match template {names}")
            for p in params:
                if p and p.get("in") == "path" and not p.get("required"):
                    e(f"{oid}: path param {p['name']} must be required")
            secured = o.get("security", spec.get("security")) != []
            roles = o.get("x-roles")
            if roles is None:
                e(f"{oid}: x-roles missing")
            elif secured and not roles:
                e(f"{oid}: secured operation with empty x-roles")
            else:
                bad = [r for r in roles if r not in ROLE_CODES | PSEUDO]
                if bad:
                    e(f"{oid}: unknown x-roles {bad}")
            resp = o.get("responses", {})
            if not any(str(c).startswith("2") for c in resp):
                e(f"{oid}: no 2xx response")
            if "default" not in resp:
                e(f"{oid}: default (problem) response missing")
            for c, r in resp.items():
                r = resolve(spec, r["$ref"]) if "$ref" in r else r
                if (str(c)[0] in "45" or c == "default") and "application/problem+json" not in (r or {}).get("content", {}):
                    e(f"{oid}: {c} must be application/problem+json")
                if str(c).startswith("2"):
                    for ct, media in (r or {}).get("content", {}).items():
                        sch = media.get("schema", {})
                        if ct == "application/json" and set(sch.get("properties", {})) == {"data", "page"}:
                            pn = {p.get("name") for p in params if p}
                            if not {"cursor", "limit"} <= pn:
                                e(f"{oid}: paged list without cursor and limit")
            if secured and "401" not in resp:
                e(f"{oid}: secured operation without 401")
    for oid in ("saveAnswer", "submitAttempt"):
        if oid not in opids:
            e(f"{oid} missing")
            continue
        m, p = opids[oid]
        o = spec["paths"][p][m]
        names = {resolve(spec, x["$ref"])["name"] if "$ref" in x else x["name"] for x in o.get("parameters", [])}
        if "Idempotency-Key" not in names:
            e(f"{oid}: Idempotency-Key header missing")
    for hp in ("/healthz", "/readyz"):
        o = spec["paths"].get(hp, {}).get("get")
        if not o or o.get("security") != []:
            e(f"{hp}: must exist as an unauthenticated GET")
    prob = spec["components"]["schemas"].get("Problem", {})
    if not {"type", "title", "status"} <= set(prob.get("required", [])):
        e("Problem schema must require type, title, status (RFC 9457)")
    return errs, ops, opids


ENDPOINT_RE = re.compile(r"`(GET|PUT|POST|PATCH|DELETE) (/[^`\s]*)`")


def doc_refs(spec, names):
    errs, used = [], set()
    for name in names:
        f = HERE / name
        if not f.exists():
            errs.append(f"{name} missing")
            continue
        for ln, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
            for m, p in ENDPOINT_RE.findall(line):
                path = p.split("?")[0]
                if path not in spec["paths"] or m.lower() not in spec["paths"][path]:
                    errs.append(f"{name}:{ln}: {m} {p} is not in openapi.yaml")
                else:
                    used.add((m.lower(), path))
    return errs, used


def main():
    text = (HERE / "openapi.yaml").read_text(encoding="utf-8")
    try:
        spec = load(text)
    except YamlError as ex:
        print(f"YAML ERROR: {ex}")
        return 1
    print(f"YAML parsed: {len(text.splitlines())} lines")
    if "--compare" in sys.argv:
        other = json.loads(Path(sys.argv[sys.argv.index("--compare") + 1]).read_text(encoding="utf-8"))
        print("round trip vs generator output:", "equal" if other == spec else "DIFFERENT")
        if other != spec:
            return 1
    errs, ops, opids = check(spec)
    derrs, used = doc_refs(spec, ["action-to-endpoint.md", "exam-flow.md"])
    unused = sorted(f"{m.upper()} {p}" for m, p, _ in ops if (m, p) not in used)
    print(f"operations: {len(ops)}, schemas: {len(spec['components']['schemas'])}")
    print(f"endpoints named in docs: {len(used)}; operations not named in docs: {len(unused)}")
    for u in unused:
        print("  not named in docs:", u)
    for x in errs + derrs:
        print("ERROR:", x)
    if errs or derrs:
        print(f"FAILED: {len(errs) + len(derrs)} error(s)")
        return 1
    print("OK: all checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
