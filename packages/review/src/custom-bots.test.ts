import type { CustomBotSpec } from '@geld/core';
import { afterEach, describe, expect, it } from 'vitest';
import type { BotComment, RawCheckRun } from './bots';
import { allReviewBots, botById, botByLogin, botByTrigger, botForCheck, botsTriggeredBy, botTitle, customBotCheckRules, isTriggerComment, rerunTriggerFor, REVIEW_BOTS, useCustomBots, verdictsFrom } from './bots';

const HEAD = 'aaa';
const T0 = Date.parse('2026-12-17T09:00:00Z');
const at = (minutes: number): string => new Date(T0 + minutes * 60_000).toISOString();

const MY_REVIEWER: CustomBotSpec = { login: 'my-reviewer[bot]', name: 'My Reviewer', checks: ['Internal code review'], triggers: ['@my-reviewer review'] };

function check(overrides: Partial<RawCheckRun> = {}): RawCheckRun {
  return { name: 'Review / Internal code review (pull_request)', status: 'in_progress', conclusion: null, sha: HEAD, ...overrides };
}

afterEach(() => useCustomBots([]));

describe('a repository’s custom bots', () => {
  it('are found wherever a bot is, under the id a login-only bot has', () => {
    useCustomBots([MY_REVIEWER]);
    expect(botById('custom:my-reviewer[bot]')).toMatchObject({ title: 'My Reviewer', logins: ['my-reviewer[bot]'], triggers: ['@my-reviewer review'] });
    expect(botByLogin('My-Reviewer[bot]')?.id).toBe('custom:my-reviewer[bot]');
    expect(botTitle('custom:my-reviewer[bot]', 'my-reviewer[bot]')).toBe('My Reviewer');
    expect(allReviewBots()).toHaveLength(REVIEW_BOTS.length + 1);
    expect(rerunTriggerFor('custom:my-reviewer[bot]')).toBe('@my-reviewer review');
    useCustomBots([]);
    expect(botById('custom:my-reviewer[bot]')).toBeNull();
    expect(allReviewBots()).toBe(REVIEW_BOTS);
  });

  it('run from their check alone, with no line of the reader’s', () => {
    useCustomBots([MY_REVIEWER]);
    expect(verdictsFrom([check()], [], HEAD, [], T0)).toEqual([
      expect.objectContaining({ id: 'custom:my-reviewer[bot]', login: 'my-reviewer[bot]', verdict: 'running' }),
    ]);
    const earlier: BotComment = { author: 'my-reviewer[bot]', body: 'Found 2 issues in this change.', anchor: 'issuecomment-1', createdAt: at(-60) };
    expect(verdictsFrom([check({ startedAt: at(-1) })], [earlier], HEAD, [], T0)[0]).toMatchObject({ verdict: 'running' });
    expect(botForCheck('Internal code review')?.id).toBe('custom:my-reviewer[bot]');
  });

  it('read a person’s trigger as a request', () => {
    const ask: BotComment = { author: 'octocat', body: '@my-reviewer review', anchor: 'issuecomment-2', createdAt: at(-1) };
    useCustomBots([MY_REVIEWER]);
    expect(isTriggerComment(ask.body)).toBe(true);
    expect(botsTriggeredBy(ask.body)).toEqual([{ id: 'custom:my-reviewer[bot]', login: 'my-reviewer[bot]' }]);
    expect(verdictsFrom([], [ask], HEAD, [], T0)[0]).toMatchObject({ id: 'custom:my-reviewer[bot]', verdict: 'running' });
    useCustomBots([]);
    expect(isTriggerComment(ask.body)).toBe(false);
  });

  it('read a declared trigger of any length the config allows as a request', () => {
    const long = '@my-reviewer please review this pull request for security issues and style';
    useCustomBots([{ ...MY_REVIEWER, triggers: [long] }]);
    expect(isTriggerComment(long)).toBe(true);
    expect(verdictsFrom([], [{ author: 'octocat', body: long, anchor: 'issuecomment-3', createdAt: at(-1) }], HEAD, [], T0)[0]).toMatchObject({ verdict: 'running' });
    // A guess at the generic shape keeps its cap.
    expect(isTriggerComment(`@someone review ${'x'.repeat(60)}`)).toBe(false);
  });

  it('read a declared trigger spaced or cased oddly wherever triggers are read, alone or beside another bot’s', () => {
    useCustomBots([{ ...MY_REVIEWER, triggers: ['/Internal-Review  security'] }]);
    expect(botByTrigger('/internal-review security')?.id).toBe('custom:my-reviewer[bot]');
    const both = '@greptileai /internal-review security';
    expect(isTriggerComment(both)).toBe(true);
    expect(botsTriggeredBy(both).map((bot) => bot.id)).toEqual(['greptile', 'custom:my-reviewer[bot]']);
    expect(verdictsFrom([], [{ author: 'octocat', body: both, anchor: 'issuecomment-5', createdAt: at(-1) }], HEAD, [], T0).find((bot) => bot.id === 'custom:my-reviewer[bot]')).toMatchObject({ verdict: 'running' });
  });

  it('read a declared trigger written with odd spacing or case as asking that bot', () => {
    useCustomBots([{ ...MY_REVIEWER, triggers: ['/Internal-Review  security'] }]);
    const posted = '/Internal-Review  security';
    expect(isTriggerComment(posted)).toBe(true);
    expect(botsTriggeredBy(posted)).toEqual([{ id: 'custom:my-reviewer[bot]', login: 'my-reviewer[bot]' }]);
    expect(verdictsFrom([], [{ author: 'octocat', body: posted, anchor: 'issuecomment-4', createdAt: at(-1) }], HEAD, [], T0)[0]).toMatchObject({ verdict: 'running' });
  });

  it('leave a registry bot to the registry, its checks joining the rules', () => {
    useCustomBots([{ login: 'coderabbitai[bot]', checks: ['Enterprise review'], triggers: ['@coderabbitai please'] }]);
    expect(botById('custom:coderabbitai[bot]')).toBeNull();
    expect(botByLogin('coderabbitai[bot]')?.id).toBe('coderabbit');
    expect(botForCheck('Enterprise review')).toMatchObject({ id: 'coderabbit', login: 'coderabbitai[bot]' });
    expect(customBotCheckRules()).toEqual([{ label: 'coderabbitai[bot]', check: 'Enterprise review' }]);
  });
});

describe('a custom bot’s reactions on a trigger comment', () => {
  const REACTING: CustomBotSpec = { ...MY_REVIEWER, reactions: { running: ['eyes'], done: ['thumbs up'], failed: ['confused'] } };
  const ask = (reactions: readonly string[], minutes = -1): BotComment => ({
    author: 'octocat',
    body: '@my-reviewer review',
    anchor: 'issuecomment-10',
    createdAt: at(minutes),
    reactions: reactions.map((emoji) => ({ login: 'my-reviewer[bot]', emoji })),
  });
  const earlier: BotComment = { author: 'my-reviewer[bot]', body: 'Found 2 issues in this change.', anchor: 'issuecomment-1', createdAt: at(-60) };

  it('runs once the bot reacts that it took the request, and not when it never did', () => {
    useCustomBots([REACTING]);
    expect(verdictsFrom([], [ask(['eyes'])], HEAD, [], T0)[0]).toMatchObject({ verdict: 'running' });
    // Past the grace with no reaction of its own, the request was never picked up: the run before stands.
    expect(verdictsFrom([], [earlier, ask([], -10)], HEAD, [], T0)[0]).toMatchObject({ verdict: 'findings', count: 2 });
    // A person's reaction is not the bot's.
    expect(verdictsFrom([], [earlier, { ...ask([], -10), reactions: [{ login: 'octocat', emoji: 'eyes' }] }], HEAD, [], T0)[0]).toMatchObject({ verdict: 'findings' });
    // Nor is that of an account with the bot's name and no `[bot]`: its "done" would hide the findings before it.
    const lookalike: BotComment = { ...ask([]), reactions: [{ login: 'my-reviewer', emoji: 'thumbs up' }] };
    expect(verdictsFrom([], [earlier, lookalike], HEAD, [], T0)[0]).toMatchObject({ verdict: 'running' });
    expect(verdictsFrom([], [earlier, { ...lookalike, createdAt: at(-10) }], HEAD, [], T0)[0]).toMatchObject({ verdict: 'findings', count: 2 });
  });

  it('reads done as a run that found nothing, unless the bot posts what it found', () => {
    useCustomBots([REACTING]);
    expect(verdictsFrom([], [earlier, ask(['eyes', 'thumbs up'])], HEAD, [], T0)[0]).toMatchObject({ verdict: 'clean', sourceId: 'issuecomment-10' });
    const report: BotComment = { author: 'my-reviewer[bot]', body: 'Found 1 issue in this change.', anchor: 'issuecomment-11', createdAt: at(0) };
    expect(verdictsFrom([], [earlier, ask(['thumbs up']), report], HEAD, [], T0)[0]).toMatchObject({ verdict: 'findings', count: 1, sourceId: 'issuecomment-11' });
  });

  it('reads failed as a failed run, a review made earlier still standing', () => {
    useCustomBots([REACTING]);
    const failed = verdictsFrom([], [ask(['eyes', 'confused'])], HEAD, [], T0)[0];
    expect(failed).toMatchObject({ verdict: 'failed', sourceId: 'issuecomment-10' });
    // A reason would read "skipped", a run not made; this one broke.
    expect(failed?.reason).toBeUndefined();
    expect(verdictsFrom([], [earlier, ask(['confused'])], HEAD, [], T0)[0]).toMatchObject({ verdict: 'findings', count: 2, sourceId: 'issuecomment-1' });
  });

  it('keeps a run its reaction ended over the bot’s own "Starting" line, and marks it judged', () => {
    useCustomBots([REACTING]);
    const starting: BotComment = { author: 'my-reviewer[bot]', body: 'Starting review.', anchor: 'issuecomment-12', createdAt: at(0) };
    const ended = verdictsFrom([], [earlier, ask(['eyes', 'thumbs up']), starting], HEAD, [], T0)[0];
    expect(ended).toMatchObject({ verdict: 'clean', runJudged: true });
    // A failure that leaves the earlier review standing is judged too, so a saved "running" gives way to it.
    expect(verdictsFrom([], [earlier, ask(['confused']), starting], HEAD, [], T0)[0]).toMatchObject({ verdict: 'findings', count: 2, runJudged: true });
    // A new request starts the next run: its "Starting" line is that run's.
    const again: BotComment = { ...ask([], 1), anchor: 'issuecomment-13' };
    const next: BotComment = { ...starting, anchor: 'issuecomment-14', createdAt: at(2) };
    expect(verdictsFrom([], [earlier, ask(['thumbs up']), again, next], HEAD, [], T0 + 3 * 60_000)[0]).toMatchObject({ verdict: 'running' });
  });

  it('keeps what its reaction said over the check that ran for the request', () => {
    useCustomBots([REACTING]);
    const ran = (conclusion: RawCheckRun['conclusion']): RawCheckRun => check({ status: 'completed', conclusion, startedAt: at(-0.5), completedAt: at(-0.1) });
    // Finished seconds ago: no report is awaited, the reaction was the end.
    expect(verdictsFrom([ran('success')], [earlier, ask(['eyes', 'thumbs up'])], HEAD, [], T0)[0]).toMatchObject({ verdict: 'clean', sourceId: 'issuecomment-10', runJudged: true });
    // A failure keeps the review its reaction left standing, whatever the check concluded.
    expect(verdictsFrom([ran('success')], [earlier, ask(['confused'])], HEAD, [], T0)[0]).toMatchObject({ verdict: 'findings', count: 2, sourceId: 'issuecomment-1', runJudged: true });
    // A done run whose check failed says more than "clean".
    expect(verdictsFrom([ran('failure')], [earlier, ask(['thumbs up'])], HEAD, [], T0)[0]).toMatchObject({ verdict: 'failed', runJudged: true });
    // A check begun well after the request is a newer run (CI after a push): an old failure does not outlast its pass.
    const later = check({ status: 'completed', conclusion: 'success', startedAt: at(20), completedAt: at(25) });
    expect(verdictsFrom([later], [earlier, ask(['confused'], -1)], HEAD, [], T0 + 30 * 60_000)[0]).toMatchObject({ verdict: 'clean', runJudged: true });
  });

  it('keeps a summary the bot rewrote after the request over its done reaction', () => {
    useCustomBots([REACTING]);
    const rewritten: BotComment = { ...earlier, body: 'Found 1 issue in this change.', editedAt: at(0) };
    expect(verdictsFrom([], [rewritten, ask(['thumbs up'])], HEAD, [], T0)[0]).toMatchObject({ verdict: 'findings', count: 1, sourceId: 'issuecomment-1' });
    // Rewritten before the request, it is the run before: done says this one found nothing.
    expect(verdictsFrom([], [{ ...rewritten, editedAt: at(-5) }, ask(['thumbs up'])], HEAD, [], T0)[0]).toMatchObject({ verdict: 'clean', sourceId: 'issuecomment-10' });
  });

  it('reads a "Starting" line well after the ended request as a run the bot began on its own', () => {
    useCustomBots([REACTING]);
    const starting: BotComment = { author: 'my-reviewer[bot]', body: 'Starting review.', anchor: 'issuecomment-15', createdAt: at(-5) };
    expect(verdictsFrom([], [earlier, ask(['thumbs up'], -30), starting], HEAD, [], T0)[0]).toMatchObject({ verdict: 'running' });
  });

  it('keeps a run its reaction ended over a newer request the bot never took', () => {
    useCustomBots([REACTING]);
    const ended = ask(['eyes', 'thumbs up'], -10);
    const ignored: BotComment = { ...ask([], -5), anchor: 'issuecomment-30' };
    expect(verdictsFrom([], [earlier, ended, ignored], HEAD, [], T0)[0]).toMatchObject({ verdict: 'clean', sourceId: 'issuecomment-10', runJudged: true });
  });

  it('leaves reactions alone for a bot that names none', () => {
    useCustomBots([MY_REVIEWER]);
    expect(verdictsFrom([], [ask(['confused'])], HEAD, [], T0)[0]).toMatchObject({ verdict: 'running' });
  });
});
