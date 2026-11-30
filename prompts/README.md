# Prompt Library

Every AI prompt Expelly uses is a plain file in this folder. The prompts are the product's edge, so they
live **only in this private repo**: they are not editable in the app, not sent to any prompt-management
service, and not copied into the vault (the vault note `Products/SuperSaaS/Prompt Library.md` lists ids,
versions and file paths, never the text).

## What is in here

| Path | What |
|---|---|
| `<id>.prompt.md` | One prompt: front matter (version, task, tier, inputs...) + `## System` + `## User` |
| `partials/*.partial.md` | Small shared pieces (the "business context" block, the "treat learnings as hints" sentence) |
| `schemas/<id>.schema.json` | The JSON shape the model must answer in |
| `evals/<id>/` | Test cases that judge the real model's answer (`classify-reply`, `sequence` today) |
| `evals/_conformance/render-cases.json` | Cases that prove the TypeScript and Python fillers behave the same |

The API reads these files at start-up (`apps/api/src/ai/prompt-library.ts`, copied into the image by
`apps/api/Dockerfile`). The Python agents read the same files (`apps/agents/expelly_agents/prompt_library.py`).
If a file is broken or missing, the API refuses to start instead of failing on a customer.

## The file format

```
---
id: sequence                         # same as the file name
version: sequence@2                  # id@number, shown in logs and in ai_usage
task: campaign_build                 # which model-router task runs it (apps/api/src/ai/router/tasks.ts)
tier: powerful                       # fast | balanced | powerful (optional)
max_tokens: 4000                     # answer cap (optional)
output_schema: schemas/sequence.schema.json
owner: Aman
eval: sequence                       # folder under evals/, or none
inputs:                              # every {{name}} used below; name? = optional
  - goal
  - audience?
changelog:
  - "1: first version"
  - "2: email 1 never asks for a call"
---
Free notes for humans go here (ignored by the loader).

## System
...text the model is told...

## User
...the message that carries the data...
```

### Placeholders

- `{{name}}` is filled in by the code. If a **required** input is missing the app throws instead of sending a broken prompt.
- An **optional** input (`name?`) that is empty drops its whole **line**. A paragraph (text between blank lines) whose lines all
  dropped disappears, blank line included. That is how "Sign off as {{senderName}}." vanishes when there is no name.
- `{{#if flag}}this{{else}}that{{/if}}` chooses between two bits of text inside one paragraph. No nesting.
- Values are put in as they are and never re-read, so a lead's reply that contains `{{` is harmless.
- `{single braces}` are plain text (merge tokens like `{first_name|there}` are just words to the loader).

Today's prompts keep one oddity on purpose: some system texts have **a blank line after every sentence**, because that is how
the code built them and P01 changed no wording. Tidy them with a version bump when you next edit that prompt.

## How to change a prompt

1. Edit the `## System` / `## User` text in `prompts/<id>.prompt.md` (or its schema file).
2. In the same file, **bump `version`** (`sequence@1` becomes `sequence@2`) and add a `changelog` line starting with the new number.
3. Run `npm run prompts:check`. It checks the front matter, that every placeholder is listed, that schemas and eval folders exist,
   that no prompt text sits in the code, and that **the version went up if the wording, tier, cap or schema changed** (compared with git).
4. If the prompt has an eval, run it against the real model (costs a few cents):
   `npm run prompts:eval -- classify-reply` (or `sequence`). Compare with the last run before you ship.
5. Run `npm test`. `prompt-snapshots.spec.ts` will fail because the wording changed, which is the point: read the diff, then accept it
   with `npm test -w apps/api -- prompt-snapshots -u`. Commit the snapshot with the prompt.
6. Deploy (see `docs/DEPLOY-GCP.md`). The API picks the new text up with the new image.
   **The ADK agents** (copywriter, review analyst, discover) only pick it up when redeployed to Agent Engine:
   `deploy/deploy_agent_engine.py` copies this folder into the agent package for you.

Check live behaviour afterwards: every AI call records `prompt_version` (in `ai_usage` and in the `ai_route` log line), so you can
see which version produced which output.

## Adding a prompt

Copy the closest file, give it an `id`, list its `inputs`, add a schema, pick a `task` that exists in `tasks.ts`, write a changelog `1:` line,
run `npm run prompts:check`. The code calls it with `renderPrompt('<id>', { ...values })` (API) or `render_system('<id>', ...)` (agents).
Never type prompt text into a `.ts` or `.py` file: `prompts:check` and `npm test` fail if you do.

## The two renderers must agree

`evals/_conformance/render-cases.json` is run by both `apps/api/src/ai/prompt-library.spec.ts` and `apps/agents/tests/test_prompt_library.py`.
If you change the template language, change both files and add a case.
