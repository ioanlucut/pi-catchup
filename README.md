# pi-catchup

Lost track of what your [Pi](https://github.com/earendil-works/pi) agent just did? `/catchup` turns its last answer, or any concept you name, into a short lesson in the terminal.

```text
last answer or a topic ──▶ one model call, no tools ──▶ lesson panel
                                                         1 Map      the rule as a diagram
                                                         2 Steps    input ─▶ action ─▶ output
                                                         3 Example  one worked case
                                                         4 Check    predict, then see the answer
                                                         5 Source   the original text
```

| `Steps`: one operation at a time, tied to the map | `Check`: commit a prediction, then see the answer |
| --- | --- |
| ![Steps view](docs/steps.png) | ![Check view after a missed prediction](docs/check.png) |

```sh
pi install git:github.com/ioanlucut/pi-catchup
```

Then `/reload` in Pi.

[![test](https://github.com/ioanlucut/pi-catchup/actions/workflows/test.yml/badge.svg)](https://github.com/ioanlucut/pi-catchup/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A long answer you skimmed becomes a lesson you can check: the quiz scores your predictions, so you know whether you understood it or only read it.

## Use

```text
/catchup            # a lesson about the latest answer in this session
/catchup caching    # a lesson about a concept; sends no session history
```

## Views

| Key | View | What you get |
| --- | --- | --- |
| `1` | `Map` | One rule and a text diagram; each `[n]` marker ties a row to step `n`. |
| `2` | `Steps` | One operation at a time: the map cropped to the current row, then `Input` → action → `Output`. |
| `3` | `Example` | One worked example and a one-variable experiment; code is labelled runnable or pseudocode, and results are predicted, never executed. |
| `4` | `Check` | Predict the outcome with `a`–`d` before the answer shows; scored `✓` / `✗`. |
| `5` | `Source` | The original answer or topic, also while the lesson generates or after it fails. |

The tab bar shows progress: `●` visited steps, `◉` the current one, `✓n/m` right predictions.

## Keys

| Key | Action |
| --- | --- |
| `Tab` / `Shift+Tab` | next / previous view |
| `←` `→` or `h` `l` | previous / next step in `Steps` or question in `Check`; in other views, previous / next view |
| `↑` `↓` or `k` `j`, `PageUp` `PageDown`, `Home` `End`, mouse wheel | scroll |
| `Enter` | details in `Steps`; reveal the answer in `Check` (that check is then not scored) |
| `a`–`d` | commit a prediction; the first pick is final |
| `?` | ask a follow-up; the lesson is revised around it. After a miss, it is prefilled with your pick and the right answer. |
| `r` | retry the latest request |
| `Esc` | close the follow-up input, then the viewer (cancels a pending model call) |
| `q` (outside the follow-up input), `Ctrl+C` | close the viewer; the main agent keeps running |

Scrolling, switching views, revealing, predicting, and resizing make no model calls.

## What is sent to the model

- Only the selected answer or topic, your follow-up question, and the previous lesson, if any. Tool results, thinking, system instructions, skills, and the rest of the session stay out.
- The call uses your active model and provider at low reasoning. Your session's model and thinking level do not change.
- The call has no tools, files, or browser. Generated examples are not evidence that code ran.
- Input and output are size-limited, responses are validated, terminal control characters are stripped, and each call times out after two minutes. A long source is marked as truncated for the model; the `Source` view keeps it whole.
- The footer shows the call's tokens and cost. Pi's `/session` totals do not include them.
- Lessons live in memory while the viewer is open. Nothing is written to disk or to the session.

## Rendering

The viewer uses Pi's own components and the active theme, including `system`; a theme switch updates an open viewer. Diagrams are plain text with box-drawing characters, so no browser or renderer is needed.

## Credits

The lesson format draws on these skills; the extension sends its own distilled instructions (see `LESSON_PROMPT` in [`lesson.ts`](lesson.ts)), not the skill files:

- The [teach](https://github.com/mattpocock/skills/tree/abeeaf95660ba9e8b7c753eb38f441ca707a8823/skills/productivity/teach) and [writing-for-agents](https://github.com/mattpocock/skills/tree/abeeaf95660ba9e8b7c753eb38f441ca707a8823/skills/productivity/writing-for-agents) skills: retrieval practice, ordered steps with clear completion criteria.
- The [show-me](https://github.com/humanlayer/skills/tree/4d69d20f6e9b57b4fcf0d501ccfb1be961f0f329/plugins/show-me/skills/show-me) skill: choosing the smallest view that makes the point.
- My own explanation skills: mental models in plain prose, stable examples with one-variable experiments, and walking a change in causal order.

## Develop

```sh
npm ci
npm run typecheck
npm test                                        # unit tests with coverage floors
npm install --global @earendil-works/pi-coding-agent
npm run test:integration                        # loads the extension in a real Pi session
```

## License

[MIT](LICENSE)
