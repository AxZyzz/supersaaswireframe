"""Review analyst: turns the API's evidence package into a short, plain explanation.

The agent only EXPLAINS. The decision (promote / inconclusive / ...) was already made by code in
the API. Every claim must cite a finding id; the API then verifies each id and number and falls
back to a template if anything does not check out (apps/api/src/agents/explanation-validator.ts).
"""
from __future__ import annotations

from google.adk.agents import LlmAgent
from google.genai import types

from ..config import model_for
from ..prompt_library import render_system
from ..shared.schemas import ModelReviewAnalystOutput

INSTRUCTION = render_system("review-analyst")  # wording: prompts/review-analyst.prompt.md


def build_agent(model: str | object | None = None) -> LlmAgent:
    return LlmAgent(
        name="review_analyst",
        model=model or model_for("review_explain"),
        description=(
            "Explains an Expelly campaign review in plain English. Input: evidence package "
            "(review-analyst.input.schema.json). Output: summary and cited points "
            "(review-analyst.output.schema.json). Aggregates only; never sees lead data."
        ),
        instruction=INSTRUCTION,
        output_schema=ModelReviewAnalystOutput,
        output_key="explanation",
        # thinking models spend output tokens before answering: leave headroom
        generate_content_config=types.GenerateContentConfig(
            temperature=0.2, max_output_tokens=8192
        ),
        disallow_transfer_to_parent=True,
        disallow_transfer_to_peers=True,
    )


# `adk web expelly_agents` discovers agents through this name.
root_agent = build_agent()


def build_executor():
    """Used by deploy/deploy_agent_engine.py (Agent Engine builds the executor inside its container)."""
    from ..a2a_executor import executor_for

    return executor_for(build_agent())
