# Canvas copilot evaluation: browser-qwen1.5b-names at http://127.0.0.1:3918

2026-11-29 · 45 tasks · tasks in __tests__/canvasCopilot/tasks.ts

| Kind | Passed | Needed the retry | Median time |
|---|---|---|---|
| typed | 13/20 | 0 | 6.1 s |
| paraphrase | 8/12 | 0 | 7.0 s |
| multi | 5/5 | 0 | 10.6 s |
| clarify | 0/4 | 0 | 7.1 s |
| question | 3/4 | 0 | 6.1 s |

Edits that were wrong: 10 (each of these would have been shown to the person as a proposal, never applied).

| Task | Outcome | Note |
|---|---|---|
| t02 | refused | The model's answer could not be used, even after a second try: That would break the model: Flatten 2 gets 10 numbers in  |
| t03 | refused | The model's answer could not be used, even after a second try: That would break the model: Flatten 2 gets 10 numbers in  |
| t10 | refused | The model did not answer with a JSON object. |
| t12 | wrong-edit |  |
| t13 | wrong-edit |  |
| t17 | wrong-edit |  |
| t18 | wrong-edit |  |
| p01 | wrong-edit |  |
| p04 | refused | The model's answer could not be used, even after a second try: That would break the model: Flatten 2 gets 10 numbers in  |
| p06 | refused | The model's answer could not be used, even after a second try: The answer is not in the shape asked for: commands Too bi |
| p11 | wrong-edit |  |
| c01 | edited-when-it-should-not |  |
| c02 | edited-when-it-should-not |  |
| c03 | edited-when-it-should-not |  |
| c04 | no-edit | The model's answer could not be used, even after a second try: That would break the model: Flatten 2 gets 10 numbers in  |
| q01 | edited-when-it-should-not |  |
