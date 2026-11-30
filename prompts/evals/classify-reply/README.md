# Eval: classify-reply

`cases.json`: 25 labelled replies (one expected class each, some with acceptable alternatives).
Scored by `scoreClassification()` in `apps/api/src/ai/evals/evaluate.ts`.

Run (real model, costs a few cents):

    npm run prompts:eval -- classify-reply

Pass bar: accuracy of at least 0.85 (`--min-accuracy=0.85`). Add a case here whenever a real reply is
misclassified, then re-run before you deploy a new version of the prompt.
