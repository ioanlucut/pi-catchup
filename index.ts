import type { ExtensionAPI, ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import { generateLesson, lessonSource, type GenerateLesson, type LessonSource } from './lesson.js';
import { CatchupPanel } from './panel.js';

const GENERATION_TIMEOUT_MS = 120_000;

type CatchupDependencies = {
  generate?: (ctx: ExtensionCommandContext) => GenerateLesson;
};

export function registerCatchup(pi: ExtensionAPI, dependencies: CatchupDependencies = {}): void {
  let active: AbortController | undefined;
  pi.on('session_shutdown', () => {
    active?.abort();
    active = undefined;
  });
  pi.registerCommand('istack-catchup', {
    description: 'Catch up on the last answer or a topic: a map, a traced walkthrough, an experiment, and scored predictions',
    handler: async (args, ctx) => {
      if (ctx.mode !== 'tui') {
        ctx.ui.notify('/istack-catchup requires interactive terminal mode.', 'error');
        return;
      }
      if (active) {
        ctx.ui.notify('/istack-catchup is already open.', 'info');
        return;
      }
      if (!ctx.model) {
        ctx.ui.notify('/istack-catchup requires an active model.', 'error');
        return;
      }
      let source: LessonSource;
      try {
        source = lessonSource(args, ctx);
      } catch (error) {
        ctx.ui.notify(error instanceof Error ? error.message : String(error), 'error');
        return;
      }
      const controller = new AbortController();
      active = controller;
      const generate = dependencies.generate?.(ctx)
        ?? ((source, question, previous, signal) => generateLesson(ctx, source, question, previous, signal));
      try {
        await ctx.ui.custom<void>((tui, theme, _keybindings, done) => {
          let loading = false;
          let lastQuestion = '';
          const load = async (question: string): Promise<void> => {
            if (loading || controller.signal.aborted) return;
            loading = true;
            if (question) lastQuestion = question;
            panel.setPending();
            try {
              const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(GENERATION_TIMEOUT_MS)]);
              const result = await generate(source, lastQuestion, panel.currentLesson, signal);
              if (!controller.signal.aborted) panel.setLesson(result);
            } catch (error) {
              if (!controller.signal.aborted) panel.setError(error instanceof Error ? error.message : String(error));
            } finally {
              loading = false;
            }
          };
          const panel = new CatchupPanel(source, theme, tui, () => {
            controller.abort();
            done(undefined);
          }, (question) => { void load(question); }, () => controller.abort());
          // The custom interaction owns the component before asynchronous generation starts.
          queueMicrotask(() => { void load(''); });
          return panel;
        }, {
          overlay: true,
          overlayOptions: { anchor: 'center', width: '94%', maxHeight: '90%' },
        });
      } finally {
        controller.abort();
        if (active === controller) active = undefined;
      }
    },
  });
}

export default function catchupExtension(pi: ExtensionAPI): void {
  registerCatchup(pi);
}
