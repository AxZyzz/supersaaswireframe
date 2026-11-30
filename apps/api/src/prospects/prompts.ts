import { renderPartial, renderPrompt } from '../ai/prompt-library';
import type { AIGenerateOptions } from '../ai/providers/ai-provider';
import { INDUSTRIES, SIZE_BANDS, TRIGGER_TYPES } from '../leads/attributes';
import { hintPreamble } from '../playbooks/playbook.types';

// The WORDING of every prompt here lives in /prompts (the Prompt Library, P01):
// prospect-icp, prospect-targeted and prospect-research. These builders only gather values.

/** Bumped whenever the attribute part of the research prompt changes. */
export const ATTR_PROMPT_VERSION = 'attrs/1';

/** What the workspace sells (Knowledge Base), used to judge fit. */
export interface Offer {
  description?: string | null;
  offer?: string | null;
  audience?: string | null;
  painPoints?: string | null;
}

const offerBlock = (o: Offer) =>
  [
    o.description && `About us: ${o.description}`,
    o.offer && `What we sell: ${o.offer}`,
    o.audience && `Who we sell to: ${o.audience}`,
    o.painPoints && `Problems we solve: ${o.painPoints}`,
  ]
    .filter(Boolean)
    .join('\n') || renderPartial('offer-fallback');

/** Approved learnings (T14) as one prompt block, or nothing. */
export function playbookBlock(lines?: string[]): string {
  if (!lines || lines.length === 0) return '';
  return [
    '',
    '',
    hintPreamble(),
    ...lines.slice(0, 5).map((l) => '- ' + l.slice(0, 600)),
  ].join('\n');
}

/** Goal → ideal customer profile + candidate companies to verify. */
export function icpAndCandidatesPrompt(
  goal: string,
  offer: Offer,
  count: number,
  playbooks?: string[],
): AIGenerateOptions {
  return renderPrompt('prospect-icp', {
    count,
    offer: offerBlock(offer),
    goal,
    playbooks: playbookBlock(playbooks),
  });
}

/**
 * A second, constrained candidate search for a search preference (T12): only
 * companies that fit ONE extra condition. The condition is a hint: every
 * candidate is still checked on its own website and only counts if the page
 * confirms it.
 */
export function targetedCandidatesPrompt(
  goal: string,
  offer: Offer,
  condition: string,
  count: number,
  playbooks?: string[],
): AIGenerateOptions {
  return renderPrompt('prospect-targeted', {
    condition,
    count,
    offer: offerBlock(offer),
    goal,
    playbooks: playbookBlock(playbooks),
  });
}

/** One company's own pages → evidence, opportunity, unknowns, component scores. */
export function researchPrompt(input: {
  goal: string;
  icpSummary: string;
  offer: Offer;
  domain: string;
  pages: { url: string; text: string }[];
}): AIGenerateOptions {
  const pages = input.pages
    .map((p) => `<page url="${p.url}">\n${p.text}\n</page>`)
    .join('\n');
  return renderPrompt('prospect-research', {
    offer: offerBlock(input.offer),
    goal: input.goal,
    icp_summary: input.icpSummary,
    domain: input.domain,
    pages,
    industries: INDUSTRIES.join(', '),
    size_bands: SIZE_BANDS.join(', '),
    trigger_types: TRIGGER_TYPES.join(', '),
  });
}
