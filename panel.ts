import { getMarkdownTheme, type Theme } from '@earendil-works/pi-coding-agent';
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
const FRAME_ROWS = 7;
const PANEL_HEIGHT_RATIO = 0.9;
// Match the status viewer's neutral surface; custom-message colors can tint the whole lesson.
const PANEL_BACKGROUND = 'toolPendingBg';
const PANEL_BORDER = 'borderMuted';
const CONTROLS = 'Tab views · ←/→ step · ↑/↓ scroll · Enter reveal · ? ask · Esc close';

export class CatchupPanel implements Component, Focusable {
  private lesson?: Lesson;
  private tab: Tab = 'Map';
  private step = 0;
  private check = 0;
  private detailsVisible = false;
  private answerVisible = false;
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
  private markdown?: Markdown;
  private markdownText = '';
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
      if (this.tab === 'Check') this.answerVisible = !this.answerVisible;
      this.changed();
    } else if (data === '?' && !this.pending && this.lesson) {
      this.asking = true;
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
    const title = ` istack-catchup · ${viewLabel}${this.lesson?.title ?? (this.source.kind === 'topic' ? this.source.text : 'Last answer')} `.replace(/\s+/g, ' ');
    const styledTitle = this.theme.fg('accent', this.theme.bold(truncateToWidth(title, contentWidth, '…', false)));
    const tabs = TABS.map((tab, index) => {
      const label = `${index + 1} ${tab}`;
      return tab === this.tab ? this.theme.fg('accent', this.theme.bold(`[${label}]`)) : this.theme.fg('muted', label);
    }).join('  ');
    const status = this.pending
      ? 'Building lesson with your active model… · Esc cancels only this view'
      : this.error ? `Error: ${this.error}` : `AI-generated · not executed · ${this.usage}`;
    const controls = this.asking
      ? this.theme.fg('text', this.input.render(contentWidth)[0])
      : this.theme.fg('dim', width < 60 ? '1–5 · ←→ · ↑↓ · Enter · ? · Esc' : width < 80 ? '1–5 views · ←→ step · ↑↓ scroll · Enter · ? · Esc' : CONTROLS);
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
    this.markdown = undefined;
    this.input.invalidate();
  }

  dispose(): void { this.abort(); }

  private changed(): void {
    this.scroll = 0;
    this.markdown = undefined;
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

  private bodyText(): string {
    if (this.tab === 'Source') {
      return `## ${this.source.kind === 'answer' ? 'Original answer' : 'Requested topic'}\n\n${this.source.text}`;
    }
    if (!this.lesson) return this.pending
      ? '## A smaller explanation, one view at a time\n\nPreparing a map, concrete steps, a worked example, and prediction questions.\n\nThe original source is available in view **5** while you wait.'
      : `## Could not build the lesson\n\n${this.error}\n\nPress **r** to retry, **5** for the source, or **Esc** to return to chat.`;
    const lesson = this.lesson;
    if (this.tab === 'Map') {
      const fence = '`'.repeat(Math.max(3, ...Array.from(lesson.diagram.matchAll(/`+/g), (match) => match[0].length + 1)));
      return `## The rule\n\n${lesson.summary}\n\n${fence}text\n${lesson.diagram}\n${fence}\n\n### Where the rule stops\n\n${lesson.limits}`;
    }
    if (this.tab === 'Example') return lesson.example;
    if (this.tab === 'Steps') {
      const step = lesson.steps[this.step];
      return `## ${this.step + 1} / ${lesson.steps.length} · ${step.title}\n\n**Input**\n\n${step.input}\n\n**Operation**\n\n${step.action}\n\n**Output**\n\n${step.output}\n\n**Why**\n\n${step.why}\n\n${this.detailsVisible ? `### More detail\n\n${step.details}` : '_Enter reveals more detail. Left / Right changes the step._'}`;
    }
    const check = lesson.checks[this.check];
    return `## Predict the result · ${this.check + 1} / ${lesson.checks.length}\n\n${check.question}\n\n${this.answerVisible ? `### Answer\n\n${check.answer}` : '_Think of your answer first. Enter reveals the explanation._'}`;
  }

  private renderBody(width: number): string[] {
    const text = this.bodyText();
    if (!this.markdown || text !== this.markdownText) {
      const markdownTheme = getMarkdownTheme();
      this.markdown = new Markdown(text, 0, 0, {
        ...markdownTheme,
        // Retain highlighting and hierarchy without showing Markdown punctuation in the reader.
        heading: (text) => /^#{1,6}\s*$/.test(terminalText(text)) ? '' : markdownTheme.heading(text),
        codeBlockBorder: () => '',
        codeBlockIndent: '',
      }, { color: (text) => this.theme.fg('text', text) });
      this.markdownText = text;
    }
    return this.markdown.render(width);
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
