import { loadPrompt, promptVersion } from '../ai/prompt-library';

/**
 * The Review analyst's instruction. It lives in the Prompt Library
 * (prompts/review-analyst.prompt.md) and is read by BOTH this API (REVIEW_EXPLAINER=gemini, a direct
 * AiService call for local dev without Agent Engine) and the Python agent
 * (apps/agents/expelly_agents/review_analyst/agent.py), so the two can never differ.
 */
export const REVIEW_ANALYST_INSTRUCTION = loadPrompt('review-analyst').system;

export const REVIEW_PROMPT_VERSION = promptVersion('review-analyst');
