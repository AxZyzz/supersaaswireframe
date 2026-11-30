/**
 * `npm run prompts:check` (P01): validates the Prompt Library.
 *
 *   npm run prompts:check -w apps/api                 # static checks + version-bump check against git
 *   npm run prompts:check -w apps/api -- --base=main  # compare with another branch/commit
 *
 * Static checks: front matter, version + changelog, placeholders vs inputs, schema files, eval
 * folders, task names, no inline prompts in the code. Version-bump check: if a prompt's text, tier,
 * token cap or schema differs from the base (default: origin/google-stack, else google-stack), its
 * version must be higher. Jest runs the static part on every `npm test`.
 */
import { execFileSync } from 'child_process';
import { join } from 'path';
import { checkLibrary, versionBumpProblems } from '../src/ai/prompt-check';
import {
  listPartialIds,
  listPromptIds,
  loadPrompt,
  promptsDir,
} from '../src/ai/prompt-library';

function git(args: string[], cwd: string): string | null {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

function main() {
  const dir = promptsDir();
  const problems = checkLibrary({ srcDir: join(__dirname, '..', 'src') });

  const root = git(['rev-parse', '--show-toplevel'], dir)?.trim() ?? null;
  const baseArg = process.argv.find((a) => a.startsWith('--base='));
  const candidates = [
    baseArg?.split('=')[1],
    process.env.PROMPTS_BASE,
    'origin/google-stack',
    'google-stack',
  ].filter((c): c is string => !!c);
  const base = root
    ? candidates.find((c) => git(['rev-parse', '--verify', '-q', c], root))
    : undefined;
  // Compare with the base branch (what is already shipped) AND with HEAD (so an edit that is not
  // committed yet is caught too).
  const bases = root
    ? [...new Set([base, 'HEAD'].filter((b): b is string => !!b))]
    : [];
  if (root && bases.length > 0) {
    for (const ref of bases) {
      problems.push(
        ...versionBumpProblems((rel) => git(['show', `${ref}:${rel}`], root)),
      );
    }
    console.log(`Version-bump check against ${bases.join(' and ')}.`);
  } else {
    console.log(
      'Version-bump check skipped: no git base found (pass --base=<ref> or set PROMPTS_BASE).',
    );
  }

  console.log(
    `\n${listPromptIds().length} prompts, ${listPartialIds().length} shared partials:`,
  );
  for (const id of listPromptIds()) {
    const d = loadPrompt(id);
    console.log(
      `  ${d.version.padEnd(28)} task=${(d.task ?? '-').padEnd(24)} eval=${d.eval ?? 'none'}`,
    );
  }

  if (problems.length) {
    console.error(`\n${problems.length} problem(s):`);
    for (const p of problems) console.error(`  ✗ ${p.where}: ${p.message}`);
    process.exitCode = 1;
    return;
  }
  console.log('\nOK: the Prompt Library is consistent.');
}

main();
