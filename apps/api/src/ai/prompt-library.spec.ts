import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { INDUSTRIES, SIZE_BANDS, TRIGGER_TYPES } from '../leads/attributes';
import { IMPORTABLE_FIELDS } from '../leads/import/import.dto';
import {
  listPromptIds,
  loadPartial,
  loadPrompt,
  loadSchema,
  parseFrontMatter,
  parsePromptFile,
  promptsDir,
  renderPrompt,
  renderTemplate,
} from './prompt-library';
import {
  checkLibrary,
  fingerprint,
  inlinePromptProblems,
  versionBumpProblems,
} from './prompt-check';
import { REPLY_CLASSES } from './prompts';

interface Case {
  name: string;
  template: string;
  inputs: string[];
  values: Record<string, unknown>;
  expected?: string;
  error?: string;
}

const cases = (
  JSON.parse(
    readFileSync(
      join(promptsDir(), 'evals', '_conformance', 'render-cases.json'),
      'utf8',
    ),
  ) as { cases: Case[] }
).cases;

const inputsOf = (names: string[]) =>
  names.map((n) =>
    n.endsWith('?')
      ? { name: n.slice(0, -1), optional: true }
      : { name: n, optional: false },
  );

describe('Prompt Library renderer (same cases as the Python renderer)', () => {
  it.each(cases.map((c) => [c.name, c] as const))('%s', (_n, c) => {
    const def = { id: 'case', inputs: inputsOf(c.inputs) };
    if (c.error) {
      expect(() => renderTemplate(c.template, def, c.values)).toThrow(c.error);
    } else {
      expect(renderTemplate(c.template, def, c.values)).toBe(c.expected);
    }
  });
});

describe('Prompt Library files', () => {
  it('the static checks pass: front matter, versions, placeholders, schemas, evals, no inline prompts', () => {
    const problems = checkLibrary({ srcDir: join(__dirname, '..') });
    expect(problems).toEqual([]);
  });

  it('every prompt id and version agree, and the version is what ai_usage will record', () => {
    for (const id of listPromptIds()) {
      const def = loadPrompt(id);
      expect(def.version).toMatch(new RegExp(`^${id}@\\d+$`));
      expect(renderPromptSafely(id).promptVersion).toBe(def.version);
    }
  });

  it('knows the 15 prompts and 3 shared partials of P01', () => {
    expect(listPromptIds()).toEqual(
      [
        'challenger-subjects',
        'classify-reply',
        'copywriter',
        'discover-finder',
        'discover-planner',
        'discover-verifier',
        'map-columns',
        'playbook-draft',
        'prospect-icp',
        'prospect-research',
        'prospect-targeted',
        'refine-email',
        'reply-draft',
        'review-analyst',
        'sequence',
      ].sort(),
    );
    for (const p of ['knowledge-block', 'hint-preamble', 'offer-fallback']) {
      expect(loadPartial(p).version).toBe(`${p}@1`);
    }
  });

  it('a missing required value fails loudly instead of sending a broken prompt', () => {
    expect(() => renderPrompt('classify-reply', {})).toThrow(
      'missing value for required input "replyBody"',
    );
  });

  it('prompt files read the same with Windows line endings', () => {
    const raw = readFileSync(
      join(promptsDir(), 'classify-reply.prompt.md'),
      'utf8',
    ).replace(/\r\n/g, '\n');
    const lf = parsePromptFile(raw, 'x', 'prompt');
    const crlf = parsePromptFile(raw.replace(/\n/g, '\r\n'), 'x', 'prompt');
    expect(crlf.system).toBe(lf.system);
    expect(crlf.user).toBe(lf.user);
  });

  it('rejects a file without front matter', () => {
    expect(() => parseFrontMatter('## System\nhi', 'bad.md')).toThrow(
      'must start with a ---',
    );
  });
});

describe('library text stays in step with the code constants it mirrors', () => {
  /** Walks a JSON schema by key path, e.g. dig('classify-reply', 'properties', 'classification', 'enum'). */
  const dig = (id: string, ...path: string[]): unknown =>
    path.reduce<unknown>(
      (node, key) => (node as Record<string, unknown>)[key],
      loadSchema(loadPrompt(id)),
    );

  it('classify-reply schema allows exactly the reply classes', () => {
    expect(
      dig('classify-reply', 'properties', 'classification', 'enum'),
    ).toEqual([...REPLY_CLASSES]);
  });

  it('map-columns lists every importable field once, and the schema allows them + ignore', () => {
    const system = loadPrompt('map-columns').system;
    for (const f of IMPORTABLE_FIELDS) {
      expect(
        system.split('\n').filter((l) => l.startsWith(`- ${f}:`)),
      ).toHaveLength(1);
    }
    expect(
      system.split('\n').filter((l) => /^- [a-zA-Z]+: /.test(l)),
    ).toHaveLength(IMPORTABLE_FIELDS.length);
    expect(
      dig(
        'map-columns',
        'properties',
        'mapping',
        'items',
        'properties',
        'field',
        'enum',
      ),
    ).toEqual([...IMPORTABLE_FIELDS, 'ignore']);
  });

  it('prospect-research schema allows exactly the industries, sizes and trigger types in code', () => {
    const p = (...k: string[]) =>
      dig('prospect-research', 'properties', ...k, 'enum');
    expect(p('industry')).toEqual([...INDUSTRIES]);
    expect(p('sizeBand')).toEqual([...SIZE_BANDS]);
    expect(p('triggers', 'items', 'properties', 'type')).toEqual([
      ...TRIGGER_TYPES,
    ]);
  });
});

describe('version-bump check', () => {
  const readNow = (rel: string) =>
    readFileSync(join(promptsDir(), '..', rel), 'utf8');

  it('passes when nothing changed', () => {
    expect(versionBumpProblems(readNow)).toEqual([]);
  });

  it('flags changed text with the same version, accepts a bump', () => {
    const edit = (version: string) => (rel: string) => {
      const t = readNow(rel);
      return rel === 'prompts/classify-reply.prompt.md'
        ? t
            .replace('You classify replies', 'You sort replies')
            .replace('version: classify-reply@1', `version: ${version}`)
        : t;
    };
    // the "old" file (edit) differs from the working tree in wording
    expect(versionBumpProblems(edit('classify-reply@1'))).toEqual([
      expect.objectContaining({ where: 'classify-reply.prompt.md' }),
    ]);
    // old version was LOWER than the current one: that counts as a proper bump
    expect(versionBumpProblems(edit('classify-reply@0'))).toEqual([]);
  });

  it('asks git for clean paths (git show cannot resolve "..")', () => {
    const asked: string[] = [];
    versionBumpProblems((rel) => {
      asked.push(rel);
      return readNow(rel);
    });
    expect(asked.length).toBeGreaterThan(15);
    expect(asked.filter((r) => r.includes('..'))).toEqual([]);
    expect(asked).toContain(
      'packages/shared/src/agents/copywriter.output.schema.json',
    );
  });

  it('a new prompt (no older copy) is fine', () => {
    expect(versionBumpProblems(() => null)).toEqual([]);
  });

  it('fingerprint changes with wording, tier or schema', () => {
    const d = loadPrompt('classify-reply');
    const base = fingerprint(d, '{}');
    expect(fingerprint({ ...d, system: `${d.system}!` }, '{}')).not.toBe(base);
    expect(fingerprint({ ...d, tier: 'powerful' }, '{}')).not.toBe(base);
    expect(fingerprint(d, '{"a":1}')).not.toBe(base);
  });
});

describe('no prompt text outside the library', () => {
  it('the real source tree has no inline prompts', () => {
    expect(inlinePromptProblems(join(__dirname, '..'))).toEqual([]);
  });

  it('the guard catches an inline prompt in a scratch folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'inline-prompt-'));
    try {
      writeFileSync(
        join(dir, 'bad.ts'),
        "export const x = { system: 'You are a helpful assistant', messages: [] };\n",
      );
      writeFileSync(
        join(dir, 'fine.ts'),
        'export const y = { system: renderedText, messages: [] };\n',
      );
      const found = inlinePromptProblems(dir);
      expect(found).toHaveLength(1);
      expect(found[0].where).toBe('bad.ts:1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** Renders with dummy values for every input, so a prompt's own wording can be inspected. */
function renderPromptSafely(id: string) {
  const def = loadPrompt(id);
  const values = Object.fromEntries(def.inputs.map((i) => [i.name, 'x']));
  return renderPrompt(id, values);
}
