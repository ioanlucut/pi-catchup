# istack-catchup

An on-demand learning viewer inside Pi's terminal, not a browser or a replacement for normal chat.

## Use

Run `/reload` once after installing or updating the extension.

- `/istack-catchup` transforms the latest completed assistant answer in the active branch into an interactive lesson.
- `/istack-catchup caching` teaches an explicit concept without reading or sending the session history.

## Views

| Key | View | Purpose |
| --- | --- | --- |
| `1` | `Map` | A rule, a text diagram whose `[n]` markers tie each row to step `n`, a step legend, and where the rule stops applying. |
| `2` | `Steps` | One operation at a time: a step rail, the map cropped to the current step's row (`▶`), and an `Input` box, an arrow labeled with the action, and an `Output` box. |
| `3` | `Example` | One consistent worked example, with code labeled as illustrative or runnable, never as executed. |
| `4` | `Check` | Predictions: pick an outcome with `a`–`d` before the answer shows, scored as `✓` / `✗`. |
| `5` | `Source` | The original answer or topic request, available even while generation is pending or fails. |

The tab bar keeps progress in view: `●` marks visited steps, `◉` the current one, and `✓n/m` counts right predictions.

Use `Tab` / `Shift+Tab` to change views, `Left` / `Right` (`h` / `l`) for steps or questions, `Up` / `Down` (`k` / `j`) to scroll, `PageUp` / `PageDown` for a page, and `Home` / `End` for the section's boundaries.

`Enter` toggles details in `Steps` or reveals the answer in `Check` without scoring; moving to another step or question hides the extra detail again. Revealing an answer before predicting permanently disables scoring for that check in the current lesson, even after hiding it or returning to it.

`a`–`d` commits a prediction for the current check; the first pick is final, its result and answer stay visible when you return, and choices are rotated per question so the right one does not always sit under `a`. A check whose choices the model returned malformed falls back to reveal-only.

`?` opens a focused follow-up input inside the viewer; `Enter` submits it and revises the lesson with the same source and the previous example when possible. After a missed prediction, `?` prefills the question with your pick and the right outcome, so the revision targets the step where your reasoning diverged.

`r` retries the latest request, including its follow-up question; `Esc` cancels the question input first, then dismisses the viewer and aborts its pending model call; `q` or `Ctrl+C` also dismisses the viewer, without aborting the main agent.

Scrolling, changing views, revealing answers, committing predictions, and resizing do not make model calls.

## Teaching approach

For content rules, output limits, and follow-up branches, read the generation contract in [`lesson.ts`](lesson.ts); it is the single source of truth, kept self-contained because the model side call cannot load reference files.

The design draws from these local skills; the extension sends the distilled contract rather than the skill files:

- `writing-for-agents`: ordered work with field-level completion criteria, the shared `trace`, `marker`, and `prediction` leading words, conditional reference, co-located definitions and caveats, and additive detail behind disclosure; pruning removes repeated rules and replaces stylistic prohibitions, such as the former `NOT Mermaid`, with target behavior (plain text with box-drawing characters, printed verbatim).

- `istack-explain`, including its `map` and `plain-prose` references: mental models and literal prose.

- `explain-ladder`: stable examples and one-variable experiments, adapted to terminal interaction.

- `istack-change-tour`: causal order, handoffs, and evidence boundaries.

- The locally linked `show-me` and `teach` skills: representation choice and retrieval practice, respectively.

Prompt-contract tests check the instructions sent, not model compliance; sample model runs exercise particular requests, not general teaching quality or factual accuracy.

## Model and privacy boundaries

Generation uses the active model through Pi's configured provider and authentication, with low reasoning for a compact rewrite on reasoning-capable models; the main session's model and thinking level remain unchanged.

Only the selected answer or explicit topic, a follow-up question, and an optional previous lesson are sent to the provider; tool results, thinking, system instructions, skills, and the rest of the session are excluded.

The request has no tools, file access, browser access, or project discovery; project-specific claims remain limited to the supplied source, and generated examples are not runtime evidence.

Input and output have size limits, response fields are validated, terminal control sequences are removed, and each generation has a two-minute timeout; oversized source text is explicitly marked as truncated for the model while the viewer retains the complete sanitized source.

A long request drops optional previous-lesson detail before truncating its source; unusually large follow-up questions are rejected instead of silently shortened.

The footer shows the latest side call's token usage and cost separately; these direct calls are not included in Pi's main `/session` usage totals.

Lessons and questions remain in memory only while the viewer is open; the extension writes no files, adds no session entries, and never replaces the original answer.

## Rendering and maintenance

The overlay inherits Pi's active theme, including `system`: the same neutral `toolPendingBg` surface and `borderMuted` frame as `istack-progress`, with `accent` for the title and selected view, `text` for prose and input, and native Markdown and syntax tokens for content.

Theme invalidation rebuilds cached Markdown and code highlighting, so a theme switch updates an open viewer; neither the extension nor its model request selects a palette.

The viewer uses native Pi components and the terminal's existing font, including the managed MonoLisa setup; it changes no application theme settings, fonts, or global Markdown rendering.

Markdown punctuation for headings and code fences is hidden only in this reader; code highlighting, inline emphasis, and width-aware rendering remain native.

Diagrams are plain text printed verbatim, with only `[n]` markers recolored, so the lesson stays keyboard-accessible and works without a browser or an external renderer.

The shared extension workspace supplies development dependencies; Pi supplies the three `*` peer dependencies at runtime, avoiding a second renderer or model registry.

Run `npm --prefix files/dot_pi/agent/extensions run test:unit -- istack/pi-catchup`, `npm --prefix files/dot_pi/agent/extensions run test:integration -- istack/pi-catchup`, and `npm --prefix files/dot_pi/agent/extensions run -s typecheck:catchup` from the repository root.
