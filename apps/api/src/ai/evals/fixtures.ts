import { readFileSync } from 'fs';
import { join } from 'path';
import { promptsDir } from '../prompt-library';
import type { ReplyClass } from '../prompts';

/**
 * Labelled eval set (T6.7). Realistic cold-outreach replies and campaign
 * briefs, written to cover each class and the tricky edges (polite
 * declines, referrals, auto-replies with a question, prompt injection).
 * Extend this whenever a real reply gets misclassified.
 *
 * Since P01 the cases live with their prompt, as plain JSON:
 *   prompts/evals/classify-reply/cases.json
 *   prompts/evals/sequence/cases.json
 */
export interface ClassifyCase {
  id: string;
  subject?: string;
  reply: string;
  expected: ReplyClass;
  /** Acceptable alternatives for genuinely ambiguous replies. */
  alsoOk?: ReplyClass[];
}

export interface SequenceCase {
  id: string;
  goal: string;
  audience?: string;
  offer?: string;
  tone?: string;
  steps: number;
}

function loadCases<T>(promptId: string): T[] {
  const file = join(promptsDir(), 'evals', promptId, 'cases.json');
  return (JSON.parse(readFileSync(file, 'utf8')) as { cases: T[] }).cases;
}

export const CLASSIFY_CASES: ClassifyCase[] =
  loadCases<ClassifyCase>('classify-reply');

export const SEQUENCE_CASES: SequenceCase[] =
  loadCases<SequenceCase>('sequence');
