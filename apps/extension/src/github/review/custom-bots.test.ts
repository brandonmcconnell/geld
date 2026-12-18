// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import type { GeldPrMeta } from '@geld/review';
import { useCustomBots } from '@geld/review';
import { NO_REPO_BOTS, requestableBots } from './panel-model';

const META: GeldPrMeta = {
  v: 1,
  generatedAt: '2026-12-17T09:00:00.000Z',
  headSha: 'a'.repeat(40),
  producer: { kind: 'crawler', version: '0.1.0', ai: false },
  items: [],
  bots: [],
  reviewers: [],
  fold: { comments: [], events: [] },
};

afterEach(() => useCustomBots([]));

describe('a repository’s custom bots in Request a review', () => {
  it('lists a declared bot with its trigger, as the repository declared it', () => {
    const spec = { login: 'my-reviewer[bot]', name: 'My Reviewer', checks: [], triggers: ['@my-reviewer review'] };
    useCustomBots([spec]);
    const offered = requestableBots(META, document, [], { ...NO_REPO_BOTS, customBots: [spec] });
    expect(offered.find((bot) => bot.id === 'custom:my-reviewer[bot]')).toMatchObject({ label: 'My Reviewer', trigger: '@my-reviewer review', presence: 'declared' });
  });

  it('leaves out a declared bot with no trigger to post', () => {
    const spec = { login: 'quiet[bot]', checks: ['Quiet review'], triggers: [] };
    useCustomBots([spec]);
    expect(requestableBots(META, document, [], { ...NO_REPO_BOTS, customBots: [spec] }).some((bot) => bot.id === 'custom:quiet[bot]')).toBe(false);
  });
});
