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
  it('lists a declared bot with its trigger once the reader allows the repository’s config, and not before', () => {
    const spec = { login: 'my-reviewer[bot]', name: 'My Reviewer', checks: [], triggers: ['@my-reviewer review'] };
    useCustomBots([spec], { offered: true });
    const offered = requestableBots(META, document, [], { ...NO_REPO_BOTS, customBots: [spec], customOffered: true });
    expect(offered.find((bot) => bot.id === 'custom:my-reviewer[bot]')).toMatchObject({ label: 'My Reviewer', trigger: '@my-reviewer review', presence: 'declared' });
    useCustomBots([spec], { offered: false });
    expect(requestableBots(META, document, [], { ...NO_REPO_BOTS, customBots: [spec] }).some((bot) => bot.id === 'custom:my-reviewer[bot]')).toBe(false);
  });

  it('leaves out a declared bot with no trigger to post', () => {
    const spec = { login: 'quiet[bot]', checks: ['Quiet review'], triggers: [] };
    useCustomBots([spec]);
    expect(requestableBots(META, document, [], { ...NO_REPO_BOTS, customBots: [spec], customOffered: true }).some((bot) => bot.id === 'custom:quiet[bot]')).toBe(false);
  });
});
