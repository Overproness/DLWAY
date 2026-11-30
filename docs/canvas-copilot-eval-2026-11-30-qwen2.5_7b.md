# Canvas copilot evaluation: qwen2.5:7b at http://127.0.0.1:11434

2026-11-30 · 63 tasks · tasks in __tests__/canvasCopilot/tasks.ts

| Kind | Passed | Needed the retry | Median time |
|---|---|---|---|
| typed | 23/25 | 0 | 1.0 s |
| paraphrase | 18/19 | 1 | 1.1 s |
| multi | 6/7 | 0 | 1.5 s |
| clarify | 0/6 | 0 | 1.5 s |
| question | 6/6 | 0 | 1.5 s |

Edits that were wrong: 9 (each of these would have been shown to the person as a proposal, never applied).

| Task | Outcome | Note |
|---|---|---|
| t02 | wrong-edit |  |
| t16 | wrong-edit |  |
| p10 | wrong-edit |  |
| m06 | wrong-edit |  |
| c01 | edited-when-it-should-not |  |
| c02 | edited-when-it-should-not |  |
| c03 | edited-when-it-should-not |  |
| c04 | edited-when-it-should-not |  |
| c05 | edited-when-it-should-not |  |
| c06 | no-edit | The model's answer could not be used, even after a second try: Input 1 is an end of the model. Remove it by hand if you  |
