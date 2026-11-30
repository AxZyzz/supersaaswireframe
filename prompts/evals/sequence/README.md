# Eval: sequence

`cases.json`: 5 campaign briefs. Each generated sequence is checked by `checkSequence()` in
`apps/api/src/ai/evals/evaluate.ts` (step count, delays, personalisation tokens, spam phrases).

Run (real model, costs a few cents):

    npm run prompts:eval -- sequence

P04 (the strategic campaign builder) extends this folder: one role per email, distinct subjects, no
threading, booking link only in email 2+. Add those checks and their cases here.
