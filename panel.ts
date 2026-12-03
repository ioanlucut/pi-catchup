import { getMarkdownTheme, type Theme, type ThemeColor } from '@earendil-works/pi-coding-agent';
import {
  Input,
  Key,
  Markdown,
  matchesKey,
  truncateToWidth,
  visibleWidth,
  type Component,
  type Focusable,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from '@earendil-works/pi-tui';
import { terminalText, type Lesson, type LessonResult, type LessonSource } from './lesson.js';

const TABS = ['Map', 'Steps', 'Example', 'Check', 'Source'] as const;
type Tab = typeof TABS[number];
type Check = Lesson['checks'][number];
const FRAME_ROWS = 7;
const PANEL_HEIGHT_RATIO = 0.9;
// Match the status viewer's neutral surface; custom-message colors can tint the whole lesson.
const PANEL_BACKGROUND = 'toolPendingBg';
const PANEL_BORDER = 'borderMuted';
const CONTROLS = 'Tab views · ←/→ step · ↑/↓ scroll · a–d predict · Enter reveal · ? ask · Esc close';
const CHOICE_KEYS = ['a', 'b', 'c', 'd'];
// A marker `[n]` on a diagram row ties that row to step n; see the generation contract in lesson.ts.
const MARKER = /(\[[1-9]\])/;
// Rows of diagram kept around the current step, so the steps view keeps the trace card in sight.
const MINIMAP_ROWS = 7;

export class CatchupPanel implements Component, Focusable {
  private lesson?: Lesson;
  private tab: Tab = 'Map';
  private step = 0;
  private check = 0;
  private detailsVisible = false;
  private answerVisible = false;
  private revealedChecks = new Set<number>();
  private visited = new Set<number>();
  // Committed predictions: check index → original choice index; a prediction is final once made.
  private picks = new Map<number, number>();
  private scroll = 0;
  private maxScroll = 0;
  private viewportRows = 1;
  private pending = true;
  private error = '';
  private usage = '';
  private asking = false;
  private input = new Input({
    prompt: 'Ask: ',
    placeholder: 'What is still unclear?',
    placeholderStyle: (text) => this.theme.fg('muted', text),
  });
  private body?: { key: string; lines: string[] };
  private hasFocus = false;

  constructor(
    private readonly source: LessonSource,
    private readonly theme: Pick<Theme, 'fg' | 'bg' | 'bold'>,
    private readonly tui: TUI,
    private readonly close: () => void,
    private readonly ask: (question: string) => void,
    private readonly abort: () => void,
  ) {
    this.input.onEscape = () => {
      this.asking = false;
      this.input.focused = false;
    };
    this.input.onSubmit = (value) => {
      if (!value.trim()) return;
      this.asking = false;
      this.input.focused = false;
      this.ask(value.trim());
      this.input.setValue('');
    };
  }

  get focused(): boolean { return this.hasFocus; }
  set focused(value: boolean) {
    this.hasFocus = value;
    this.input.focused = value && this.asking;
  }

  get currentLesson(): Lesson | undefined { return this.lesson; }

  setPending(): void {
    this.pending = true;
    this.error = '';
    this.changed();
  }

  setLesson(result: LessonResult): void {
    this.lesson = result.lesson;
    this.usage = `${result.usage.totalTokens} tokens · $${result.usage.cost.total.toFixed(4)} (side call)`;
    this.pending = false;
    this.error = '';
    this.step = 0;
    this.check = 0;
    this.detailsVisible = false;
    this.answerVisible = false;
    this.visited.clear();
    this.picks.clear();
    this.revealedChecks.clear();
    this.tab = 'Map';
    this.changed();
  }

  setError(error: string): void {
    this.error = terminalText(error);
    this.pending = false;
    this.changed();
  }

  handleInput(data: string): void {
    if (matchesKey(data, Key.ctrl('c'))) {
      this.close();
      return;
    }
    if (this.asking) {
      this.input.handleInput(data);
      this.tui.requestRender();
      return;
    }
    if (matchesKey(data, Key.escape) || data === 'q') {
      this.close();
      return;
    }
    const number = Number(data);
    if (/^[1-5]$/.test(data)) {
      this.tab = TABS[number - 1];
      this.changed();
      return;
    }
    if (matchesKey(data, Key.tab) || matchesKey(data, Key.shift('tab'))) {
      const direction = matchesKey(data, Key.tab) ? 1 : -1;
      this.tab = TABS[(TABS.indexOf(this.tab) + direction + TABS.length) % TABS.length];
      this.changed();
      return;
    }
    if (matchesKey(data, Key.up) || data === 'k') this.scrollBy(-1);
    else if (matchesKey(data, Key.down) || data === 'j') this.scrollBy(1);
    else if (matchesKey(data, Key.pageUp)) this.scrollBy(-this.viewportRows);
    else if (matchesKey(data, Key.pageDown)) this.scrollBy(this.viewportRows);
    else if (matchesKey(data, Key.home)) this.scrollBy(-this.maxScroll);
    else if (matchesKey(data, Key.end)) this.scrollBy(this.maxScroll);
    else if (matchesKey(data, Key.left) || data === 'h') this.move(-1);
    else if (matchesKey(data, Key.right) || data === 'l') this.move(1);
    else if (matchesKey(data, Key.enter)) {
      if (this.tab === 'Steps') this.detailsVisible = !this.detailsVisible;
      if (this.tab === 'Check') {
        this.answerVisible = !this.answerVisible;
        if (this.answerVisible && this.lesson) this.revealedChecks.add(this.check);
      }
      this.changed();
    } else if (CHOICE_KEYS.includes(data) && this.tab === 'Check') this.predict(CHOICE_KEYS.indexOf(data));
    else if (data === '?' && !this.pending && this.lesson) {
      this.asking = true;
      this.input.setValue('');
      const missed = this.missedPrediction();
      // Bracketed paste leaves the cursor after the prefilled text, ready to edit or submit.
      if (missed) this.input.handleInput(`\u001b[200~${missed}\u001b[201~`);
      this.input.focused = this.hasFocus;
      this.tui.requestRender();
    } else if (data === 'r' && !this.pending) this.ask('');
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== 'wheel') return undefined;
    this.scrollBy(event.wheelDelta ?? 0);
    return { handled: true, render: true };
  }

  render(width: number): string[] {
    if (width <= 0) return [];
    const rows = Math.max(1, Math.floor(this.tui.terminal.rows * PANEL_HEIGHT_RATIO));
    const compact = rows <= FRAME_ROWS || width < 12;
    const contentWidth = Math.max(1, width - (compact ? 0 : 4));
    const body = this.renderBody(contentWidth);
    this.viewportRows = Math.max(1, rows - (compact ? 3 : FRAME_ROWS));
    this.maxScroll = Math.max(0, body.length - this.viewportRows);
    this.scroll = Math.min(this.scroll, this.maxScroll);
    const visible = body.slice(this.scroll, this.scroll + this.viewportRows);
    while (visible.length < this.viewportRows) visible.push('');
    const viewLabel = width < 80 ? `${this.tab} · ` : '';
    const title = ` catchup · ${viewLabel}${this.lesson?.title ?? (this.source.kind === 'topic' ? this.source.text : 'Last answer')} `.replace(/\s+/g, ' ');
    const styledTitle = this.theme.fg('accent', this.theme.bold(truncateToWidth(title, contentWidth, '…', false)));
    const tabs = TABS.map((tab, index) => {
      const label = `${index + 1} ${tab}`;
      const name = tab === this.tab ? this.theme.fg('accent', this.theme.bold(`[${label}]`)) : this.theme.fg('muted', label);
      const badge = this.badge(tab);
      return badge ? `${name} ${badge}` : name;
    }).join('  ');
    const status = this.pending
      ? 'Building lesson with your active model… · Esc cancels only this view'
      : this.error ? `Error: ${this.error}` : `AI-generated · not executed · ${this.usage}`;
    const controls = this.asking
      ? this.theme.fg('text', this.input.render(contentWidth)[0])
      : this.theme.fg('dim', width < 60 ? '1–5 · ←→ · ↑↓ · a–d · Enter · ? · Esc' : width < 90 ? '1–5 views · ←→ step · ↑↓ scroll · a–d predict · Enter · ? · Esc' : CONTROLS);
    if (compact) return [styledTitle, ...visible, controls].slice(0, rows).map((line) => this.surface(line, width));
    const scrollHint = this.maxScroll > 0 ? `${this.scroll + 1}–${Math.min(body.length, this.scroll + this.viewportRows)}/${body.length} lines · ` : '';
    const rule = '─'.repeat(Math.max(0, width - 2));
    return [
      this.theme.fg(PANEL_BORDER, `╭${rule}╮`),
      this.row(styledTitle, width),
      this.row(tabs, width),
      this.theme.fg(PANEL_BORDER, `├${rule}┤`),
      ...visible.map((line) => this.row(line, width)),
      this.row(this.theme.fg(this.error ? 'error' : 'muted', `${scrollHint}${status}`.replace(/\s+/g, ' ')), width),
      this.row(controls, width),
      this.theme.fg(PANEL_BORDER, `╰${rule}╯`),
    ].map((line) => this.surface(line, width));
  }

  invalidate(): void {
    this.body = undefined;
    this.input.invalidate();
  }

  dispose(): void { this.abort(); }

  private changed(): void {
    this.scroll = 0;
    this.body = undefined;
    this.tui.requestRender();
  }

  private scrollBy(delta: number): void {
    this.scroll = Math.max(0, Math.min(this.maxScroll, this.scroll + delta));
    this.tui.requestRender();
  }

  private move(delta: number): void {
    if (!this.lesson) return;
    if (this.tab === 'Steps') {
      this.step = Math.max(0, Math.min(this.lesson.steps.length - 1, this.step + delta));
      this.detailsVisible = false;
    } else if (this.tab === 'Check') {
      this.check = Math.max(0, Math.min(this.lesson.checks.length - 1, this.check + delta));
      this.answerVisible = false;
    } else {
      this.tab = TABS[(TABS.indexOf(this.tab) + delta + TABS.length) % TABS.length];
    }
    this.changed();
  }

  /** Commits the prediction shown under `letter`; a check accepts one prediction, so the score stays honest. */
  private predict(letter: number): void {
    const check = this.lesson?.checks[this.check];
    if (!check?.choices || this.picks.has(this.check) || this.revealedChecks.has(this.check)) return;
    const order = choiceOrder(check);
    if (letter >= order.length) return;
    this.picks.set(this.check, order[letter]);
    this.changed();
  }

  /** A ready-to-send follow-up for a wrong prediction, so `?` repairs the exact miss. */
  private missedPrediction(): string {
    const check = this.lesson?.checks[this.check];
    const pick = this.picks.get(this.check);
    if (this.tab !== 'Check' || !check?.choices || pick === undefined || pick === check.correct) return '';
    const question = truncateToWidth(check.question.replace(/\s+/g, ' '), 200, '…', false);
    return `On check ${this.check + 1} ("${question}") I predicted "${check.choices[pick]}", but the answer is "${check.choices[check.correct!]}". Where does my reasoning break?`;
  }

  private badge(tab: Tab): string {
    const lesson = this.lesson;
    if (!lesson) return '';
    if (tab === 'Steps') {
      return lesson.steps.map((_step, index) => index === this.step && this.tab === 'Steps'
        ? this.theme.fg('accent', '◉')
        : this.visited.has(index) ? this.theme.fg('text', '●') : this.theme.fg('dim', '○')).join('');
    }
    if (tab !== 'Check') return '';
    const scored = lesson.checks.filter((check) => check.choices).length;
    if (!scored) return '';
    const correct = lesson.checks.filter((check, index) => check.choices && this.picks.get(index) === check.correct).length;
    return this.theme.fg(this.picks.size ? 'text' : 'dim', `✓${correct}/${scored}`);
  }

  private renderBody(width: number): string[] {
    const key = JSON.stringify([width, this.tab, this.step, this.check, this.detailsVisible, this.answerVisible,
      [...this.picks], this.pending, this.error, this.lesson?.title]);
    if (this.body?.key !== key) this.body = { key, lines: this.bodyLines(width) };
    return this.body.lines;
  }

  private bodyLines(width: number): string[] {
    if (this.tab === 'Source') {
      return this.md(`## ${this.source.kind === 'answer' ? 'Original answer' : 'Requested topic'}\n\n${this.source.text}`, width);
    }
    if (!this.lesson) return this.md(this.pending
      ? '## A smaller explanation, one view at a time\n\nPreparing a map, concrete steps, a worked example, and prediction questions.\n\nThe original source is available in view **5** while you wait.'
      : `## Could not build the lesson\n\n${this.error}\n\nPress **r** to retry, **5** for the source, or **Esc** to return to chat.`, width);
    if (this.tab === 'Map') return this.mapLines(this.lesson, width);
    if (this.tab === 'Steps') return this.stepLines(this.lesson, width);
    if (this.tab === 'Check') return this.checkLines(this.lesson, width);
    return this.md(this.lesson.example, width);
  }

  private mapLines(lesson: Lesson, width: number): string[] {
    const legend = lesson.steps.map((step, index) => truncateToWidth(
      `${this.theme.fg('accent', this.theme.bold(`[${index + 1}]`))} ${this.theme.fg('text', terminalText(step.title).replace(/\s+/g, ' '))}`,
      width, '…', false,
    ));
    return [
      ...this.md(`## The rule\n\n${lesson.summary}`, width),
      '',
      ...this.diagram(lesson.diagram, width),
      '',
      ...legend,
      '',
      ...this.md(`### Where the rule stops\n\n${lesson.limits}`, width),
    ];
  }

  private stepLines(lesson: Lesson, width: number): string[] {
    this.visited.add(this.step);
    const step = lesson.steps[this.step];
    const rail = lesson.steps.map((_step, index) => index === this.step
      ? this.theme.fg('accent', this.theme.bold(`◉ ${index + 1}`))
      : this.theme.fg(this.visited.has(index) ? 'text' : 'dim', `${this.visited.has(index) ? '●' : '○'} ${index + 1}`))
      .join(this.theme.fg('dim', ' ── '));
    const minimap = this.diagram(lesson.diagram, width, this.step + 1);
    const arrow = this.md(step.action, Math.max(1, width - 4)).map((line) => `  ${this.theme.fg('accent', '│')} ${line}`);
    return [
      ...this.md(`## ${this.step + 1} / ${lesson.steps.length} · ${step.title}`, width),
      truncateToWidth(rail, width, '…', false),
      '',
      ...(minimap.length ? [...minimap, ''] : []),
      ...this.box('Input', step.input, width, 'muted'),
      ...arrow,
      `  ${this.theme.fg('accent', '▼')}`,
      ...this.box('Output', step.output, width, 'accent'),
      '',
      ...this.md(`**Why**\n\n${step.why}\n\n${this.detailsVisible ? `### More detail\n\n${step.details}` : '_Enter reveals more detail. Left / Right changes the step._'}`, width),
    ];
  }

  private checkLines(lesson: Lesson, width: number): string[] {
    const check = lesson.checks[this.check];
    const pick = this.picks.get(this.check);
    const rail = lesson.checks.map((item, index) => {
      const picked = this.picks.get(index);
      if (picked !== undefined) return this.theme.fg(picked === item.correct ? 'success' : 'error', picked === item.correct ? '✓' : '✗');
      return index === this.check ? this.theme.fg('accent', '◉') : this.theme.fg('dim', '○');
    }).join(' ');
    const lines = [
      ...this.md(`## Predict the result · ${this.check + 1} / ${lesson.checks.length}`, width),
      truncateToWidth(rail, width, '…', false),
      '',
      ...this.md(check.question, width),
      '',
    ];
    if (check.choices) {
      choiceOrder(check).forEach((original, letter) => {
        const text = check.choices![original];
        const state = pick === undefined ? 'open' : original === check.correct ? 'correct' : original === pick ? 'wrong' : 'other';
        const mark = state === 'correct' ? this.theme.fg('success', '✓')
          : state === 'wrong' ? this.theme.fg('error', '✗')
            : this.theme.fg(state === 'open' ? 'accent' : 'dim', CHOICE_KEYS[letter]);
        this.md(text, Math.max(1, width - 4), state === 'other' ? 'dim' : 'text')
          .forEach((line, index) => lines.push(`${index === 0 ? ` ${mark}` : '  '}  ${line}`));
      });
      lines.push('');
    }
    const revealed = pick !== undefined || this.answerVisible;
    const hint = check.choices
      ? pick === undefined
        ? this.revealedChecks.has(this.check)
          ? '_Answer revealed without scoring. Enter toggles the explanation._'
          : `_Press **a**–**${CHOICE_KEYS[check.choices.length - 1]}** to commit a prediction; Enter reveals without scoring._`
        : pick === check.correct ? '_Right. Left / Right moves to the next prediction._' : '_Missed. Press **?** to ask where your reasoning broke; the question is prefilled._'
      : '_Think of your answer first. Enter reveals the explanation._';
    lines.push(...this.md(revealed ? `### Answer\n\n${check.answer}\n\n${check.choices ? hint : ''}` : hint, width));
    const scored = lesson.checks.filter((item) => item.choices).length;
    if (scored && lesson.checks.every((item, index) => !item.choices || this.picks.has(index))) {
      const correct = lesson.checks.filter((item, index) => item.choices && this.picks.get(index) === item.correct).length;
      lines.push('', truncateToWidth(this.theme.fg('accent', this.theme.bold(`All predictions made: ${correct} / ${scored} correct.`)), width, '…', false));
    }
    return lines;
  }

  /** Renders the diagram verbatim; with `current`, rows holding marker `[current]` light up as "you are here". */
  private diagram(diagram: string, width: number, current?: number): string[] {
    const rows = diagram.replaceAll('\t', '  ').split('\n');
    const here = current === undefined ? -1 : rows.findIndex((row) => row.includes(`[${current}]`));
    if (current !== undefined && here < 0) return [];
    const start = here < 0 ? 0 : Math.max(0, Math.min(rows.length - MINIMAP_ROWS, here - Math.floor(MINIMAP_ROWS / 2)));
    const shown = here < 0 ? rows : rows.slice(start, start + MINIMAP_ROWS);
    return shown.map((row) => {
      const lit = current === undefined || row.includes(`[${current}]`);
      const text = row.split(MARKER).map((part) => MARKER.test(part)
        ? this.theme.fg(current === undefined || part === `[${current}]` ? 'accent' : 'dim', current === undefined || part === `[${current}]` ? this.theme.bold(part) : part)
        : part ? this.theme.fg(lit ? 'text' : 'dim', part) : '').join('');
      const prefix = current === undefined ? '' : lit ? `${this.theme.fg('accent', '▶')} ` : '  ';
      return truncateToWidth(prefix + text, width, '…', false);
    });
  }

  /** A titled frame around Markdown content: the trace's literal input and output states. */
  private box(label: string, text: string, width: number, labelColor: ThemeColor): string[] {
    if (width < 8) return [this.theme.fg(labelColor, label), ...this.md(text, width)];
    const inner = width - 4;
    const fittedLabel = truncateToWidth(label, inner, '…', false);
    const top = this.theme.fg(PANEL_BORDER, '┌ ') + this.theme.fg(labelColor, this.theme.bold(fittedLabel))
      + this.theme.fg(PANEL_BORDER, ` ${'─'.repeat(Math.max(0, inner - visibleWidth(fittedLabel)))}┐`);
    const rows = this.md(text, inner).map((line) => {
      const fitted = truncateToWidth(line, inner, '…', false);
      return `${this.theme.fg(PANEL_BORDER, '│')} ${fitted}${' '.repeat(Math.max(0, inner - visibleWidth(fitted)))} ${this.theme.fg(PANEL_BORDER, '│')}`;
    });
    return [top, ...rows, this.theme.fg(PANEL_BORDER, `└${'─'.repeat(width - 2)}┘`)];
  }

  private md(text: string, width: number, color: ThemeColor = 'text'): string[] {
    const markdownTheme = getMarkdownTheme();
    return new Markdown(text, 0, 0, {
      ...markdownTheme,
      // Retain highlighting and hierarchy without showing Markdown punctuation in the reader.
      heading: (text) => /^#{1,6}\s*$/.test(terminalText(text)) ? '' : markdownTheme.heading(text),
      codeBlockBorder: () => '',
      codeBlockIndent: '',
    }, { color: (text) => this.theme.fg(color, text) }).render(width).slice();
  }

  private row(text: string, width: number): string {
    const contentWidth = Math.max(0, width - 4);
    const fitted = truncateToWidth(text, contentWidth, '…', false);
    return this.theme.fg(PANEL_BORDER, '│') + ' ' + fitted
      + ' '.repeat(Math.max(0, contentWidth - visibleWidth(fitted))) + ' '
      + this.theme.fg(PANEL_BORDER, '│');
  }

  private surface(text: string, width: number): string {
    const fitted = truncateToWidth(text, width, '', false);
    const padded = fitted + ' '.repeat(Math.max(0, width - visibleWidth(fitted)));
    const background = this.theme.bg(PANEL_BACKGROUND, '').replace('\u001b[49m', '');
    // Restore the opaque surface after Markdown resets; main-thread output must not bleed through.
    const painted = padded.replace(/\u001b\[(?:0|49)?m/g, (reset) => reset + background);
    return this.theme.bg(PANEL_BACKGROUND, painted);
  }
}

/** A stable per-question rotation, so the right choice does not always sit under `a`. */
function choiceOrder(check: Check): number[] {
  const count = check.choices?.length ?? 0;
  let hash = 0;
  for (const char of check.question) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return Array.from({ length: count }, (_value, index) => (index + hash) % count);
}
