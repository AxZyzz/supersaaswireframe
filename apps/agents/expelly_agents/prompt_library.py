"""The Prompt Library, Python side (P01).

Every AI prompt lives as a plain file in /prompts (repo root): ``<id>.prompt.md``. The API reads the
same files (apps/api/src/ai/prompt-library.ts), so there is one source of truth.
``prompts/evals/_conformance/render-cases.json`` is run by BOTH renderers (see tests/test_prompt_library.py
and apps/api/src/ai/prompt-library.spec.ts), so they cannot drift apart.

Template language (full description in prompts/README.md):
  {{name}}              fill in a value; a REQUIRED input that is missing raises an error
  ``name?`` in inputs   OPTIONAL input; if it is empty, the whole LINE holding {{name}} is dropped
  paragraphs            blank-line separated; a paragraph whose lines were all dropped disappears
  {{#if x}}A{{else}}B{{/if}}   inline choice on a yes/no input (no nesting)
Values are inserted as-is and never scanned again.

Standard library only (no ADK import), so it also runs inside Agent Engine and in plain tests.
"""
from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

_PLACEHOLDER = re.compile(r"\{\{\s*(!?[A-Za-z_][A-Za-z0-9_]*)\s*\}\}")
_IF_BLOCK = re.compile(
    r"\{\{#if\s+([A-Za-z_][A-Za-z0-9_]*)\s*\}\}([\s\S]*?)(?:\{\{else\}\}([\s\S]*?))?\{\{/if\}\}"
)
_TIERS = ("fast", "balanced", "powerful")


class PromptLibraryError(Exception):
    pass


@dataclass(frozen=True)
class PromptDef:
    id: str
    version: str
    task: str | None
    tier: str | None
    max_tokens: int | None
    output_schema: str | None
    owner: str
    eval: str | None
    inputs: tuple[tuple[str, bool], ...]  # (name, optional)
    changelog: tuple[str, ...]
    system: str
    user: str | None
    file: str = field(default="", compare=False)


def prompts_dir() -> Path:
    """PROMPTS_DIR, the copy bundled for Agent Engine (expelly_agents/_prompts), or the repo's /prompts."""
    here = Path(__file__).resolve()
    candidates = [
        os.environ.get("PROMPTS_DIR"),
        str(here.parent / "_prompts"),
        str(here.parents[3] / "prompts"),
    ]
    for c in candidates:
        if c and (Path(c) / "README.md").exists():
            return Path(c)
    raise PromptLibraryError(
        "Prompt Library not found (looked in: "
        + ", ".join(c for c in candidates if c)
        + "). Deploys copy /prompts into expelly_agents/_prompts (deploy/deploy_agent_engine.py)."
    )


def _norm(s: str) -> str:
    return s.replace("\r\n", "\n")


def _unquote(v: str) -> str:
    t = v.strip()
    if len(t) >= 2 and t[0] == t[-1] and t[0] in "\"'":
        return t[1:-1]
    return t


def parse_front_matter(text: str, file: str) -> tuple[dict[str, Any], str]:
    t = _norm(text)
    if not t.startswith("---\n"):
        raise PromptLibraryError(f"{file}: must start with a --- front matter")
    end = t.find("\n---\n", 4)
    if end < 0:
        raise PromptLibraryError(f"{file}: front matter is not closed with ---")
    meta: dict[str, Any] = {}
    list_key: str | None = None
    for raw in t[4:end].split("\n"):
        if not raw.strip() or raw.strip().startswith("#"):
            continue
        item = re.match(r"^\s+-\s+(.*)$", raw)
        if item:
            if not list_key:
                raise PromptLibraryError(f"{file}: list item without a key: {raw}")
            meta[list_key].append(_unquote(item.group(1)))
            continue
        kv = re.match(r"^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$", raw)
        if not kv:
            raise PromptLibraryError(f"{file}: cannot read line: {raw}")
        if kv.group(2) == "":
            list_key = kv.group(1)
            meta[list_key] = []
        else:
            list_key = None
            meta[kv.group(1)] = _unquote(kv.group(2))
    return meta, t[end + 5 :]


def _section_text(lines: list[str], keep_newline: bool) -> str:
    a, b = 0, len(lines)
    while a < b and lines[a].strip() == "":
        a += 1
    while b > a and lines[b - 1].strip() == "":
        b -= 1
    text = "\n".join(lines[a:b])
    return text + "\n" if keep_newline else text


def _split_sections(body: str, keep_newline: bool, file: str) -> tuple[str, str | None]:
    lines = _norm(body).split("\n")
    sys_i = next((i for i, l in enumerate(lines) if l.strip() == "## System"), -1)
    usr_i = next((i for i, l in enumerate(lines) if l.strip() == "## User"), -1)
    if sys_i < 0:
        raise PromptLibraryError(f'{file}: missing "## System"')
    if 0 <= usr_i < sys_i:
        raise PromptLibraryError(f'{file}: "## System" must come before "## User"')
    system = _section_text(lines[sys_i + 1 : usr_i if usr_i >= 0 else len(lines)], keep_newline)
    user = _section_text(lines[usr_i + 1 :], False) if usr_i >= 0 else None
    return system, user


def parse_prompt_file(text: str, file: str) -> PromptDef:
    meta, body = parse_front_matter(text, file)

    def opt(k: str) -> str | None:
        v = meta.get(k)
        return v if isinstance(v, str) and v not in ("", "none") else None

    def need(k: str) -> str:
        v = opt(k)
        if not v:
            raise PromptLibraryError(f'{file}: front matter needs "{k}"')
        return v

    system, user = _split_sections(body, meta.get("ends_with_newline") == "true", file)
    tier = opt("tier")
    if tier and tier not in _TIERS:
        raise PromptLibraryError(f"{file}: tier must be one of {', '.join(_TIERS)}")
    raw_inputs = meta.get("inputs") if isinstance(meta.get("inputs"), list) else []
    inputs = tuple((n[:-1], True) if n.endswith("?") else (n, False) for n in raw_inputs)
    max_tokens = opt("max_tokens")
    return PromptDef(
        id=need("id"),
        version=need("version"),
        task=opt("task"),
        tier=tier,
        max_tokens=int(max_tokens) if max_tokens else None,
        output_schema=opt("output_schema"),
        owner=need("owner"),
        eval=opt("eval"),
        inputs=inputs,
        changelog=tuple(meta.get("changelog") if isinstance(meta.get("changelog"), list) else []),
        system=system,
        user=user,
        file=file,
    )


def _is_empty(v: Any) -> bool:
    return v is None or v == ""


def _truthy(v: Any) -> bool:
    return not (v is None or v == "" or v is False or v == 0)


def render_template(template: str, pid: str, inputs: tuple[tuple[str, bool], ...], values: dict[str, Any]) -> str:
    declared = {n for n, _ in inputs}
    optional = {n for n, o in inputs if o}
    out: list[str] = []
    for paragraph in template.split("\n\n"):

        def choose(m: re.Match[str]) -> str:
            cond, yes, no = m.group(1), m.group(2), m.group(3)
            if cond not in declared:
                raise PromptLibraryError(f"{pid}: {{{{#if {cond}}}}} is not a declared input")
            branch = yes if _truthy(values.get(cond)) else (no or "")
            return _PLACEHOLDER.sub(lambda p: "{{!" + p.group(1) + "}}", branch)

        chosen = _IF_BLOCK.sub(choose, paragraph)
        lines: list[str] = []
        for line in chosen.split("\n"):
            drop = False

            def fill(m: re.Match[str]) -> str:
                nonlocal drop
                raw = m.group(1)
                always = raw.startswith("!")
                name = raw[1:] if always else raw
                if name not in declared:
                    raise PromptLibraryError(f"{pid}: {{{{{name}}}}} is not a declared input")
                v = values.get(name)
                if _is_empty(v):
                    if not always and name in optional:
                        drop = True
                        return ""
                    if v is None:
                        raise PromptLibraryError(f'{pid}: missing value for required input "{name}"')
                return str(v)

            filled = _PLACEHOLDER.sub(fill, line)
            if not drop:
                lines.append(filled)
        if lines:
            out.append("\n".join(lines))
    return "\n\n".join(out)


_cache: dict[str, PromptDef] = {}


def load_prompt(prompt_id: str) -> PromptDef:
    hit = _cache.get(prompt_id)
    if hit:
        return hit
    file = prompts_dir() / f"{prompt_id}.prompt.md"
    if not file.exists():
        raise PromptLibraryError(f'No prompt "{prompt_id}" (expected {file})')
    d = parse_prompt_file(file.read_text(encoding="utf-8"), str(file))
    if d.id != prompt_id:
        raise PromptLibraryError(f'{file}: id "{d.id}" does not match the file name')
    _cache[prompt_id] = d
    return d


def render_system(prompt_id: str, **values: Any) -> str:
    """The system text of a prompt with its {{placeholders}} filled (an agent's instruction)."""
    d = load_prompt(prompt_id)
    return render_template(d.system, d.id, d.inputs, values)


def prompt_version(prompt_id: str) -> str:
    return load_prompt(prompt_id).version
