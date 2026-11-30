# Canvas copilot evaluation: browser-qwen1.5b at http://127.0.0.1:3918

2026-11-29 · 45 tasks · tasks in __tests__/canvasCopilot/tasks.ts

| Kind | Passed | Needed the retry | Median time |
|---|---|---|---|
| typed | 12/20 | 0 | 6.2 s |
| paraphrase | 7/12 | 0 | 6.9 s |
| multi | 5/5 | 0 | 11.2 s |
| clarify | 0/4 | 0 | 8.2 s |
| question | 3/4 | 0 | 7.0 s |

Edits that were wrong: 9 (each of these would have been shown to the person as a proposal, never applied).

| Task | Outcome | Note |
|---|---|---|
| t02 | refused | The model's answer could not be used, even after a second try: Command 1 (block): a block takes filters, kernel, classes |
| t03 | refused | The model's answer could not be used, even after a second try: Command 1 (block): a block takes filters, kernel, classes |
| t10 | refused | The model did not answer with a JSON object. |
| t11 | refused | The model's answer could not be used, even after a second try: Command 1 (add): “Dense 3” is not a kind of layer. Use on |
| t12 | wrong-edit |  |
| t13 | wrong-edit |  |
| t17 | wrong-edit |  |
| t18 | wrong-edit |  |
| p01 | wrong-edit |  |
| p04 | refused | The model's answer could not be used, even after a second try: Command 1 (block): a block takes filters, kernel, classes |
| p06 | refused | The model's answer could not be used, even after a second try: The answer is not in the shape asked for: commands Too bi |
| p07 | refused | The model's answer could not be used, even after a second try: Command 1 (add): “Dense 4” is not a kind of layer. Use on |
| p11 | refused | The model's answer could not be used, even after a second try: Command 1 (add): “Conv2D 1” is not a kind of layer. Use o |
| c01 | edited-when-it-should-not |  |
| c02 | edited-when-it-should-not |  |
| c03 | edited-when-it-should-not |  |
| c04 | no-edit | The model's answer could not be used, even after a second try: That would break the model: Flatten 2 gets 10 numbers in  |
| q01 | edited-when-it-should-not |  |
