import type { LessonResult } from './lesson.js';

export const lessonFixture: LessonResult = {
  lesson: {
    title: 'Caching',
    summary: 'Reuse a stored answer instead of reading the database again.',
    diagram: '[App] -- lookup user:42 --> [Cache]  [1]\n[App] -- on miss --> [Database: Ana]  [2]',
    limits: 'A cached answer may be stale after the database changes.',
    steps: [
      {
        title: 'Look in the cache',
        input: '`cache = {}`, key `user:42`',
        action: 'The app looks for `user:42` in the cache.',
        output: '`MISS` — no stored answer.',
        why: 'A lookup avoids a database read when the answer is already stored.',
        details: 'This is an illustrative cache-aside example, not an HTTP cache.',
      },
      {
        title: 'Read the database',
        input: '`MISS`, database has `user:42 = Ana`.',
        action: 'The app reads `user:42` from the database.',
        output: '`Ana`',
        why: 'The cache cannot answer the first request.',
        details: 'The next operation stores `Ana` in the cache.',
      },
    ],
    example: '## One repeated request\n\nIllustrative pseudocode; not executed.\n\n```text\nget(user:42) -> MISS -> database: Ana\ncache[user:42] = Ana\nget(user:42) -> HIT -> Ana\n```',
    checks: [
      {
        question: 'The cache contains `user:42 = Ana`. Does the next request read the database?',
        choices: ['Yes, every request reads the database', 'No, the cache returns `Ana`'],
        correct: 1,
        answer: 'No. A cache hit returns the stored `Ana`.',
      },
      { question: 'What if the database changes to `Ada`?', answer: 'The cache still returns `Ana` until it is refreshed or invalidated.' },
    ],
  },
  usage: {
    input: 120, output: 80, cacheRead: 0, cacheWrite: 0, totalTokens: 200,
    cost: { input: 0.001, output: 0.002, cacheRead: 0, cacheWrite: 0, total: 0.003 },
  },
};
