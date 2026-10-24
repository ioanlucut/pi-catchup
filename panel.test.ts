import { stripVTControlCharacters } from 'node:util';
import { initTheme, type Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth, type TUI } from '@earendil-works/pi-tui';
import { describe, expect, it, vi } from 'vitest';
import { lessonFixture } from './fixtures.js';
import { CatchupPanel } from './panel.js';

initTheme('dark', false);

function harness(rows = 48) {
  const theme = {
    fg: vi.fn<Theme['fg']>((_token, text) => `\u001b[36m${text}\u001b[39m`),
    bg: vi.fn<Theme['bg']>((_token, text) => `\u001b[48;2;20;20;20m${text}\u001b[49m`),
    bold: (text: string) => `\u001b[1m${text}\u001b[22m`,
  };
  const mockClose = vi.fn();
  const mockAsk = vi.fn();
  const mockAbort = vi.fn();
  const tui = { terminal: { rows }, requestRender: vi.fn() };
  const panel = new CatchupPanel(
    { kind: 'answer', text: '# Original answer\n\nKeep **this fact**.' },
    theme, tui as unknown as TUI, mockClose, mockAsk, mockAbort,
  );
  return {
    panel, mockClose, mockAsk, mockAbort, tui, theme,
    view: (width = 100) => panel.render(width).map(stripVTControlCharacters).join('\n'),
  };
}

describe('terminal learning views', () => {
  it('keeps the original source accessible during generation and errors', () => {
    const { panel, view } = harness();
    expect(view()).toContain('Preparing a map');

    panel.handleInput('5');
    expect(view()).toContain('this fact');
    panel.setError('Provider unavailable');
    expect(view()).toContain('this fact');
    expect(view()).toContain('Provider unavailable');
  });

  it('shows a rule, a text diagram, and the limits in the map', () => {
    const { panel, view } = harness();
    panel.setLesson(lessonFixture);

    expect(view()).toContain('istack-catchup · Caching');
    expect(view()).toContain('The rule');
    expect(view()).toContain('[App] -- lookup user:42 --> [Cache]');
    expect(view()).toContain('stale');
    expect(view()).not.toContain('```');
    expect(view()).toContain('200 tokens');
    expect(view()).toContain('not executed');
  });

  it('advances through concrete states and reveals detail only on request', () => {
    const { panel, view, mockAsk } = harness();
    panel.setLesson(lessonFixture);
    panel.handleInput('2');

    expect(view()).toContain('Look in the cache');
    expect(view()).toContain('Input');
    expect(view()).not.toContain('not an HTTP cache');
    panel.handleInput('\r');
    expect(view()).toContain('not an HTTP cache');
    panel.handleInput('\u001b[C');
    expect(view()).toContain('Read the database');
    expect(view()).not.toContain('More detail');
    panel.handleInput('\u001b[C');
    expect(view()).toContain('2 / 2');
    panel.handleInput('\u001b[D');
    expect(view()).toContain('1 / 2');
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it('draws each step as an input box, an action arrow, and an output box under a "you are here" map', () => {
    const { panel, view } = harness();
    panel.setLesson(lessonFixture);
    panel.handleInput('2');
    const lines = view().split('\n');

    expect(lines.some((line) => line.includes('▶ [App] -- lookup user:42 --> [Cache]  [1]'))).toBe(true);
    expect(lines.some((line) => line.includes('  [App] -- on miss --> [Database: Ana]  [2]'))).toBe(true);
    expect(lines.some((line) => line.includes('┌ Input ─'))).toBe(true);
    expect(lines.some((line) => /│ The app looks for user:42 in the cache\./.test(line))).toBe(true);
    expect(lines.some((line) => line.includes('▼'))).toBe(true);
    expect(lines.some((line) => line.includes('┌ Output ─'))).toBe(true);
    expect(view()).toContain('◉ 1 ── ○ 2');
    panel.handleInput('l');
    expect(view()).toContain('● 1 ── ◉ 2');
    expect(view()).toContain('▶ [App] -- on miss --> [Database: Ana]  [2]');
  });

  it('lists the map markers as a legend for the steps', () => {
    const { panel, view } = harness();
    panel.setLesson(lessonFixture);

    expect(view()).toContain('[1] Look in the cache');
    expect(view()).toContain('[2] Read the database');
  });

  it('scores one committed prediction per check and keeps the result when revisiting', () => {
    const { panel, view, mockAsk } = harness();
    panel.setLesson(lessonFixture);
    panel.handleInput('4');

    expect(view()).toContain('Press a–b to commit a prediction');
    expect(view()).toContain('✓0/1');
    expect(view()).not.toContain('No. A cache hit');
    const letter = view().split('\n').find((line) => line.includes('No, the cache returns Ana'))!.match(/│\s+([ab])\s/)![1];
    panel.handleInput(letter === 'a' ? 'b' : 'a');
    expect(view()).toContain('✗');
    expect(view()).toContain('No. A cache hit');
    expect(view()).toContain('Missed.');
    panel.handleInput(letter);
    expect(view()).toContain('✓0/1');
    panel.handleInput('l');
    panel.handleInput('h');
    expect(view()).toContain('No. A cache hit');
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it('prefills a follow-up that names the missed prediction', () => {
    const { panel, view, mockAsk } = harness();
    panel.setLesson(lessonFixture);
    panel.handleInput('4');
    const letter = view().split('\n').find((line) => line.includes('Yes, every request'))!.match(/│\s+([ab])\s/)![1];
    panel.handleInput(letter);
    panel.handleInput('?');
    panel.handleInput('\r');

    expect(mockAsk).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('I predicted "Yes, every request reads the database", but the answer is "No, the cache returns `Ana`"'));
  });

  it('counts a right prediction and reports the final score', () => {
    const { panel, view } = harness();
    panel.setLesson({ ...lessonFixture, lesson: { ...lessonFixture.lesson, checks: [lessonFixture.lesson.checks[0]] } });
    panel.handleInput('4');
    const letter = view().split('\n').find((line) => line.includes('No, the cache returns Ana'))!.match(/│\s+([ab])\s/)![1];
    panel.handleInput(letter);

    expect(view()).toContain('✓1/1');
    expect(view()).toContain('All predictions made: 1 / 1 correct.');
    panel.handleInput('?');
    expect(view()).toContain('Ask: ');
    expect(view()).not.toContain('I predicted');
  });

  it('hides prediction answers until Enter and hides them again on the next question', () => {
    const { panel, view } = harness();
    panel.setLesson(lessonFixture);
    panel.handleInput('4');

    expect(view()).not.toContain('No. A cache hit');
    panel.handleInput('\r');
    expect(view()).toContain('No. A cache hit');
    panel.handleInput('\u001b[C');
    expect(view()).toContain('changes to');
    expect(view()).not.toContain('until it is refreshed');
  });

  it.each(['visible', 'hidden', 'revisited', 'another view'])('never scores a check after revealing its answer (%s)', (state) => {
    const { panel, view } = harness();
    panel.setLesson(lessonFixture);
    panel.handleInput('4');
    const letter = view().split('\n').find((line) => line.includes('No, the cache returns Ana'))!.match(/│\s+([ab])\s/)![1];
    panel.handleInput('\r');
    if (state === 'hidden') panel.handleInput('\r');
    if (state === 'revisited') {
      panel.handleInput('l');
      panel.handleInput('h');
    }
    if (state === 'another view') {
      panel.handleInput('1');
      panel.handleInput('4');
    }
    panel.handleInput(letter);

    expect(view()).toContain('✓0/1');
    expect(view()).not.toContain('All predictions made');
    expect(view()).not.toContain('Press a–b to commit a prediction');
    expect(view()).toContain('without scoring');
  });

  it('allows predictions again for a newly generated lesson', () => {
    const { panel, view } = harness();
    panel.setLesson(lessonFixture);
    panel.handleInput('4');
    panel.handleInput('\r');
    panel.setLesson(lessonFixture);
    panel.handleInput('4');
    const letter = view().split('\n').find((line) => line.includes('No, the cache returns Ana'))!.match(/│\s+([ab])\s/)![1];
    panel.handleInput(letter);

    expect(view()).toContain('✓1/1');
  });

  it('navigates views with Tab and Shift+Tab without model calls', () => {
    const { panel, view, mockAsk } = harness();
    panel.setLesson(lessonFixture);
    panel.handleInput('\t');
    expect(view()).toContain('Look in the cache');
    panel.handleInput('\u001b[Z');
    expect(view()).toContain('The rule');
    panel.handleInput('3');
    expect(view()).toContain('One repeated request');
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it('accepts a follow-up in its own input and treats "q" as text while typing', () => {
    const { panel, view, mockAsk, mockClose } = harness();
    panel.setLesson(lessonFixture);
    panel.focused = true;
    panel.handleInput('?');
    panel.handleInput('Why the query?');

    expect(view()).toContain('Ask: Why the query?');
    panel.handleInput('\r');
    expect(mockAsk).toHaveBeenCalledExactlyOnceWith('Why the query?');
    expect(mockClose).not.toHaveBeenCalled();
  });

  it('cancels input before closing the viewer and disposes side work', () => {
    const { panel, mockAsk, mockClose, mockAbort } = harness();
    panel.setLesson(lessonFixture);
    panel.handleInput('?');
    panel.handleInput('\u001b');
    expect(mockClose).not.toHaveBeenCalled();
    panel.handleInput('\u001b');
    expect(mockClose).toHaveBeenCalledOnce();
    panel.dispose();
    expect(mockAbort).toHaveBeenCalledOnce();
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it('offers retry after an error but not during an active request', () => {
    const { panel, mockAsk } = harness();
    panel.handleInput('r');
    expect(mockAsk).not.toHaveBeenCalled();
    panel.setError('Please retry');
    panel.handleInput('r');
    expect(mockAsk).toHaveBeenCalledExactlyOnceWith('');
  });

  it('scrolls long sections with keys and mouse without moving the frame', () => {
    const { panel, view } = harness(20);
    panel.setLesson({ ...lessonFixture, lesson: { ...lessonFixture.lesson, example: Array.from({ length: 80 }, (_, index) => `Row ${index + 1}\n`).join('\n') } });
    panel.handleInput('3');
    expect(view()).toContain('Row 1');
    panel.handleInput('\u001b[F');
    expect(view()).toContain('Row 80');
    expect(view().split('\n')[0]).toMatch(/^╭/);
    panel.handleInput('\u001b[H');
    expect(view()).toContain('Row 1');
    panel.handleMouse({ type: 'wheel', wheelDelta: 5 } as never);
    expect(view()).not.toContain('│ Row 1 ');
  });

  it.each([1, 8, 16, 32, 56, 100, 160])('fits every rendered line within %i columns after resize', (width) => {
    const { panel, tui } = harness();
    panel.setLesson({ ...lessonFixture, lesson: { ...lessonFixture.lesson, title: '日本語 👨‍👩‍👧‍👦 Cache', summary: 'Wide 日本語 👨‍👩‍👧‍👦 '.repeat(20) } });
    panel.render(120);
    panel.invalidate();
    const lines = panel.render(width);

    expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
    expect(lines.every((line) => !line.includes('\n'))).toBe(true);
    expect(lines.length).toBeLessThanOrEqual(tui.terminal.rows);
  });

  it.each([1, 4, 8, 12])('keeps the screen within a terminal %i rows high', (rows) => {
    const { panel } = harness(rows);
    panel.setLesson(lessonFixture);

    expect(panel.render(80).length).toBeLessThanOrEqual(rows);
  });

  it('uses the same neutral surface and muted border as the status viewer', () => {
    const { panel, theme } = harness();
    panel.setLesson(lessonFixture);

    panel.render(100);

    expect(theme.bg.mock.calls.every(([token]) => token === 'toolPendingBg')).toBe(true);
    expect(theme.fg).toHaveBeenCalledWith('borderMuted', expect.stringContaining('╭'));
    expect(theme.fg.mock.calls.some(([token]) => token === 'borderAccent')).toBe(false);
  });

  it('uses the active text color for prose and the accent for the title', () => {
    const { panel, theme } = harness();
    panel.setLesson(lessonFixture);

    panel.render(100);

    expect(theme.fg).toHaveBeenCalledWith('text', lessonFixture.lesson.summary);
    expect(theme.fg).toHaveBeenCalledWith('accent', expect.stringContaining('istack-catchup'));
  });

  it('restores the opaque panel background after Markdown resets', () => {
    const { panel } = harness();
    panel.setLesson(lessonFixture);
    const rendered = panel.render(100).join('\n');

    expect(rendered).toContain('\u001b[48;2;20;20;20m');
    expect(rendered).not.toMatch(/\u001b\[0m(?!\u001b\[48)/);
  });
});
