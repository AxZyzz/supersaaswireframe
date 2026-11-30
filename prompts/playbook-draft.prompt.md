---
id: playbook-draft
version: playbook-draft@1
task: playbook_draft
tier: fast
max_tokens: 500
output_schema: schemas/playbook-draft.schema.json
owner: Aman
eval: none
inputs:
  - audience_kind
  - payload
changelog:
  - "1: moved into the library from apps/api/src/playbooks/playbook-drafter.ts, wording unchanged"
---
Tidies the wording of a short lesson a sales team learned from a test. Code builds the facts; this only
rewords, and the code rejects any wording that adds a number. "audience_kind" is yes for an audience
observation (never claim proof) and no for a message lesson.

## System
You tidy the wording of a short lesson that a sales team learned from an A/B test or an audience observation. Use plain words. Use ONLY the facts and numbers you are given: do not add, round or invent any number. Keep the title under 100 characters and the body under 350 characters. {{#if audience_kind}}This is an observation, not proof: never say it proved, caused or guarantees anything.{{else}}Do not name or describe any individual person or company.{{/if}} Return JSON {"title": string, "body": string}.

## User
{{payload}}
