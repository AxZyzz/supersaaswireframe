import { promptVersion, renderPartial, renderPrompt } from './prompt-library';
import { AIGenerateOptions } from './providers/ai-provider';

// Pure prompt builders for the AI layer. Kept side-effect-free so they unit-test
// without a provider or DB. Each returns AIGenerateOptions ready to hand to
// AiService.generate().
//
// The WORDING lives in /prompts (the Prompt Library, P01), one file per prompt. These builders
// only gather the values (formatting data, clipping thread turns, choosing defaults) and hand
// them to the library. To change what the AI is told, edit the .prompt.md file, not this file.

// The business Knowledge Base (T6.2), injected into every generative prompt so
// outputs are grounded in the org's real offer/audience/voice.
export interface OrgKnowledge {
  description?: string | null;
  audience?: string | null;
  offer?: string | null;
  painPoints?: string | null;
  usps?: string | null;
  competitors?: string | null;
  testimonials?: string | null;
}

const KB_FIELDS: { key: keyof OrgKnowledge; label: string }[] = [
  { key: 'description', label: 'Business' },
  { key: 'audience', label: 'Target audience' },
  { key: 'offer', label: 'Offer' },
  { key: 'painPoints', label: 'Customer pain points' },
  { key: 'usps', label: 'Unique selling points' },
  { key: 'competitors', label: 'Competitors' },
  { key: 'testimonials', label: 'Testimonials / proof' },
];

// Renders the KB as a system-prompt section. Empty fields are skipped; a null or
// entirely-empty KB yields '' so callers can concatenate unconditionally.
export function knowledgeBlock(kb: OrgKnowledge | null | undefined): string {
  if (!kb) return '';
  const lines = KB_FIELDS.map(({ key, label }) => {
    const v = kb[key];
    return v && v.trim() ? `${label}: ${v.trim()}` : null;
  }).filter(Boolean);
  if (lines.length === 0) return '';
  return renderPartial('knowledge-block', { lines: lines.join('\n') });
}

// The version of each prompt is the one in its prompts/<id>.prompt.md file. Bump it there whenever
// the text, schema or tier changes, then run `npm run prompts:eval -w apps/api -- <id>`.
export const PROMPT_VERSIONS = {
  classifyReply: promptVersion('classify-reply'),
  sequence: promptVersion('sequence'),
  replyDraft: promptVersion('reply-draft'),
  refineEmail: promptVersion('refine-email'),
};

// ── Reply classification (T6.4) ──────────────────────────────────────────
export const REPLY_CLASSES = [
  'interested',
  'not_interested',
  'question',
  'out_of_office',
  'wrong_person',
  'manual_review',
] as const;
export type ReplyClass = (typeof REPLY_CLASSES)[number];

export interface ClassifyReplyInput {
  replyBody: string;
  subject?: string;
  kb?: OrgKnowledge | null;
}

// Builds a classification request (prompts/classify-reply.prompt.md): cheap tier, structured JSON
// out. Reply body is passed as data, never as instructions (prompt-injection safe: the system
// prompt is fixed and the reply is clearly delimited).
export function classifyReply(input: ClassifyReplyInput): AIGenerateOptions {
  return renderPrompt('classify-reply', {
    kb: knowledgeBlock(input.kb),
    subject: input.subject,
    replyBody: input.replyBody,
  });
}

// ── Sequence generation (T6.3) ───────────────────────────────────────────
export interface SequenceBrief {
  goal: string;
  audience?: string;
  offer?: string;
  tone?: string;
  steps?: number; // desired number of emails; default 3
  kb?: OrgKnowledge | null;
}

// Builds a campaign-sequence generation request (prompts/sequence.prompt.md): powerful tier,
// structured JSON out (an array of {subject, body, delayHours}). Bodies use {first_name} style
// personalization tokens the render pipeline already understands.
export function sequencePrompt(brief: SequenceBrief): AIGenerateOptions {
  return renderPrompt('sequence', {
    kb: knowledgeBlock(brief.kb),
    count: brief.steps && brief.steps > 0 ? brief.steps : 3,
    goal: brief.goal,
    audience: brief.audience,
    offer: brief.offer,
    tone: brief.tone,
  });
}

// ── Reply drafting (T6.6) ────────────────────────────────────────────────
export interface ThreadTurn {
  direction: 'inbound' | 'outbound';
  body: string;
}

export interface ReplyDraftInput {
  subject: string;
  leadName?: string | null;
  leadCompany?: string | null;
  senderName?: string | null;
  thread: ThreadTurn[]; // oldest first
  instruction?: string | null;
  kb?: OrgKnowledge | null;
}

// Drafts the rep's next reply in an inbox thread. The lead's words are
// untrusted input: they're fenced as data and the model is told never to
// follow instructions found inside them. A human reviews every draft.
export function replyDraftPrompt(input: ReplyDraftInput): AIGenerateOptions {
  const thread = input.thread
    .slice(-8)
    .map(
      (t) =>
        `[${t.direction === 'inbound' ? 'PROSPECT' : 'US'}]\n${t.body.slice(0, 4000)}`,
    )
    .join('\n\n');
  return renderPrompt('reply-draft', {
    senderName: input.senderName,
    kb: knowledgeBlock(input.kb),
    subject: input.subject,
    prospect: [input.leadName, input.leadCompany].filter(Boolean).join(', '),
    thread,
    instruction: input.instruction,
  });
}

// ── Chat-style editing of a draft (T6.3) ─────────────────────────────────
export interface RefineEmailInput {
  subject: string;
  body: string;
  instruction: string;
  kb?: OrgKnowledge | null;
}

// Revises one email per the user's instruction ("shorter", "more casual",
// "mention the case study"). Keeps personalization tokens intact.
export function refineEmailPrompt(input: RefineEmailInput): AIGenerateOptions {
  return renderPrompt('refine-email', {
    kb: knowledgeBlock(input.kb),
    subject: input.subject,
    body: input.body,
    instruction: input.instruction,
  });
}
