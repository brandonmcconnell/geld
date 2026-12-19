import { describe, expect, it } from 'vitest';
import type { BotComment, BotVerdictRecord, RawCheckRun } from '@geld/review';
import type { BotRequestClick, BotRequestInput } from './bot-requests';
import { ACK_GRACE_MS, STATUS_LINE_STALE_MS, useCustomBots } from '@geld/review';
import { awaitingReaction, botRequestStates, nextRequestDeadline, REQUEST_ACK_MS, REQUEST_ACK_SLOW_MS, withBotRequests } from './bot-requests';

const T0 = Date.parse('2026-11-04T10:00:00Z');
const iso = (ms: number): string => new Date(ms).toISOString();

function input(overrides: Partial<BotRequestInput>): BotRequestInput {
  return { clicks: new Map(), comments: [], checks: [], bots: [], now: T0, ...overrides };
}

const click = (at: number, posted: boolean | null = true, before: readonly string[] = []): ReadonlyMap<string, BotRequestClick> => new Map([['greptile', { at, posted, before: new Set(before) }]]);
const trigger = (at: number, body: string, reactedBy?: readonly string[], anchor = 'issuecomment-1'): BotComment => ({ author: 'brandonmcconnell', body, anchor, createdAt: iso(at), ...(reactedBy === undefined ? {} : { reactedBy }) });
const record = (id: string, login: string, verdict: BotVerdictRecord['verdict']): BotVerdictRecord => ({ id, login, verdict, reviewedSha: 'abc' });

describe('botRequestStates', () => {
  it('spins from the click, before the trigger comment is on the page', () => {
    const states = botRequestStates(input({ clicks: click(T0, null), now: T0 + 1_000 }));
    expect(states.get('greptile')).toEqual({ kind: 'starting', until: T0 + REQUEST_ACK_MS });
  });

  it('reads a bot that reacts as unanswered once its window passes with no sign', () => {
    const states = botRequestStates(input({ clicks: click(T0), comments: [trigger(T0 + 500, '@greptileai')], now: T0 + REQUEST_ACK_MS + 1 }));
    expect(states.get('greptile')).toEqual({ kind: 'unanswered', reason: 'silent' });
  });

  it('clears the request once the bot reacts to the trigger', () => {
    const states = botRequestStates(input({ clicks: click(T0), comments: [trigger(T0 + 500, '@greptileai', ['greptile-apps[bot]'])], now: T0 + 5_000 }));
    expect(states.has('greptile')).toBe(false);
  });

  it('picks up an answer that comes after the window', () => {
    const answer: BotComment = { author: 'greptile-apps[bot]', body: 'Confidence Score: 5/5', anchor: 'issuecomment-2', createdAt: iso(T0 + 45_000) };
    const states = botRequestStates(input({ clicks: click(T0), comments: [trigger(T0 + 500, '@greptileai'), answer], now: T0 + 50_000 }));
    expect(states.has('greptile')).toBe(false);
  });

  it('says a trigger that never posted was not posted', () => {
    const states = botRequestStates(input({ clicks: click(T0, false), now: T0 + 1_000 }));
    expect(states.get('greptile')).toEqual({ kind: 'unanswered', reason: 'not-posted' });
  });

  it('gives a bot that never reacts the longer window, timed from its trigger comment', () => {
    const comments = [trigger(T0, 'bugbot run')];
    expect(botRequestStates(input({ comments, bots: [record('bugbot', 'cursor[bot]', 'running')], now: T0 + 30_000 })).get('bugbot')).toEqual({ kind: 'starting', until: T0 + REQUEST_ACK_SLOW_MS });
    expect(botRequestStates(input({ comments, bots: [record('bugbot', 'cursor[bot]', 'running')], now: T0 + REQUEST_ACK_SLOW_MS + 1 })).get('bugbot')).toEqual({ kind: 'unanswered', reason: 'silent' });
  });

  it('gives a bot that answers late, with no reaction or check, its own longer window', () => {
    // Augment's review lands 2.5 to 8.5 minutes after `augment review`; at 60 s it read "no response" on every run.
    const comments = [trigger(T0, 'augment review')];
    const bots = [record('augment', 'augmentcode[bot]', 'running')];
    expect(botRequestStates(input({ comments, bots, now: T0 + 5 * 60_000 })).get('augment')).toEqual({ kind: 'starting', until: T0 + 10 * 60_000 });
    expect(botRequestStates(input({ comments, bots, now: T0 + 10 * 60_000 + 1 })).get('augment')).toEqual({ kind: 'unanswered', reason: 'silent' });
  });

  it('leaves an old request alone once the verdicts have settled it, outside the visit that asked', () => {
    const states = botRequestStates(input({ comments: [trigger(T0, 'bugbot run')], bots: [record('bugbot', 'cursor[bot]', 'clean')], now: T0 + 10 * 60_000 }));
    expect(states.has('bugbot')).toBe(false);
  });

  it('reads a check run under way as the bot taking the request', () => {
    const check: RawCheckRun = { name: 'Cursor Bugbot', status: 'in_progress', conclusion: null, sha: 'abc' };
    const states = botRequestStates(input({ comments: [trigger(T0, 'bugbot run')], checks: [check], bots: [record('bugbot', 'cursor[bot]', 'running')], now: T0 + 90_000 }));
    expect(states.has('bugbot')).toBe(false);
  });

  it('reads a check a repository named for its custom bot as that bot taking the request', () => {
    useCustomBots([{ login: 'my-reviewer[bot]', checks: ['Internal code review'], triggers: ['@my-reviewer review'] }]);
    try {
      const asked = [trigger(T0, '@my-reviewer review')];
      const bots = [record('custom:my-reviewer[bot]', 'my-reviewer[bot]', 'running')];
      const base = { comments: asked, bots, now: T0 + 30_000 };
      expect(botRequestStates(input(base)).get('custom:my-reviewer[bot]')).toEqual({ kind: 'starting', until: T0 + REQUEST_ACK_SLOW_MS });
      const check: RawCheckRun = { name: 'Internal code review', status: 'in_progress', conclusion: null, sha: 'abc' };
      expect(botRequestStates(input({ ...base, checks: [check] })).has('custom:my-reviewer[bot]')).toBe(false);
    } finally {
      useCustomBots([]);
    }
  });

  it('reads each bot of one /geld run command from the workflow\u2019s status reply, past its single reaction', () => {
    const refused = { ...trigger(T0, '/geld run greptile bugbot'), reactions: [{ login: 'github-actions[bot]', emoji: 'thumbs down' }] };
    const replied: BotComment = { ...refused, runAnswers: { greptile: 'queued', bugbot: 'failed' } };
    const bots = [record('greptile', 'greptile-apps[bot]', 'running'), record('bugbot', 'cursor[bot]', 'running')];
    const without = botRequestStates(input({ comments: [refused], bots, now: T0 + 5_000 }));
    expect(without.get('greptile')).toEqual({ kind: 'unanswered', reason: 'silent' });
    const states = botRequestStates(input({ comments: [replied], bots, now: T0 + 5_000 }));
    expect(states.has('greptile')).toBe(false);
    expect(states.get('bugbot')).toEqual({ kind: 'unanswered', reason: 'silent' });
    // Answered by the reply, the command's reactions need no further reading.
    expect(awaitingReaction([{ ...trigger(T0, '/geld run greptile'), runAnswers: { greptile: 'queued' } }])).toEqual([]);
  });

  it('never tells a custom bot with no way to acknowledge unanswered: it may say nothing until its run is over', () => {
    useCustomBots([{ login: 'my-reviewer[bot]', checks: [], triggers: ['@my-reviewer review'] }]);
    try {
      const asked = [trigger(T0, '@my-reviewer review')];
      const bots = [record('custom:my-reviewer[bot]', 'my-reviewer[bot]', 'running')];
      const base = { comments: asked, bots };
      expect(botRequestStates(input({ ...base, now: T0 + 30_000 })).get('custom:my-reviewer[bot]')).toEqual({ kind: 'starting', until: T0 + REQUEST_ACK_SLOW_MS });
      expect(botRequestStates(input({ ...base, now: T0 + 10 * 60_000 })).has('custom:my-reviewer[bot]')).toBe(false);
    } finally {
      useCustomBots([]);
    }
    // A registry bot that gave no sign is still told unanswered.
    expect(botRequestStates(input({ comments: [trigger(T0, '@greptileai')], bots: [record('greptile', 'greptile-apps[bot]', 'running')], now: T0 + 10 * 60_000 })).get('greptile')).toEqual({ kind: 'unanswered', reason: 'silent' });
  });

  it('takes only a custom bot’s own sign as it taking the request, not a look-alike’s reaction or comment', () => {
    useCustomBots([{ login: 'my-reviewer[bot]', checks: [], triggers: ['@my-reviewer review'], reactions: { running: ['eyes'], done: [], failed: [] } }]);
    try {
      const id = 'custom:my-reviewer[bot]';
      const ask = trigger(T0, '@my-reviewer review');
      const bots = [record(id, 'my-reviewer[bot]', 'running')];
      const now = T0 + REQUEST_ACK_MS + 1_000;
      const lookalike: BotComment = { ...ask, reactedBy: ['my-reviewer'], reactions: [{ login: 'my-reviewer', emoji: 'eyes' }] };
      const spoke: BotComment = { author: 'my-reviewer', body: 'On it.', anchor: 'issuecomment-9', createdAt: iso(T0 + 5_000) };
      expect(botRequestStates(input({ comments: [lookalike, spoke], bots, now })).get(id)).toEqual({ kind: 'unanswered', reason: 'silent' });
      const own: BotComment = { ...ask, reactedBy: ['my-reviewer[bot]'], reactions: [{ login: 'my-reviewer[bot]', emoji: 'eyes' }] };
      expect(botRequestStates(input({ comments: [own], bots, now })).has(id)).toBe(false);
    } finally {
      useCustomBots([]);
    }
  });

  it('reads the Geld workflow\u2019s answer to a /geld run command, not the bot\u2019s', () => {
    const run = (reactions: BotComment['reactions']): BotComment => ({ ...trigger(T0, '/geld run greptile'), ...(reactions === undefined ? {} : { reactions }) });
    expect(botRequestStates(input({ comments: [run(undefined)], bots: [record('greptile', 'greptile-apps[bot]', 'running')], now: T0 + 30_000 })).get('greptile')).toEqual({ kind: 'starting', until: T0 + REQUEST_ACK_SLOW_MS });
    expect(botRequestStates(input({ comments: [run([{ login: 'github-actions[bot]', emoji: 'rocket' }])], now: T0 + 30_000 })).has('greptile')).toBe(false);
    expect(botRequestStates(input({ comments: [run([{ login: 'github-actions[bot]', emoji: 'thumbs down' }])], now: T0 + 5_000 })).get('greptile')).toEqual({ kind: 'unanswered', reason: 'silent' });
  });

  it('never lends a retry the reaction of the request before it, nor hides that the retry did not post', () => {
    const earlier = trigger(T0 - 60_000, '@greptileai', ['greptile-apps[bot]'], 'issuecomment-9');
    expect(botRequestStates(input({ clicks: click(T0, null, ['issuecomment-9']), comments: [earlier], now: T0 + 1_000 })).get('greptile')).toEqual({ kind: 'starting', until: T0 + REQUEST_ACK_MS });
    expect(botRequestStates(input({ clicks: click(T0, false, ['issuecomment-9']), comments: [earlier], now: T0 + 1_000 })).get('greptile')).toEqual({ kind: 'unanswered', reason: 'not-posted' });
  });

  it('gives a trigger typed into GitHub after a stale click a window of its own', () => {
    const typed = trigger(T0 + 10 * 60_000, '@greptileai', undefined, 'issuecomment-7');
    expect(botRequestStates(input({ clicks: click(T0, false), comments: [typed], now: T0 + 10 * 60_000 + 1_000 })).get('greptile')).toEqual({ kind: 'starting', until: T0 + 10 * 60_000 + REQUEST_ACK_MS });
  });

  it('lets the bot\u2019s own answer win over a workflow \u{1F44E} that covered another bot', () => {
    const run: BotComment = { ...trigger(T0, '/geld run greptile bugbot'), reactions: [{ login: 'github-actions[bot]', emoji: 'thumbs down' }] };
    const answer: BotComment = { author: 'greptile-apps[bot]', body: 'Confidence Score: 5/5', anchor: 'issuecomment-2', createdAt: iso(T0 + 90_000) };
    expect(botRequestStates(input({ comments: [run, answer], now: T0 + 100_000 })).has('greptile')).toBe(false);
  });

  it('leaves a settled review alone after an old /geld run refusal, outside the visit that asked', () => {
    const run: BotComment = { ...trigger(T0, '/geld run greptile'), reactions: [{ login: 'github-actions[bot]', emoji: 'thumbs down' }] };
    expect(botRequestStates(input({ comments: [run], bots: [record('greptile', 'greptile-apps[bot]', 'clean')], now: T0 + 10 * 60_000 })).has('greptile')).toBe(false);
    expect(botRequestStates(input({ comments: [run], bots: [record('greptile', 'greptile-apps[bot]', 'clean')], now: T0 + 5_000 })).get('greptile')).toEqual({ kind: 'unanswered', reason: 'silent' });
  });

  it('does not read a mention of a trigger in prose as a request', () => {
    const prose = trigger(T0, 'The previous bugbot run found nothing, so this looks fine to me.');
    expect(botRequestStates(input({ comments: [prose], now: T0 + 1_000 })).size).toBe(0);
  });

  it('does not read a bot quoting its own command as a request', () => {
    const own: BotComment = { author: 'greptile-apps[bot]', body: 'Comment @greptileai to re-run', anchor: 'issuecomment-3', createdAt: iso(T0) };
    expect(botRequestStates(input({ comments: [own], now: T0 + 1_000 })).size).toBe(0);
  });
});

describe('awaitingReaction', () => {
  it('lists the triggers a reacting bot has not reacted to yet, with when its grace ends', () => {
    const waiting = trigger(T0, '@greptileai', undefined, 'issuecomment-1');
    const reacted = trigger(T0, '@greptileai', ['greptile-apps[bot]'], 'issuecomment-2');
    expect(awaitingReaction([waiting, reacted])).toEqual([{ anchor: 'issuecomment-1', at: T0, until: T0 + ACK_GRACE_MS }]);
  });

  it('leaves out bots that start silently', () => {
    expect(awaitingReaction([trigger(T0, 'bugbot run')])).toEqual([]);
  });

  it('reads a custom bot’s latest request again until its reaction says how the run ended', () => {
    useCustomBots([{ login: 'my-reviewer[bot]', checks: [], triggers: ['@my-reviewer review'], reactions: { running: ['eyes'], done: ['thumbs up'], failed: ['confused'] } }]);
    try {
      const older = trigger(T0 - 60_000, '@my-reviewer review', undefined, 'issuecomment-5');
      const ask = trigger(T0, '@my-reviewer review', undefined, 'issuecomment-6');
      // Not reacted to yet: only its grace to acknowledge, and only the latest request.
      expect(awaitingReaction([older, ask])).toEqual([{ anchor: 'issuecomment-6', at: T0, until: T0 + ACK_GRACE_MS }]);
      const taken: BotComment = { ...ask, reactions: [{ login: 'my-reviewer[bot]', emoji: 'eyes' }] };
      expect(awaitingReaction([older, taken])).toEqual([{ anchor: 'issuecomment-6', at: T0, until: T0 + STATUS_LINE_STALE_MS }]);
      const done: BotComment = { ...ask, reactions: [{ login: 'my-reviewer[bot]', emoji: 'eyes' }, { login: 'my-reviewer[bot]', emoji: 'thumbs up' }] };
      expect(awaitingReaction([older, done])).toEqual([]);
      // A look-alike account's "done" does not end the wait for the bot's own.
      const lookalike: BotComment = { ...ask, reactions: [{ login: 'my-reviewer[bot]', emoji: 'eyes' }, { login: 'my-reviewer', emoji: 'thumbs up' }] };
      expect(awaitingReaction([older, lookalike])).toEqual([{ anchor: 'issuecomment-6', at: T0, until: T0 + STATUS_LINE_STALE_MS }]);
    } finally {
      useCustomBots([]);
    }
  });

  it('reads again the request a custom bot took when a newer one has gone unanswered', () => {
    useCustomBots([{ login: 'my-reviewer[bot]', checks: [], triggers: ['@my-reviewer review'], reactions: { running: ['eyes'], done: ['thumbs up'], failed: [] } }]);
    try {
      const taken: BotComment = { ...trigger(T0, '@my-reviewer review', undefined, 'issuecomment-20'), reactions: [{ login: 'my-reviewer[bot]', emoji: 'eyes' }], reactedBy: ['my-reviewer[bot]'] };
      const retry = trigger(T0 + 60_000, '@my-reviewer review', undefined, 'issuecomment-21');
      expect(awaitingReaction([taken, retry])).toEqual([
        { anchor: 'issuecomment-21', at: T0 + 60_000, until: T0 + 60_000 + ACK_GRACE_MS },
        { anchor: 'issuecomment-20', at: T0, until: T0 + STATUS_LINE_STALE_MS },
      ]);
      // Once the taken request says how it ended, nothing before the retry needs reading.
      const ended: BotComment = { ...taken, reactions: [{ login: 'my-reviewer[bot]', emoji: 'eyes' }, { login: 'my-reviewer[bot]', emoji: 'thumbs up' }] };
      expect(awaitingReaction([ended, retry])).toEqual([{ anchor: 'issuecomment-21', at: T0 + 60_000, until: T0 + 60_000 + ACK_GRACE_MS }]);
    } finally {
      useCustomBots([]);
    }
  });

  it('reads a comment asking several bots again for as long as the longest of their waits', () => {
    useCustomBots([
      { login: 'my-reviewer[bot]', checks: [], triggers: ['@my-reviewer review'], reactions: { running: ['eyes'], done: ['thumbs up'], failed: [] } },
      { login: 'second-look[bot]', checks: [], triggers: ['@second-look review'], reactions: { running: ['eyes'], done: [], failed: [] } },
    ]);
    try {
      // My Reviewer took it and has not said how it went (a long wait), Second Look has not reacted at all (a short one).
      const both: BotComment = { ...trigger(T0, '@my-reviewer review @second-look review', undefined, 'issuecomment-8'), reactions: [{ login: 'my-reviewer[bot]', emoji: 'eyes' }], reactedBy: ['my-reviewer[bot]'] };
      expect(awaitingReaction([both])).toEqual([{ anchor: 'issuecomment-8', at: T0, until: T0 + STATUS_LINE_STALE_MS }]);
    } finally {
      useCustomBots([]);
    }
  });

  it('waits on a custom bot that only says it took the request until the bot itself does, not a look-alike', () => {
    useCustomBots([{ login: 'my-reviewer[bot]', checks: [], triggers: ['@my-reviewer review'], reactions: { running: ['eyes'], done: [], failed: [] } }]);
    try {
      const ask = trigger(T0, '@my-reviewer review', undefined, 'issuecomment-7');
      const lookalike: BotComment = { ...ask, reactedBy: ['my-reviewer'], reactions: [{ login: 'my-reviewer', emoji: 'eyes' }] };
      expect(awaitingReaction([lookalike])).toEqual([{ anchor: 'issuecomment-7', at: T0, until: T0 + ACK_GRACE_MS }]);
      // Its own reaction, but not the one it names for taking a request, is no answer either.
      const other: BotComment = { ...ask, reactedBy: ['my-reviewer[bot]'], reactions: [{ login: 'my-reviewer[bot]', emoji: 'heart' }] };
      expect(awaitingReaction([other])).toHaveLength(1);
      const own: BotComment = { ...ask, reactedBy: ['my-reviewer[bot]'], reactions: [{ login: 'my-reviewer[bot]', emoji: 'eyes' }] };
      expect(awaitingReaction([own])).toEqual([]);
    } finally {
      useCustomBots([]);
    }
  });

  it('waits on the Geld workflow’s answer to a /geld run command, once per comment, until it reacts', () => {
    const asked = trigger(T0, '/geld run greptile bugbot', undefined, 'issuecomment-3');
    expect(awaitingReaction([asked])).toEqual([{ anchor: 'issuecomment-3', at: T0, until: T0 + ACK_GRACE_MS }]);
    const queued: BotComment = { ...asked, reactions: [{ login: 'github-actions[bot]', emoji: 'rocket' }] };
    const refused: BotComment = { ...asked, reactions: [{ login: 'github-actions[bot]', emoji: 'thumbs down' }] };
    const byPerson: BotComment = { ...asked, reactions: [{ login: 'alice', emoji: 'rocket' }] };
    expect(awaitingReaction([queued])).toEqual([]);
    expect(awaitingReaction([refused])).toEqual([]);
    expect(awaitingReaction([byPerson])).toHaveLength(1);
  });
});

describe('withBotRequests', () => {
  it('runs a bot that is starting, adding one that never ran here', () => {
    const bots = withBotRequests([record('greptile', 'greptile-apps[bot]', 'clean')], new Map([['greptile', { kind: 'starting', until: T0 }], ['bugbot', { kind: 'starting', until: T0 }]]), 'abc');
    expect(bots.map((bot) => [bot.id, bot.verdict])).toEqual([
      ['greptile', 'running'],
      ['bugbot', 'running'],
    ]);
  });

  it('turns a run that only the request vouched for into no word, and keeps a settled verdict', () => {
    const states = new Map([['greptile', { kind: 'unanswered', reason: 'silent' }], ['bugbot', { kind: 'unanswered', reason: 'silent' }]] as const);
    const bots = withBotRequests([record('greptile', 'greptile-apps[bot]', 'running'), record('bugbot', 'cursor[bot]', 'clean')], states, 'abc');
    expect(bots.map((bot) => bot.verdict)).toEqual(['unknown', 'clean']);
  });
});

describe('nextRequestDeadline', () => {
  it('is the earliest end of a starting window', () => {
    expect(nextRequestDeadline(new Map([['a', { kind: 'starting', until: 9 }], ['b', { kind: 'starting', until: 5 }], ['c', { kind: 'unanswered', reason: 'silent' }]] as const))).toBe(5);
    expect(nextRequestDeadline(new Map())).toBeNull();
  });
});
