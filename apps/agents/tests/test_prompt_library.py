"""The Prompt Library (P01), Python side: the same render cases as the API's renderer, and the agents'
instructions come from the shared /prompts files. No model, no network, no ADK needed."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from expelly_agents.prompt_library import (
    PromptLibraryError,
    load_prompt,
    parse_prompt_file,
    prompts_dir,
    prompt_version,
    render_system,
    render_template,
)

CASES = json.loads(
    (prompts_dir() / "evals" / "_conformance" / "render-cases.json").read_text(encoding="utf-8")
)["cases"]


def _inputs(names: list[str]) -> tuple[tuple[str, bool], ...]:
    return tuple((n[:-1], True) if n.endswith("?") else (n, False) for n in names)


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_render_cases_match_the_api_renderer(case):
    inputs = _inputs(case["inputs"])
    if "error" in case:
        with pytest.raises(PromptLibraryError, match=case["error"].replace('"', '"')):
            render_template(case["template"], "case", inputs, case["values"])
    else:
        assert render_template(case["template"], "case", inputs, case["values"]) == case["expected"]


AGENT_PROMPTS = [
    "review-analyst",
    "copywriter",
    "discover-planner",
    "discover-finder",
    "discover-verifier",
]


@pytest.mark.parametrize("pid", AGENT_PROMPTS)
def test_agent_instructions_come_from_the_library(pid):
    d = load_prompt(pid)
    assert d.version == f"{pid}@1"
    assert prompt_version(pid) == d.version
    # an instruction keeps its single trailing newline, exactly as the old triple-quoted text did
    assert render_system(pid).endswith("\n")
    assert not render_system(pid).endswith("\n\n")
    assert "{{" not in render_system(pid)


def test_the_review_analyst_text_is_what_the_agent_module_exposes():
    # the module-level constant is read from the library, not typed in the .py file
    source = (Path(__file__).parents[1] / "expelly_agents" / "review_analyst" / "agent.py").read_text(
        encoding="utf-8"
    )
    assert 'render_system("review-analyst")' in source
    assert "You explain the result of an email A/B test" not in source


def test_a_file_without_front_matter_is_rejected():
    with pytest.raises(PromptLibraryError, match="must start with"):
        parse_prompt_file("## System\nhi", "bad.md")


def test_windows_line_endings_read_the_same():
    raw = (prompts_dir() / "classify-reply.prompt.md").read_text(encoding="utf-8").replace("\r\n", "\n")
    lf = parse_prompt_file(raw, "x")
    crlf = parse_prompt_file(raw.replace("\n", "\r\n"), "x")
    assert (crlf.system, crlf.user) == (lf.system, lf.user)
