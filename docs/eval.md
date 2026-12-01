# AI eval: story to form

The AI turns a story into suggested form fields. This eval gives it the 15 demo stories in
`demo/stories.json` (8 Spanish, 7 English) and compares each suggested field with the correct answer.

- **Correct:** suggested value equals the expected value. **Wrong:** a different value.
- **Missed:** expected but not suggested. **Extra:** suggested but not expected.
- **Dropped:** removed by the server's checks (no matching quote, unknown field, contact details...).
- **Time:** seconds per story on the developer's laptop (RTX 2050, 4 GB GPU), after the model is loaded.
  Older runs did not measure time.

Run it with `python server/eval/run_eval.py` (model from `server/config.json`, or e.g. `AI_MODEL=gemma3:4b`).

## Summary

| Model | Field accuracy | Time per story | Date | Method |
|---|---|---|---|---|
| `gemma2:2b` | 33/57 (58%) | 7.6 s | 2026-11-30 | 7 AI fields, gentle quote matching (provider: ollama) |
| `gemma3:4b` | 31/57 (54%) | 12.2 s | 2026-11-30 | 7 AI fields, gentle quote matching (provider: ollama) |
| `llama3.2:3b` | 28/57 (49%) | 6.9 s | 2026-11-30 | 7 AI fields, gentle quote matching (provider: ollama) |

## Results per model

<!-- model:gemma2:2b -->
### gemma2:2b (2026-11-30)

Method: 7 AI fields, gentle quote matching (provider: ollama)

**Field accuracy: 33/57 (58%)**. Wrong 21, missed 3, extra 24, dropped by the server's checks 27.

**Time per story: 7.6 s on average** (slowest 13.4 s, total 113 s).

| Story | Lang | Expected | Correct | Wrong | Missed | Extra | Dropped | Time (s) |
|---|---|---|---|---|---|---|---|---|
| S01 | es-CL | 6 | 3 | 2 | 1 | 1 | 1 | 4.4 |
| S02 | en-US | 3 | 2 | 1 | 0 | 1 | 3 | 4.6 |
| S03 | es-CL | 6 | 4 | 2 | 0 | 1 | 0 | 4.3 |
| S04 | en-US | 5 | 4 | 1 | 0 | 1 | 1 | 4.3 |
| S05 | es-CL | 3 | 2 | 1 | 0 | 3 | 1 | 5.8 |
| S06 | en-US | 4 | 2 | 2 | 0 | 1 | 2 | 3.9 |
| S07 | es-CL | 4 | 4 | 0 | 0 | 2 | 1 | 4.0 |
| S08 | en-US | 3 | 1 | 2 | 0 | 1 | 3 | 5.8 |
| S09 | es-CL | 2 | 1 | 1 | 0 | 2 | 3 | 6.7 |
| S10 | en-US | 3 | 1 | 2 | 0 | 4 | 0 | 9.9 |
| S11 | es-CL | 3 | 2 | 1 | 0 | 1 | 3 | 10.2 |
| S12 | en-US | 3 | 0 | 3 | 0 | 1 | 3 | 12.6 |
| S13 | es-CL | 5 | 4 | 1 | 0 | 0 | 2 | 10.7 |
| S14 | en-US | 2 | 1 | 1 | 0 | 3 | 2 | 12.8 |
| S15 | es-CL | 5 | 2 | 1 | 2 | 2 | 2 | 13.4 |
<!-- /model -->

<!-- model:gemma3:4b -->
### gemma3:4b (2026-11-30)

Method: 7 AI fields, gentle quote matching (provider: ollama)

**Field accuracy: 31/57 (54%)**. Wrong 18, missed 8, extra 18, dropped by the server's checks 11.

**Time per story: 12.2 s on average** (slowest 20.2 s, total 183 s).

| Story | Lang | Expected | Correct | Wrong | Missed | Extra | Dropped | Time (s) |
|---|---|---|---|---|---|---|---|---|
| S01 | es-CL | 6 | 3 | 3 | 0 | 1 | 0 | 9.4 |
| S02 | en-US | 3 | 0 | 1 | 2 | 0 | 0 | 2.3 |
| S03 | es-CL | 6 | 5 | 1 | 0 | 1 | 0 | 9.7 |
| S04 | en-US | 5 | 2 | 2 | 1 | 0 | 2 | 8.8 |
| S05 | es-CL | 3 | 2 | 1 | 0 | 1 | 1 | 9.0 |
| S06 | en-US | 4 | 3 | 1 | 0 | 1 | 2 | 12.4 |
| S07 | es-CL | 4 | 4 | 0 | 0 | 2 | 0 | 14.2 |
| S08 | en-US | 3 | 1 | 2 | 0 | 2 | 1 | 18.0 |
| S09 | es-CL | 2 | 1 | 0 | 1 | 2 | 2 | 14.0 |
| S10 | en-US | 3 | 1 | 2 | 0 | 1 | 3 | 20.2 |
| S11 | es-CL | 3 | 1 | 0 | 2 | 0 | 0 | 4.0 |
| S12 | en-US | 3 | 0 | 3 | 0 | 3 | 0 | 19.9 |
| S13 | es-CL | 5 | 4 | 1 | 0 | 1 | 0 | 18.3 |
| S14 | en-US | 2 | 0 | 0 | 2 | 1 | 0 | 3.8 |
| S15 | es-CL | 5 | 4 | 1 | 0 | 2 | 0 | 18.9 |
<!-- /model -->

<!-- model:llama3.2:3b -->
### llama3.2:3b (2026-11-30)

Method: 7 AI fields, gentle quote matching (provider: ollama)

**Field accuracy: 28/57 (49%)**. Wrong 16, missed 13, extra 24, dropped by the server's checks 12.

**Time per story: 6.9 s on average** (slowest 15.3 s, total 104 s).

| Story | Lang | Expected | Correct | Wrong | Missed | Extra | Dropped | Time (s) |
|---|---|---|---|---|---|---|---|---|
| S01 | es-CL | 6 | 1 | 2 | 3 | 1 | 1 | 4.3 |
| S02 | en-US | 3 | 2 | 1 | 0 | 1 | 1 | 4.1 |
| S03 | es-CL | 6 | 3 | 1 | 2 | 1 | 0 | 6.4 |
| S04 | en-US | 5 | 2 | 1 | 2 | 2 | 0 | 5.6 |
| S05 | es-CL | 3 | 1 | 2 | 0 | 1 | 1 | 4.6 |
| S06 | en-US | 4 | 4 | 0 | 0 | 1 | 2 | 5.4 |
| S07 | es-CL | 4 | 2 | 1 | 1 | 2 | 2 | 6.6 |
| S08 | en-US | 3 | 1 | 2 | 0 | 1 | 1 | 4.0 |
| S09 | es-CL | 2 | 1 | 1 | 0 | 4 | 1 | 9.4 |
| S10 | en-US | 3 | 1 | 2 | 0 | 1 | 1 | 5.8 |
| S11 | es-CL | 3 | 1 | 0 | 2 | 0 | 0 | 1.5 |
| S12 | en-US | 3 | 1 | 2 | 0 | 4 | 0 | 15.3 |
| S13 | es-CL | 5 | 3 | 0 | 2 | 1 | 0 | 7.7 |
| S14 | en-US | 2 | 2 | 0 | 0 | 3 | 2 | 14.3 |
| S15 | es-CL | 5 | 3 | 1 | 1 | 1 | 0 | 9.0 |
<!-- /model -->
