"""xo-app: for an application that plugs into XO (ADR 0093, 0094, C9), in Python 3.9 or later, the standard library only.

1. Describe the application: publish an ``xo.application/1`` manifest at ``<your API address>/.well-known/xo-application.json``.
   ``check_manifest`` says, before XO does, what XO would refuse: each operation names one of XO's capability contracts or one the
   manifest defines itself (``"capability": "own:<name>"``), a read is a GET and a change is not, every required input is sent,
   money has its limits, and the application's own contracts keep XO's rules (a change says how XO checks it happened, never moves
   money, and names only contracts that exist). XO checks the same again when the application is attached; nothing here is trusted.
2. Use XO: ``XoAppClient`` calls XO's app-facing API (``/apps/v1``) with the key XO gave the application when a manager attached it.

The contracts checked against are XO's own, bundled as ``catalogue.json`` (generated from XO's capability registry; a test in XO
fails when it differs). The same checks and cases exist in the TypeScript, Java and Go SDKs.
"""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.request
from importlib import resources
from typing import Any, Dict, List, Mapping, Optional, Sequence

__all__ = [
    "MANIFEST_PATH",
    "MANIFEST_FORMAT",
    "catalogue",
    "application_slug",
    "own_contract_id",
    "check_manifest",
    "XoAppClient",
    "XoAppError",
]

MANIFEST_PATH = "/.well-known/xo-application.json"
MANIFEST_FORMAT = "xo.application/1"

_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$")
_VERSION = re.compile(r"^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]{1,30})?$")
_OP_ID = re.compile(r"^[a-z][a-z0-9_.-]{0,59}$")
_EVENT = re.compile(r"^[a-z][a-z0-9_.-]{0,79}$")
_OWN_NAME = re.compile(r"^[a-z][a-z0-9_]{0,39}$")
_WORD = re.compile(r"^[a-z][a-z_]{0,29}$")
_TEMPLATE = re.compile(r"\{([^{}]{1,60})\}")
_BAD_PATH = re.compile(r"[?#\s\\]|\.\.")
_XO_OWN = ("workspace.read", "workspace.write", "workspace.author", "model.use", "workspace.review")
MAX_OWN_CONTRACTS = 20

_catalogue: Optional[Dict[str, Any]] = None


def catalogue() -> Dict[str, Any]:
    """XO's capability contracts as this SDK checks against them (families, roles, types and each contract's shape)."""
    global _catalogue
    if _catalogue is None:
        _catalogue = json.loads(resources.files(__package__).joinpath("catalogue.json").read_text(encoding="utf-8"))
    return _catalogue


def _xo_contract(cid: str) -> Optional[Dict[str, Any]]:
    for c in catalogue()["contracts"]:
        if c["id"] == cid:
            return c
    return None


def application_slug(name: str) -> str:
    """The application's name as its own contracts' ids carry it: lower-case letters and underscores (``Loyalty Hub 2`` → ``loyalty_hub``)."""
    s = re.sub(r"[^a-z]+", "_", (name or "").lower()).strip("_")[:30].rstrip("_")
    return s or "app"


def own_contract_id(slug: str, d: Mapping[str, Any]) -> str:
    """The id XO gives an application's own contract: ``<family>.<application>_<object>.<verb>``."""
    return f"{d.get('family')}.{slug}_{d.get('object')}.{d.get('verb')}"


def _names(template: str) -> List[str]:
    out = []
    for m in _TEMPLATE.finditer(template):
        inner = m.group(1)
        i = inner.rfind("|")
        out.append(inner if i < 0 else inner[:i])
    return out


def _words_ok(v: Any) -> bool:
    return (
        isinstance(v, list)
        and 0 < len(v) <= 12
        and all(isinstance(w, str) and w.strip() != "" and len(w) <= 40 for w in v)
    )


def _own_contracts(app_name: str, decls: Sequence[Mapping[str, Any]]):
    """Builds the application's own contracts' shapes with XO's rules; returns (contracts by name, problems)."""
    cat = catalogue()
    slug = application_slug(app_name)
    problems: List[str] = []

    def say(name: str, problem: str) -> None:
        problems.append(f"contract “{name}”: {problem}" if name != "" else problem)

    if len(decls) > MAX_OWN_CONTRACTS:
        say("", f"an application defines at most {MAX_OWN_CONTRACTS} contracts of its own")
    by_name: Dict[str, Mapping[str, Any]] = {}
    for d in list(decls)[:MAX_OWN_CONTRACTS]:
        n = d.get("name")
        if not isinstance(n, str) or not _OWN_NAME.match(n):
            say(str(n), "its name uses lower-case letters, digits and underscores")
        elif n in by_name:
            say(n, "it is defined twice")
        else:
            by_name[n] = d

    def well_named(d: Mapping[str, Any]) -> bool:
        return (
            isinstance(d.get("object"), str)
            and bool(_WORD.match(d["object"]))
            and isinstance(d.get("verb"), str)
            and bool(_WORD.match(d["verb"]))
            and d.get("family") in cat["families"]
        )

    def id_of(ref: str) -> Optional[str]:
        if not ref.startswith("own:"):
            return ref if _xo_contract(ref) is not None else None
        d = by_name.get(ref[4:])
        return own_contract_id(slug, d) if d is not None and well_named(d) else None

    built: Dict[str, Dict[str, Any]] = {}
    for name, d in by_name.items():
        own: List[str] = []
        fam = d.get("family")
        if fam not in cat["families"] or fam in ("data", "orchestration"):
            own.append(f"“{fam}” is not a family an application's contract belongs to")
        if not isinstance(d.get("object"), str) or not _WORD.match(d["object"]):
            own.append("its object is one lower-case word (letters and underscores)")
        if not isinstance(d.get("verb"), str) or not _WORD.match(d["verb"]):
            own.append("its verb is one lower-case word (letters and underscores)")
        title = d.get("title")
        if not isinstance(title, str) or title.strip() == "" or len(title) > 120:
            own.append("its title is text of up to 120 characters")
        if not _words_ok(d.get("verbs")):
            own.append("it names 1 to 12 verbs a goal would use")
        if not _words_ok(d.get("objects")):
            own.append("it names 1 to 12 objects a goal would use")
        changes = d.get("changes")
        if changes not in (False, "write", "irreversible"):
            own.append('"changes" is false, "write" or "irreversible"')

        def fields_ok(fs: Any, what: str) -> bool:
            if not isinstance(fs, list) or len(fs) > 30:
                own.append(f"its {what} are a list of at most 30")
                return False
            for f in fs:
                f = f if isinstance(f, dict) else {}
                fname = f.get("name")
                if not isinstance(fname, str) or fname.strip() == "" or len(fname) > 60:
                    own.append(f"a field of its {what} has no name")
                if f.get("type") not in cat["types"]:
                    own.append(f"“{fname}” has no type XO knows")
                if f.get("role") is not None and f.get("role") not in cat["roles"]:
                    own.append(f"“{fname}” has the unknown role “{f.get('role')}”")
                if not isinstance(f.get("description"), str) or len(f["description"]) > 200:
                    own.append(f"“{fname}” needs a description")
            return True

        inputs_ok = fields_ok(d.get("inputs"), "inputs")
        outputs_ok = fields_ok(d.get("outputs"), "outputs")
        v = d.get("verification")
        undo = d.get("undo")
        if changes is not False and inputs_ok and any(isinstance(i, dict) and i.get("role") == "money" for i in d["inputs"]):
            own.append("an application's own contract does not move money: map a payment onto XO's payment contracts, which have limits")
        if changes is False and (v is not None or undo is not None):
            own.append("a read is not verified or undone")
        if changes is not False and v is None:
            own.append("a change says how XO checks it happened (a receipt, or reading it back)")
        if changes == "irreversible" and undo is not None:
            own.append("what cannot be taken back has no undo")
        if v is not None and (not isinstance(v, dict) or v.get("kind") not in ("receipt", "read_back")):
            own.append('its verification is { "kind": "receipt", "field" } or { "kind": "read_back", "using", "compare" }')
            v = None if not isinstance(v, dict) else v
        if isinstance(v, dict) and v.get("kind") == "read_back" and (
            not isinstance(v.get("compare"), list) or any(not isinstance(k, str) for k in v["compare"])
        ):
            own.append("a read-back says which inputs it compares")
        using = None
        if isinstance(v, dict) and v.get("kind") == "read_back":
            using = id_of(str(v.get("using")))
            if using is None:
                own.append(f"it is read back with “{v.get('using')}”, which is neither one of its own contracts nor one of XO's")
        undo_id = id_of(str(undo)) if undo is not None else None
        if undo is not None and undo_id is None:
            own.append(f"it is undone with “{undo}”, which is neither one of its own contracts nor one of XO's")
        if own or not inputs_ok or not outputs_ok:
            for p in own:
                say(name, p)
            continue
        built[name] = {
            "id": own_contract_id(slug, d),
            "title": title.strip(),
            "sideEffect": "none" if changes is False else changes,
            "inputs": [
                {"name": f["name"].strip(), "required": f.get("required", True), "role": f.get("role"), "says": f.get("says")}
                for f in d["inputs"]
            ],
            "outputs": [{"name": f["name"].strip(), "role": f.get("role"), "says": f.get("says")} for f in d["outputs"]],
            "verification": (
                {"kind": "none"}
                if changes is False
                else {"kind": "receipt", "field": v.get("field")}
                if v.get("kind") == "receipt"
                else {"kind": "read_back", "using": using, "compare": list(v.get("compare") or []), "receipt": v.get("receipt")}
            ),
            "undo": undo_id,
            "family": fam,
            "permission": f"{fam}.{'read' if changes is False else 'write'}",
        }

    # XO's own rules on each contract built, against everything it may name
    def side_effect(cid: str) -> Optional[str]:
        for c in built.values():
            if c["id"] == cid:
                return c["sideEffect"]
        x = _xo_contract(cid)
        return x["sideEffect"] if x is not None else None

    ok: Dict[str, Dict[str, Any]] = {}
    for name, c in built.items():
        found: List[str] = []
        seen = set()
        for f in c["inputs"] + c["outputs"]:
            if f.get("says") is not None and f.get("role") != "flag":
                found.append(f"“{f['name']}” has yes/no words but is not a flag")
        for f in c["inputs"]:
            if f["name"] in seen:
                found.append(f"the input “{f['name']}” is declared twice")
            seen.add(f["name"])
        v = c["verification"]
        outputs = {o["name"] for o in c["outputs"]}
        inputs = {i["name"] for i in c["inputs"]}
        if v["kind"] == "read_back":
            se = side_effect(v["using"])
            if se is not None and se != "none":
                found.append("a read-back must itself be a read")
            for k in v["compare"]:
                if k not in inputs:
                    found.append(f"the read-back compares “{k}”, which is not an input")
            if v.get("receipt") is not None and v["receipt"] not in outputs:
                found.append(f"its receipt “{v['receipt']}” is not an output")
        if v["kind"] == "receipt" and v.get("field") not in outputs:
            found.append(f"its receipt “{v.get('field')}” is not an output")
        if c["undo"] is not None and side_effect(c["undo"]) == "none":
            found.append(f"it is undone by “{c['undo']}”, which changes nothing")
        if _xo_contract(c["id"]) is not None:
            found.append("its id is one of XO’s own contracts")
        for p in found:
            say(name, p)
        if not found:
            ok[name] = c
    return ok, problems


def check_manifest(m: Mapping[str, Any]) -> List[str]:
    """What XO would refuse in a manifest, each said in words; empty when XO would accept it.

    A check of the shape, of the application's own contracts, and of each operation against its contract: it cannot tell whether
    the application's API really answers as declared (a manager checks that, operation by operation).
    """
    out: List[str] = []
    if m.get("format") != MANIFEST_FORMAT:
        out.append(f'"format" is "{MANIFEST_FORMAT}"')
    name = m.get("name") if isinstance(m.get("name"), str) else ""
    if not _NAME.match(name):
        out.append('"name" uses letters, digits, spaces, dots, dashes and underscores')
    if not isinstance(m.get("version"), str) or not _VERSION.match(m["version"]):
        out.append('"version" is a semantic version (2.1.0)')
    decls = m.get("contracts") or []
    if not isinstance(decls, list) or len(decls) > MAX_OWN_CONTRACTS:
        out.append(f'"contracts" is a list of at most {MAX_OWN_CONTRACTS}')
        decls = decls if isinstance(decls, list) else []
    own, problems = _own_contracts(name, [d if isinstance(d, dict) else {} for d in decls])
    out.extend(problems)
    declared = {d.get("name") for d in decls if isinstance(d, dict)}
    n_xo = len(catalogue()["contracts"])
    ids = set()
    for o in m.get("operations") or []:
        oid = o.get("id")
        at = f"operation “{oid}”"
        if not isinstance(oid, str) or not _OP_ID.match(oid):
            out.append(f"{at}: its id uses lower-case letters, digits, dots, dashes and underscores")
        if oid in ids:
            out.append(f"{at} is declared twice")
        ids.add(oid)
        cap = str(o.get("capability", ""))
        own_name = cap[4:] if cap.startswith("own:") else None
        c = own.get(own_name) if own_name is not None else _xo_contract(cap)
        if c is None:
            if own_name is None:
                out.append(f"{at}: “{cap}” is not one of XO's capability contracts ({n_xo} exist)")
            elif own_name in declared:
                out.append(f"{at}: its contract “{own_name}” has problems (above)")
            else:
                out.append(f"{at}: “{cap}” is not one of the manifest's \"contracts\"")
            continue
        label = c["id"]
        if c.get("family") == "orchestration" or c.get("permission") in _XO_OWN:
            out.append(f"{at}: “{cap}” is something XO does itself")
        method = o.get("method")
        if c["sideEffect"] == "none" and method != "GET":
            out.append(f"{at}: a read is a GET")
        if c["sideEffect"] != "none" and method == "GET":
            out.append(f"{at}: a change is not a GET")
        path = o.get("path") if isinstance(o.get("path"), str) else ""
        templates = [path, *((o.get("query") or {}).values()), *((o.get("body") or {}).values())]
        sent = {n for t in templates if isinstance(t, str) for n in _names(t)}
        for i in c["inputs"]:
            if i.get("required") and i["name"] not in sent:
                out.append(f"{at}: it never sends “{i['name']}”, which {label} needs")
        inputs = {i["name"] for i in c["inputs"]}
        for k in sorted(sent):
            if k not in inputs:
                out.append(f"{at}: “{{{k}}}” is not an input of {label}")
        outputs = {x["name"] for x in c["outputs"]}
        for k in (o.get("outputs") or {}).keys():
            if k not in outputs:
                out.append(f"{at}: “{k}” is not an output of {label}")
        if c.get("moneyInput") is not None and (o.get("maxAmount") is None or o.get("maxRunTotal") is None):
            out.append(f'{at}: it moves money, so it needs "maxAmount" and "maxRunTotal"')
        v = c.get("verification") or {}
        if v.get("kind") == "receipt" and v.get("field") not in (o.get("outputs") or {}):
            out.append(f"{at}: say where “{v.get('field')}” is in the answer: XO checks it to know the change happened")
        if not path.startswith("/"):
            out.append(f"{at}: its path starts with /")
        elif _BAD_PATH.search(path):
            out.append(f"{at}: its path holds no query, spaces or ..")
    events = set()
    entities = {e.get("name") for e in (m.get("entities") or []) if isinstance(e, dict)}
    for e in m.get("events") or []:
        en = e.get("name")
        if not isinstance(en, str) or not _EVENT.match(en):
            out.append(f"event “{en}”: its name uses lower-case letters, digits, dots, dashes and underscores")
        if en in events:
            out.append(f"event “{en}” is declared twice")
        events.add(en)
        if e.get("entity") is not None and e["entity"] not in entities:
            out.append(f"event “{en}”: no entity is named “{e['entity']}”")
    return out


# ---------------------------------------------------------------------------------------------------------------------------


class XoAppError(Exception):
    """XO refused a request: its HTTP status, its error code and its message."""

    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


class XoAppClient:
    """XO's app-facing API, with the application's own key (``xoapp.…``, shown once when a manager attached the application).

    ``base_url`` is XO's API address. ``opener`` is for tests: anything with ``open(request, timeout=…)``.
    """

    def __init__(self, base_url: str, key: str, timeout: float = 30.0, opener: Any = None) -> None:
        if not key.startswith("xoapp."):
            raise ValueError('that is not a key XO gives an application (it starts with "xoapp.")')
        self._base = base_url.rstrip("/")
        self._key = key
        self._timeout = timeout
        self._opener = opener or urllib.request.build_opener()

    def _call(self, method: str, path: str, body: Any = None) -> Any:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(f"{self._base}{path}", data=data, method=method)
        req.add_header("authorization", f"Bearer {self._key}")
        req.add_header("accept", "application/json")
        if data is not None:
            req.add_header("content-type", "application/json")
        try:
            with self._opener.open(req, timeout=self._timeout) as r:
                status, text = r.status, r.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            status, text = e.code, e.read().decode("utf-8", "replace")
        try:
            parsed = json.loads(text) if text != "" else {}
        except ValueError:
            raise XoAppError(status, "XO_BAD_RESPONSE", "XO answered with something that is not JSON") from None
        if status < 200 or status >= 300:
            err = parsed.get("error", {}) if isinstance(parsed, dict) else {}
            raise XoAppError(status, err.get("code", "XO_ERROR"), err.get("message", f"XO answered {status}"))
        return parsed

    def me(self) -> Dict[str, Any]:
        """What XO knows of this application (with each own contract's review), and the decisions it may ask for."""
        return self._call("GET", "/apps/v1/me")

    def decide(self, decision: str, facts: Mapping[str, Any]) -> Dict[str, Any]:
        """One decision over the facts given, under the organisation's rules and the deciding XO's safety rules."""
        return self._call("POST", "/apps/v1/decide", {"decision": decision, "facts": dict(facts)})

    def decide_all(self, decisions: Sequence[str], facts: Mapping[str, Any]) -> Dict[str, Any]:
        """Several decisions over the same facts, and where their yes/no answers agree (a disagreement is reported, never settled)."""
        return self._call("POST", "/apps/v1/decide", {"decisions": list(decisions), "facts": dict(facts)})

    def outcomes(self, outcomes: Sequence[Mapping[str, str]]) -> Dict[str, Any]:
        """How decisions XO gave turned out: ``[{"decisionId": …, "outcome": "confirmed" | "corrected"}]``."""
        return self._call("POST", "/apps/v1/outcomes", {"outcomes": [dict(o) for o in outcomes]})

    def event(self, event: str, id: Optional[str] = None, data: Optional[Mapping[str, Any]] = None) -> Dict[str, Any]:
        """An event the manifest declares; ``id`` makes a retry safe, ``data`` carrying the entity key focuses the run on that record."""
        body: Dict[str, Any] = {"event": event}
        if id is not None:
            body["id"] = id
        if data is not None:
            body["data"] = dict(data)
        return self._call("POST", "/apps/v1/events", body)

    def changed(self) -> Dict[str, Any]:
        """Tell XO the manifest changed; XO fetches it and proposes any change to a manager."""
        return self._call("POST", "/apps/v1/changed")
