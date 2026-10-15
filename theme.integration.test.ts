import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createAgentSession,
  DefaultResourceLoader,
  getMarkdownTheme,
  initTheme,
  SessionManager,
  type Theme,
} from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import { afterEach, describe, expect, it } from 'vitest';
import { lessonFixture } from './fixtures.js';
import { CatchupPanel } from './panel.js';

async function nativePanel() {
  const root = mkdtempSync(join(tmpdir(), 'istack-catchup-theme-'));
  let theme!: Theme;
  const loader = new DefaultResourceLoader({
    cwd: root, agentDir: root, noExtensions: true, noSkills: true,
    noPromptTemplates: true, noThemes: true, noContextFiles: true,
    extensionFactories: [{
      name: 'capture-native-theme',
      factory: (pi) => {
        pi.on('session_start', (_event, ctx) => { theme = ctx.ui.theme; });
      },
    }],
  });
  await loader.reload();
  const { session } = await createAgentSession({ cwd: root, agentDir: root, noTools: 'all', resourceLoader: loader, sessionManager: SessionManager.inMemory(root) });
  await session.bindExtensions({ mode: 'print' });
  const panel = new CatchupPanel(
    { kind: 'topic', text: 'caching' }, theme,
    { terminal: { rows: 45 }, requestRender() {} } as unknown as TUI,
    () => {}, () => {}, () => {},
  );
  panel.setLesson(lessonFixture);
  return {
    panel, theme,
    dispose: () => { session.dispose(); rmSync(root, { recursive: true, force: true }); },
  };
}

afterEach(() => { initTheme('dark', false); });

describe('catchup inherits the installed Pi theme', () => {
  it.each(['system', 'dark', 'light'])('uses native surface, frame, heading, and code colors under "%s"', async (name) => {
    initTheme(name, false);
    const { panel, theme, dispose } = await nativePanel();
    try {
      const lines = panel.render(100);
      const rendered = lines.join('\n');

      expect(lines.every((line) => line.startsWith(theme.getBgAnsi('toolPendingBg')))).toBe(true);
      expect(lines[0].startsWith(theme.getBgAnsi('toolPendingBg') + theme.getFgAnsi('borderMuted') + '╭')).toBe(true);
      expect(rendered).toContain(theme.fg('accent', theme.bold(' istack-catchup · Caching ')));
      expect(rendered).toContain(getMarkdownTheme().heading(theme.bold('The rule')));
      expect(rendered).toContain(theme.getFgAnsi('text') + lessonFixture.lesson.summary);
      panel.handleInput('2');
      expect(panel.render(100).join('\n')).toContain(theme.fg('mdCode', 'cache = {}'));
    } finally { dispose(); }
  });

  it('refreshes Markdown and code colors when Pi switches themes while the viewer is open', async () => {
    initTheme('dark', false);
    const { panel, theme, dispose } = await nativePanel();
    try {
      const code = 'const user = "Ana";';
      panel.setLesson({ ...lessonFixture, lesson: { ...lessonFixture.lesson, example: `\`\`\`js\n${code}\n\`\`\`` } });
      panel.handleInput('3');
      const before = panel.render(100).join('\n');
      const darkSurface = theme.getBgAnsi('toolPendingBg');
      expect(before).toContain(getMarkdownTheme().highlightCode!(code, 'js')[0]);

      initTheme('light', false);
      panel.invalidate();
      const after = panel.render(100).join('\n');

      expect(after).toContain(getMarkdownTheme().highlightCode!(code, 'js')[0]);
      expect(after).toContain(theme.getBgAnsi('toolPendingBg'));
      expect(theme.getBgAnsi('toolPendingBg')).not.toBe(darkSurface);
      expect(after).not.toBe(before);
    } finally { dispose(); }
  });
});
