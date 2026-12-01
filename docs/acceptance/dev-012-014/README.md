# DEV-012–014 acceptance evidence

Status: implemented and locally verified on 2026-12-01; owner acceptance pending.

## What to check

- `/settings`: AI is off by default and requires an explicit consent control.
- `/focus` one-sentence capture immediately saves the original text, parses it into a filled task card, and can create the task with one click.
- Quick-capture AI fills a useful task category such as 工作 or 學業 when it can be inferred.
- `/inbox`: “整理成草稿” produces editable title, category, commitment, estimate, real deadline and suggested target date fields.
- Confirming a work item from the inbox defaults it to a personal, ready task; invitation items remain unaccepted until the user chooses otherwise.
- A relative date such as “下星期三” is shown as the resolved local date before the user saves it.
- `/focus`: the task-segmentation helper is removed; the card provides “完成任務” and “結束專注”.
- The recommendation reason is reduced to one short sentence, and a blunt Cantonese nudge appears below the task title.
- “換句鬧我” requests a new AI-generated nudge. Every nudge must contain Cantonese profanity; sanitised or invalid output falls back to a profane local sentence.
- Ending focus without completion requires a progress note, which is saved in its own database record.
- With AI disabled, unavailable, rate-limited, timed out or invalid, the same workflows return deterministic local results.

## Automated evidence

| Check | Result |
| --- | --- |
| `pnpm lint` | PASS |
| `pnpm typecheck` | PASS |
| `pnpm test` | PASS, 59/59 |
| `pnpm test:ai` | PASS, editable draft, owner isolation, AI limits, completion and progress notes |
| `pnpm exec supabase db lint --local` | PASS, no schema errors |
| `pnpm exec next build --webpack` | PASS |
| Playwright desktop and mobile | PASS, 20/20 including automatic quick-capture parsing, one-click creation and focus outcomes |
| Live DeepSeek probe | PASS; quick capture filled category 工作 and resolved “下星期五” to 2026-12-11, the nudge refresh returned a different sharper Cantonese roast, progress was saved and a task was completed |

## Visual evidence

- [Editable draft, desktop](ai-draft-desktop.png)
- [Editable draft, mobile](ai-draft-mobile.png)
- [Focus outcome actions, desktop](focus-outcome-actions-desktop.png)
- [Focus outcome actions, mobile](focus-outcome-actions-mobile.png)
- [Progress note form, desktop](focus-outcome-desktop.png)
- [Progress saved, desktop](focus-progress-saved-desktop.png)
- [Live AI filled quick-capture card](live-quick-capture-desktop.png)
- [Quick-capture filled card, desktop](quick-capture-filled-desktop.png)
- [Quick-capture filled card, mobile](quick-capture-filled-mobile.png)
- [AI-filled category in task editor, desktop](quick-capture-category-desktop.png)
- [December 3 work appears in Focus instead of no-action](dec3-recommendation-desktop.png)
## 2026-12-02 profanity update

The owner requested stronger language. The provider prompt now allows and requires
one of the Cantonese profane terms 屌, 撚 or 仆街. Validation rejects a sanitised
AI sentence, and the local fallback also contains profanity. This applies only to
the procrastination reminder and still excludes protected-group slurs, explicit
threats, sexual violence and encouragement of self-harm or suicide.

Live DeepSeek output after the update:

> 屌，12月1號就交貨，你仲磨磨蹭蹭唔開工，份簡報撚都未掂，到時仆街收場係你自己攞嚟。

The screenshot is intentionally excluded because it also contained a personal
task title.

## Known limits

- The live probe is one successful sample; it does not measure latency percentiles or provider failure frequency.
- AI usage limits are enforced server-side per FOCUS user, using the profile-local date.
- Safari, iPhone PWA installation, staging/production migrations and deployment remain `NOT RUN` for these nodes.
- This work does not create work sessions or persist a timer; those belong to DEV-015.
