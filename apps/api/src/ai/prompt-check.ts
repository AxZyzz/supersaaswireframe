import { createHash } from 'crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join, posix, relative, resolve } from 'path';
import {
  listPartialIds,
  listPromptIds,
  loadPartial,
  loadPrompt,
  parsePromptFile,
  promptsDir,
  templateNames,
  type PromptDef,
} from './prompt-library';
import { AI_TASKS } from './router/tasks';

/**
 * The Prompt Library checks (P01). `npm run prompts:check` runs these plus the git version-bump
 * check (scripts/prompts-check.ts); Jest runs the static part on every `npm test` (and so in CI).
 */

export interface Problem {
  where: string;
  message: string;
}

const versionNumber = (version: string, id: string): number | null => {
  const m = new RegExp(`^${id}@(\\d+)$`).exec(version);
  return m ? Number(m[1]) : null;
};

function checkDef(def: PromptDef, dir: string, problems: Problem[]): void {
  const where = relative(dir, def.file).replace(/\\/g, '/');
  const bad = (message: string) => problems.push({ where, message });
  const n = versionNumber(def.version, def.id);
  if (n === null || n < 1) {
    bad(
      `version must look like "${def.id}@1", "${def.id}@2" ... (got "${def.version}")`,
    );
  } else if (!def.changelog.some((c) => c.startsWith(`${n}:`))) {
    bad(
      `changelog needs an entry for the current version, starting with "${n}:"`,
    );
  }
  const isPartial = def.file.endsWith('.partial.md');
  if (!isPartial) {
    if (!def.task)
      bad('front matter needs "task" (a router task from tasks.ts)');
    else if (!(AI_TASKS as readonly string[]).includes(def.task)) {
      bad(
        `task "${def.task}" is not in AI_TASKS (apps/api/src/ai/router/tasks.ts)`,
      );
    }
    if (def.outputSchema) {
      const schema = resolve(dir, def.outputSchema);
      if (!existsSync(schema))
        bad(`output_schema file not found: ${def.outputSchema}`);
      else {
        try {
          JSON.parse(readFileSync(schema, 'utf8'));
        } catch (e) {
          bad(`output_schema is not valid JSON: ${(e as Error).message}`);
        }
      }
    }
    if (def.eval && !existsSync(join(dir, 'evals', def.eval))) {
      bad(`eval folder not found: evals/${def.eval}`);
    }
  }
  // placeholders used == inputs declared
  const used = templateNames([def.system, def.user ?? ''].join('\n\n'));
  const declared = new Set(def.inputs.map((i) => i.name));
  for (const u of used)
    if (!declared.has(u)) bad(`{{${u}}} is used but not listed under inputs`);
  for (const d of declared)
    if (!used.has(d)) bad(`input "${d}" is listed but never used`);
  if (!def.system.trim()) bad('the System section is empty');
}

const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', 'contracts']);

function* sourceFiles(dir: string): Generator<string> {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) {
      if (!SKIP_DIRS.has(f)) yield* sourceFiles(p);
    } else if (f.endsWith('.ts') && !f.endsWith('.spec.ts')) yield p;
  }
}

/** No prompt text outside the library: setting the system field to literal text is an inline prompt. */
export function inlinePromptProblems(srcDir: string): Problem[] {
  const out: Problem[] = [];
  const re = /\bsystem:\s*[[`'"]/; // prompt-check: allow
  for (const file of sourceFiles(srcDir)) {
    const text = readFileSync(file, 'utf8');
    text.split(/\r?\n/).forEach((line, i) => {
      if (re.test(line) && !line.includes('prompt-check: allow')) {
        out.push({
          where: `${relative(srcDir, file).replace(/\\/g, '/')}:${i + 1}`,
          message: 'inline prompt text: move it into prompts/<id>.prompt.md',
        });
      }
    });
  }
  return out;
}

/** Static checks over the whole library. Returns every problem found (empty = fine). */
export function checkLibrary(opts: { srcDir?: string } = {}): Problem[] {
  const dir = promptsDir();
  const problems: Problem[] = [];
  const ids = listPromptIds();
  const defs: PromptDef[] = [];
  for (const id of ids) {
    try {
      defs.push(loadPrompt(id));
    } catch (e) {
      problems.push({
        where: `${id}.prompt.md`,
        message: (e as Error).message,
      });
    }
  }
  for (const def of defs) checkDef(def, dir, problems);
  for (const id of listPartialIds()) {
    try {
      checkDef(loadPartial(id), dir, problems);
    } catch (e) {
      problems.push({
        where: `partials/${id}.partial.md`,
        message: (e as Error).message,
      });
    }
  }
  // every schema file is used by a prompt
  const schemaDir = join(dir, 'schemas');
  if (existsSync(schemaDir)) {
    const used = new Set(defs.map((d) => d.outputSchema).filter(Boolean));
    for (const f of readdirSync(schemaDir)) {
      if (!used.has(`schemas/${f}`)) {
        problems.push({
          where: `schemas/${f}`,
          message: 'no prompt uses this schema file',
        });
      }
    }
  }
  if (opts.srcDir) problems.push(...inlinePromptProblems(opts.srcDir));
  return problems;
}

/** What counts as "the prompt changed": its text, tier, cap, task and schema content. */
export function fingerprint(def: PromptDef, schemaText: string | null): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        def.system,
        def.user,
        def.tier,
        def.maxTokens,
        def.task,
        schemaText,
      ]),
    )
    .digest('hex');
}

/** Compares the working tree with a git ref: changed text must come with a higher version. */
export function versionBumpProblems(
  read: (relPath: string) => string | null,
): Problem[] {
  const dir = promptsDir();
  const problems: Problem[] = [];
  for (const id of listPromptIds()) {
    const now = loadPrompt(id);
    const rel = `${id}.prompt.md`;
    const oldText = read(`prompts/${rel}`);
    if (oldText === null) continue; // a new prompt: nothing to compare with
    const old = parsePromptFile(oldText, rel, 'prompt');
    const schemaNow = now.outputSchema
      ? readFileSync(join(dir, now.outputSchema), 'utf8').replace(/\r\n/g, '\n')
      : null;
    const schemaOld = old.outputSchema
      ? (read(posix.normalize(`prompts/${old.outputSchema}`)) ?? '').replace(
          /\r\n/g,
          '\n',
        )
      : null;
    if (fingerprint(now, schemaNow) === fingerprint(old, schemaOld)) continue;
    const a = versionNumber(old.version, id);
    const b = versionNumber(now.version, id);
    if (a === null || b === null || b <= a) {
      problems.push({
        where: rel,
        message: `the text, tier, cap or schema changed but the version is still ${now.version} (was ${old.version}): bump it and add a changelog line`,
      });
    }
  }
  return problems;
}
