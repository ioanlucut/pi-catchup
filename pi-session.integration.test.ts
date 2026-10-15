import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAssistantMessageEventStream, getCurrentTools, type Api, type AssistantMessage, type Model, type TranscriptContext } from '@earendil-works/pi-ai';
import { createAgentSession, DefaultResourceLoader, initTheme, SessionManager, type ExtensionUIContext, type InlineExtension, type Theme } from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import { describe, expect, it, vi } from 'vitest';
import { lessonFixture } from './fixtures.js';
import type { CatchupPanel } from './panel.js';

initTheme('dark', false);

const MODEL: Model<Api> = {
  id: 'catchup-fixture-model', name: 'Catch-up fixture', provider: 'catchup-fixture',
  api: 'catchup-fixture-api' as Api, baseUrl: 'http://localhost:0', reasoning: false,
  input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 32_000, maxTokens: 8000,
};

function provider(contexts: TranscriptContext[]): InlineExtension {
  return {
    name: 'catchup-fixture-provider',
    factory: (pi) => pi.registerProvider(MODEL.provider, {
      api: MODEL.api, baseUrl: MODEL.baseUrl, apiKey: 'fixture-only',
      models: [{ id: MODEL.id, name: MODEL.name, reasoning: false, input: ['text'], cost: MODEL.cost, contextWindow: MODEL.contextWindow, maxTokens: MODEL.maxTokens }],
      streamSimple: (model, context) => {
        contexts.push(context);
        const stream = createAssistantMessageEventStream();
        const message: AssistantMessage = {
          role: 'assistant', api: model.api, provider: model.provider, model: model.id,
          content: [{ type: 'text', text: JSON.stringify(lessonFixture.lesson) }],
          usage: lessonFixture.usage, stopReason: 'stop', timestamp: Date.now(),
        };
        queueMicrotask(() => {
          stream.push({ type: 'start', partial: { ...message, content: [], stopReason: 'pending' } });
          stream.push({ type: 'done', reason: 'stop', message });
        });
        return stream;
      },
    }),
  };
}

describe('catchup inside installed Pi', () => {
  it('loads the real extension, routes an isolated lesson request, navigates, and preserves the transcript', async () => {
    const root = mkdtempSync(join(tmpdir(), 'catchup-session-'));
    const contexts: TranscriptContext[] = [];
    const errors: string[] = [];
    const manager = SessionManager.inMemory(root);
    manager.appendMessage({ role: 'user', content: 'Explain caching', timestamp: 1 });
    manager.appendMessage({
      role: 'assistant', api: MODEL.api, provider: MODEL.provider, model: MODEL.id,
      content: [{ type: 'text', text: 'Caching reuses a stored answer. The first user:42 read returns Ana.' }],
      usage: lessonFixture.usage, stopReason: 'stop', timestamp: 2,
    });
    const loader = new DefaultResourceLoader({
      cwd: root, agentDir: root, noExtensions: true, noSkills: true,
      noPromptTemplates: true, noThemes: true, noContextFiles: true,
      additionalExtensionPaths: [join(import.meta.dirname, 'index.ts')],
      extensionFactories: [provider(contexts)],
    });
    await loader.reload();
    const { session } = await createAgentSession({ cwd: root, agentDir: root, model: MODEL, noTools: 'all', resourceLoader: loader, sessionManager: manager });
    try {
      let panel: CatchupPanel | undefined;
      const theme = {
        fg: (_token: string, text: string) => text,
        bg: (_token: string, text: string) => text,
        bold: (text: string) => text,
      };
      const ui: Partial<ExtensionUIContext> = {
        custom: ((factory) => new Promise<void>((resolve) => {
          panel = factory({ terminal: { rows: 40 }, requestRender: () => {} } as unknown as TUI, theme as Theme, {} as never, () => resolve()) as CatchupPanel;
        })) as ExtensionUIContext['custom'],
      };
      await session.bindExtensions({ mode: 'tui', uiContext: ui as ExtensionUIContext, onError: (error) => errors.push(error.error) });
      const before = manager.getBranch();
      const running = session.prompt('/istack-catchup');
      await vi.waitFor(() => expect(panel?.currentLesson).toEqual(lessonFixture.lesson));
      panel!.handleInput('2');
      panel!.handleInput('\u001b[C');
      const rendered = panel!.render(100).join('\n');
      panel!.handleInput('\u001b');
      await running;

      expect(rendered).toContain('Read the database');
      expect(contexts).toHaveLength(1);
      expect(getCurrentTools(contexts[0].messages)).toEqual([]);
      expect(JSON.stringify(contexts[0])).toContain('first user:42 read returns Ana');
      expect(manager.getBranch()).toEqual(before);
      expect(errors).toEqual([]);
    } finally {
      session.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
