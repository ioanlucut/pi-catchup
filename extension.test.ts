import { initTheme, type ExtensionAPI, type ExtensionCommandContext, type Theme } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import { describe, expect, it, vi } from 'vitest';
import { lessonFixture } from './fixtures.js';
import { registerCatchup } from './index.js';
import type { GenerateLesson, LessonResult } from './lesson.js';
import type { CatchupPanel } from './panel.js';

initTheme('dark', false);
type Command = Parameters<ExtensionAPI['registerCommand']>[1];

function harness(generate?: GenerateLesson) {
  let command!: Command;
  let shutdown: () => void = () => {};
  const mockGenerate = vi.fn(generate ?? (async () => lessonFixture));
  const mockNotify = vi.fn();
  const mockAppend = vi.fn();
  let panel!: CatchupPanel;
  const theme = { fg: (_token: string, text: string) => text, bg: (_token: string, text: string) => text, bold: (text: string) => text };
  const ctx = {
    mode: 'tui', model: { id: 'current-model' },
    sessionManager: { getBranch: () => [], appendMessage: mockAppend },
    ui: {
      notify: mockNotify,
      custom: vi.fn((factory) => new Promise<void>((resolve) => {
        panel = factory({ terminal: { rows: 45 }, requestRender: vi.fn() } as unknown as TUI, theme as Theme, {}, () => {
          panel.dispose();
          resolve();
        });
      })),
    },
    abort: vi.fn(),
  };
  const pi = {
    on: (_event: string, callback: () => void) => { shutdown = callback; },
    registerCommand: (name: string, options: Command) => {
      expect(name).toBe('istack-catchup');
      command = options;
    },
  };
  registerCatchup(pi as unknown as ExtensionAPI, { generate: () => mockGenerate });
  return {
    ctx, mockGenerate, mockNotify, mockAppend,
    run: (args = 'caching') => command.handler(args, ctx as unknown as ExtensionCommandContext),
    get panel() { return panel; },
    shutdown: () => shutdown(),
  };
}

describe('/istack-catchup command', () => {
  it('opens the terminal viewer without adding conversation entries or aborting the main agent', async () => {
    const fixture = harness();
    const running = fixture.run();
    await vi.waitFor(() => expect(fixture.panel.currentLesson).toEqual(lessonFixture.lesson));
    fixture.panel.handleInput('2');
    fixture.panel.handleInput('\u001b[C');
    fixture.panel.handleInput('\u001b');
    await running;

    expect(fixture.mockGenerate).toHaveBeenCalledOnce();
    expect(fixture.mockGenerate.mock.calls[0][0]).toEqual({ kind: 'topic', text: 'caching' });
    expect(fixture.mockAppend).not.toHaveBeenCalled();
    expect(fixture.ctx.abort).not.toHaveBeenCalled();
  });

  it('passes a follow-up and previous lesson to one new request', async () => {
    const fixture = harness();
    const running = fixture.run();
    await vi.waitFor(() => expect(fixture.panel.currentLesson).toBeDefined());
    fixture.panel.handleInput('?');
    fixture.panel.handleInput('Why a miss?');
    fixture.panel.handleInput('\r');
    await vi.waitFor(() => expect(fixture.mockGenerate).toHaveBeenCalledTimes(2));
    fixture.panel.handleInput('\u001b');
    await running;

    expect(fixture.mockGenerate.mock.calls[1][1]).toBe('Why a miss?');
    expect(fixture.mockGenerate.mock.calls[1][2]).toEqual(lessonFixture.lesson);
  });

  it('closes immediately and cancels an unfinished side request', async () => {
    let capturedSignal: AbortSignal | undefined;
    const fixture = harness((_source, _question, _previous, signal) => {
      capturedSignal = signal;
      return new Promise<LessonResult>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const running = fixture.run();
    await vi.waitFor(() => expect(fixture.mockGenerate).toHaveBeenCalledOnce());
    fixture.panel.handleInput('\u001b');
    await running;

    expect(capturedSignal?.aborted).toBe(true);
    expect(fixture.mockNotify).not.toHaveBeenCalled();
    expect(fixture.ctx.abort).not.toHaveBeenCalled();
  });

  it('keeps generation failures in the viewer and retries', async () => {
    const fixture = harness();
    fixture.mockGenerate.mockRejectedValueOnce(new Error('Temporary provider failure'));
    const running = fixture.run();
    await vi.waitFor(() => expect(fixture.panel.render(100).join('\n')).toContain('Temporary provider failure'));
    fixture.panel.handleInput('r');
    await vi.waitFor(() => expect(fixture.panel.currentLesson).toBeDefined());
    fixture.panel.handleInput('\u001b');
    await running;

    expect(fixture.mockGenerate).toHaveBeenCalledTimes(2);
  });

  it('rejects overlapping viewers and allows reopening after dismissal', async () => {
    const fixture = harness();
    const first = fixture.run();
    await fixture.run('promises');
    expect(fixture.mockNotify).toHaveBeenCalledWith('/istack-catchup is already open.', 'info');
    fixture.panel.handleInput('\u001b');
    await first;
    const second = fixture.run('promises');
    await vi.waitFor(() => expect(fixture.mockGenerate).toHaveBeenCalled());
    fixture.panel.handleInput('\u001b');
    await second;
  });

  it('aborts pending side work when the session shuts down', async () => {
    const fixture = harness();
    const running = fixture.run();
    await vi.waitFor(() => expect(fixture.mockGenerate).toHaveBeenCalledOnce());
    const signal = fixture.mockGenerate.mock.calls[0][3];
    fixture.shutdown();
    fixture.panel.handleInput('\u001b');
    await running;

    expect(signal.aborted).toBe(true);
  });

  it.each(['rpc', 'print', 'json'])('rejects "%s" mode before opening a viewer', async (mode) => {
    const fixture = harness();
    fixture.ctx.mode = mode;

    await fixture.run();

    expect(fixture.mockNotify).toHaveBeenCalledWith('/istack-catchup requires interactive terminal mode.', 'error');
    expect(fixture.mockGenerate).not.toHaveBeenCalled();
    expect(fixture.ctx.ui.custom).not.toHaveBeenCalled();
  });

  it('reports a missing model and a missing source without side calls', async () => {
    const fixture = harness();
    await fixture.run('');
    expect(fixture.mockNotify).toHaveBeenCalledWith(expect.stringContaining('No completed answer'), 'error');
    Object.assign(fixture.ctx, { model: undefined });
    await fixture.run();
    expect(fixture.mockNotify).toHaveBeenCalledWith('/istack-catchup requires an active model.', 'error');
    expect(fixture.mockGenerate).not.toHaveBeenCalled();
  });
});
