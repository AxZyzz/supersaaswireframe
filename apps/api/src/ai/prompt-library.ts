import { existsSync, readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import type { AIGenerateOptions, AIModelTier } from './providers/ai-provider';

/**
 * The Prompt Library loader (P01).
 *
 * Every AI prompt lives as a plain file in /prompts (repo root): `<id>.prompt.md`. This module
 * reads them, fills the {{placeholders}} and returns the same AIGenerateOptions the code used to
 * build by hand. The Python agents read the same files (apps/agents/expelly_agents/prompt_library.py);
 * prompts/evals/_conformance/render-cases.json is run by BOTH renderers so they cannot drift.
 *
 * Template language (kept deliberately tiny; full description in prompts/README.md):
 *  - `{{name}}`            fill in a value. A REQUIRED input that is missing throws.
 *  - `name?` in `inputs`   OPTIONAL input. If it is empty, the whole LINE that holds `{{name}}` is dropped.
 *  - paragraphs            blank-line separated. A paragraph whose lines were all dropped disappears.
 *  - `{{#if x}}A{{else}}B{{/if}}`   inline choice on a yes/no input (no nesting). Placeholders inside the
 *                          chosen branch are always filled and never drop the line.
 * Values are inserted as-is and never scanned again, so user text containing `{{` is safe.
 */

export type PromptKind = 'prompt' | 'partial';

export interface PromptInput {
  name: string;
  optional: boolean;
}

export interface PromptDef {
  id: string;
  kind: PromptKind;
  /** e.g. `sequence@2`: what ai_usage and the ai_route log record. */
  version: string;
  /** The model router task (apps/api/src/ai/router/tasks.ts). */
  task: string | null;
  tier: AIModelTier | null;
  maxTokens: number | null;
  /** Path of the JSON schema relative to prompts/, or null. */
  outputSchema: string | null;
  owner: string;
  /** Eval folder name under prompts/evals/, or null (`eval: none`). */
  eval: string | null;
  inputs: PromptInput[];
  changelog: string[];
  system: string;
  user: string | null;
  file: string;
}

const SUFFIX = { prompt: '.prompt.md', partial: '.partial.md' } as const;
const TIERS: readonly string[] = ['fast', 'balanced', 'powerful'];
const PLACEHOLDER = /\{\{\s*(!?[A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
const IF_BLOCK =
  /\{\{#if\s+([A-Za-z_][A-Za-z0-9_]*)\s*\}\}([\s\S]*?)(?:\{\{else\}\}([\s\S]*?))?\{\{\/if\}\}/g;

export class PromptLibraryError extends Error {}

/** Where /prompts is: PROMPTS_DIR, or the repo root (works from src/ in dev and dist/src/ in the image). */
export function promptsDir(): string {
  const candidates = [
    process.env.PROMPTS_DIR,
    resolve(__dirname, '..', '..', '..', '..', 'prompts'),
    resolve(__dirname, '..', '..', '..', '..', '..', 'prompts'),
  ].filter((p): p is string => !!p);
  const found = candidates.find((p) => existsSync(join(p, 'README.md')));
  if (!found) {
    throw new PromptLibraryError(
      `Prompt Library not found (looked in: ${candidates.join(', ')}). ` +
        'The prompts/ folder must be copied next to the app (see apps/api/Dockerfile).',
    );
  }
  return found;
}

const norm = (s: string) => s.replace(/\r\n/g, '\n');

// ── file parsing ─────────────────────────────────────────────────────────

function unquote(v: string): string {
  const t = v.trim();
  if (
    t.length >= 2 &&
    ((t.startsWith('"') && t.endsWith('"')) ||
      (t.startsWith("'") && t.endsWith("'")))
  ) {
    return t.slice(1, -1);
  }
  return t;
}

/** Front matter: `key: value` lines and `key:` followed by `  - item` lines. Nothing else. */
export function parseFrontMatter(
  text: string,
  file: string,
): { meta: Record<string, string | string[]>; body: string } {
  const t = norm(text);
  if (!t.startsWith('---\n')) {
    throw new PromptLibraryError(`${file}: must start with a --- front matter`);
  }
  const end = t.indexOf('\n---\n', 4);
  if (end < 0) {
    throw new PromptLibraryError(
      `${file}: front matter is not closed with ---`,
    );
  }
  const meta: Record<string, string | string[]> = {};
  let listKey: string | null = null;
  for (const raw of t.slice(4, end).split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const item = /^\s+-\s+(.*)$/.exec(raw);
    if (item) {
      if (!listKey) {
        throw new PromptLibraryError(
          `${file}: list item without a key: ${raw}`,
        );
      }
      (meta[listKey] as string[]).push(unquote(item[1]));
      continue;
    }
    const kv = /^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(raw);
    if (!kv) throw new PromptLibraryError(`${file}: cannot read line: ${raw}`);
    if (kv[2] === '') {
      listKey = kv[1];
      meta[listKey] = [];
    } else {
      listKey = null;
      meta[kv[1]] = unquote(kv[2]);
    }
  }
  return { meta, body: t.slice(end + 5) };
}

/** Text of a section: leading/trailing blank lines removed; optionally ends with one newline. */
function sectionText(lines: string[], keepNewline: boolean): string {
  let a = 0;
  let b = lines.length;
  while (a < b && lines[a].trim() === '') a++;
  while (b > a && lines[b - 1].trim() === '') b--;
  const text = lines.slice(a, b).join('\n');
  return keepNewline ? `${text}\n` : text;
}

function splitSections(
  body: string,
  keepNewline: boolean,
  file: string,
): { system: string; user: string | null } {
  const lines = norm(body).split('\n');
  const sys = lines.findIndex((l) => l.trim() === '## System');
  const usr = lines.findIndex((l) => l.trim() === '## User');
  if (sys < 0) throw new PromptLibraryError(`${file}: missing "## System"`);
  if (usr >= 0 && usr < sys) {
    throw new PromptLibraryError(
      `${file}: "## System" must come before "## User"`,
    );
  }
  const system = sectionText(
    lines.slice(sys + 1, usr >= 0 ? usr : lines.length),
    keepNewline,
  );
  const user = usr >= 0 ? sectionText(lines.slice(usr + 1), false) : null;
  return { system, user };
}

function parseInputs(raw: string | string[] | undefined): PromptInput[] {
  const list = Array.isArray(raw) ? raw : [];
  return list.map((n) =>
    n.endsWith('?')
      ? { name: n.slice(0, -1), optional: true }
      : { name: n, optional: false },
  );
}

export function parsePromptFile(
  text: string,
  file: string,
  kind: PromptKind,
): PromptDef {
  const { meta, body } = parseFrontMatter(text, file);
  const str = (k: string): string | null => {
    const v = meta[k];
    return typeof v === 'string' && v !== '' && v !== 'none' ? v : null;
  };
  const need = (k: string): string => {
    const v = str(k);
    if (!v) throw new PromptLibraryError(`${file}: front matter needs "${k}"`);
    return v;
  };
  const id = need('id');
  const keepNewline = meta.ends_with_newline === 'true';
  let system: string;
  let user: string | null = null;
  if (kind === 'partial') {
    system = sectionText(norm(body).split('\n'), keepNewline);
  } else {
    ({ system, user } = splitSections(body, keepNewline, file));
  }
  const tier = str('tier');
  if (tier && !TIERS.includes(tier)) {
    throw new PromptLibraryError(
      `${file}: tier must be one of ${TIERS.join(', ')}`,
    );
  }
  const maxTokens = str('max_tokens');
  return {
    id,
    kind,
    version: need('version'),
    task: str('task'),
    tier: tier as AIModelTier | null,
    maxTokens: maxTokens ? Number(maxTokens) : null,
    outputSchema: str('output_schema'),
    owner: need('owner'),
    eval: str('eval'),
    inputs: parseInputs(meta.inputs),
    changelog: Array.isArray(meta.changelog) ? meta.changelog : [],
    system,
    user,
    file,
  };
}

// ── rendering ────────────────────────────────────────────────────────────

const isEmpty = (v: unknown) =>
  v === undefined || v === null || (typeof v === 'string' && v === '');
const truthy = (v: unknown) =>
  !(v === undefined || v === null || v === '' || v === false || v === 0);

/** Placeholder names used by a template (including those inside {{#if}} branches and conditions). */
export function templateNames(template: string): Set<string> {
  const names = new Set<string>();
  for (const m of template.matchAll(IF_BLOCK)) names.add(m[1]);
  for (const m of template
    .replace(IF_BLOCK, (_a, _c, x: string, y?: string) => `${x}${y ?? ''}`)
    .matchAll(PLACEHOLDER)) {
    names.add(m[1].replace(/^!/, ''));
  }
  return names;
}

export function renderTemplate(
  template: string,
  def: Pick<PromptDef, 'id' | 'inputs'>,
  vars: Record<string, unknown>,
): string {
  const optional = new Set(
    def.inputs.filter((i) => i.optional).map((i) => i.name),
  );
  const declared = new Set(def.inputs.map((i) => i.name));
  const out: string[] = [];
  for (const paragraph of template.split('\n\n')) {
    // 1. choose {{#if}} branches; placeholders inside a chosen branch are marked "!" (fill, never drop)
    const chosen = paragraph.replace(
      IF_BLOCK,
      (_all, cond: string, yes: string, no?: string) => {
        if (!declared.has(cond)) {
          throw new PromptLibraryError(
            `${def.id}: {{#if ${cond}}} is not a declared input`,
          );
        }
        const branch = truthy(vars[cond]) ? yes : (no ?? '');
        return branch.replace(PLACEHOLDER, (_m, n: string) => `{{!${n}}}`);
      },
    );
    // 2. fill line by line; an empty OPTIONAL value drops its line
    const lines: string[] = [];
    for (const line of chosen.split('\n')) {
      let drop = false;
      const filled = line.replace(PLACEHOLDER, (_m, raw: string) => {
        const always = raw.startsWith('!');
        const name = always ? raw.slice(1) : raw;
        if (!declared.has(name)) {
          throw new PromptLibraryError(
            `${def.id}: {{${name}}} is not a declared input`,
          );
        }
        const v = vars[name];
        if (isEmpty(v)) {
          if (!always && optional.has(name)) {
            drop = true;
            return '';
          }
          if (v === undefined || v === null) {
            throw new PromptLibraryError(
              `${def.id}: missing value for required input "${name}"`,
            );
          }
        }
        return typeof v === 'string' ? v : JSON.stringify(v);
      });
      if (!drop) lines.push(filled);
    }
    if (lines.length > 0) out.push(lines.join('\n'));
  }
  return out.join('\n\n');
}

// ── library access ───────────────────────────────────────────────────────

const cache = new Map<string, PromptDef>();
const schemaCache = new Map<string, Record<string, unknown>>();

function read(kind: PromptKind, id: string): PromptDef {
  const key = `${kind}:${id}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const dir = promptsDir();
  const file = join(
    dir,
    kind === 'partial' ? 'partials' : '',
    `${id}${SUFFIX[kind]}`,
  );
  if (!existsSync(file)) {
    throw new PromptLibraryError(`No prompt "${id}" (expected ${file})`);
  }
  const def = parsePromptFile(readFileSync(file, 'utf8'), file, kind);
  if (def.id !== id) {
    throw new PromptLibraryError(
      `${file}: id "${def.id}" does not match the file name`,
    );
  }
  cache.set(key, def);
  return def;
}

export const loadPrompt = (id: string): PromptDef => read('prompt', id);
export const loadPartial = (id: string): PromptDef => read('partial', id);

export function loadSchema(def: PromptDef): Record<string, unknown> | null {
  if (!def.outputSchema) return null;
  const hit = schemaCache.get(def.outputSchema);
  if (hit) return hit;
  const parsed = JSON.parse(
    readFileSync(join(promptsDir(), def.outputSchema), 'utf8'),
  ) as Record<string, unknown>;
  schemaCache.set(def.outputSchema, parsed);
  return parsed;
}

/** The version string of a prompt, e.g. `sequence@1`. */
export const promptVersion = (id: string): string => loadPrompt(id).version;

/** Fills a small shared text (prompts/partials/<name>.partial.md). */
export function renderPartial(
  name: string,
  vars: Record<string, unknown> = {},
): string {
  const def = read('partial', name);
  return renderTemplate(def.system, def, vars);
}

export interface RenderOptions {
  /** Use this schema instead of the file's (only where the schema is derived in code). */
  jsonSchema?: Record<string, unknown>;
}

/**
 * The request for one prompt: system text, the user message (when the file has a `## User`
 * section; otherwise `messages` is empty and the caller adds the data message), tier, token cap,
 * JSON schema and promptVersion, exactly as the code used to build them by hand.
 */
export function renderPrompt(
  id: string,
  vars: Record<string, unknown> = {},
  opts: RenderOptions = {},
): AIGenerateOptions {
  const def = loadPrompt(id);
  const out: AIGenerateOptions = {
    system: renderTemplate(def.system, def, vars),
    messages: def.user
      ? [{ role: 'user', content: renderTemplate(def.user, def, vars) }]
      : [],
  };
  if (def.tier) out.tier = def.tier;
  if (def.maxTokens) out.maxTokens = def.maxTokens;
  const schema = opts.jsonSchema ?? loadSchema(def);
  if (schema) out.jsonSchema = schema;
  out.promptVersion = def.version;
  return out;
}

export function listPromptIds(): string[] {
  return readdirSync(promptsDir())
    .filter((f) => f.endsWith(SUFFIX.prompt))
    .map((f) => f.slice(0, -SUFFIX.prompt.length))
    .sort();
}

export function listPartialIds(): string[] {
  const dir = join(promptsDir(), 'partials');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(SUFFIX.partial))
    .map((f) => f.slice(0, -SUFFIX.partial.length))
    .sort();
}

/** Loads (and so validates the shape of) every prompt and partial. Called at app start: fail fast. */
export function loadAllPrompts(): PromptDef[] {
  listPartialIds().forEach((id) => read('partial', id));
  return listPromptIds().map(loadPrompt);
}

export function clearPromptCache(): void {
  cache.clear();
  schemaCache.clear();
}
