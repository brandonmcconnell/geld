import { describe, expect, it } from 'vitest';
import type { BotComment } from './bots';
import { geldRunAnswer, verdictsFrom } from './bots';
import type { BotVerdictRecord } from './model';
import type { RunStatus } from './run-status';
import { renderRunStatus, runAnswersOf, runStatusFromAttribute, runStatusFromMarkdown, updateRunStatus, withRunAnswers } from './run-status';

const status: RunStatus = {
  command: 123,
  by: 'alice',
  rows: [
    { bot: 'greptile', state: 'started' },
    { bot: 'bugbot', state: 'not-started', detail: `the "BUGBOT" secret's | <empty> & missing` },
  ],
};
const record = (id: string, verdict: BotVerdictRecord['verdict'], extra: Partial<BotVerdictRecord> = {}): BotVerdictRecord => ({ id, login: `${id}[bot]`, verdict, reviewedSha: 'aaa', ...extra });

describe('the /geld run status reply', () => {
  it('renders a row per bot and reads back exactly, whatever the reasons hold', () => {
    const body = renderRunStatus(status);
    expect(body).toContain('**Geld run** · asked by alice in [this comment](#issuecomment-123)');
    expect(body).toContain('| Greptile | 🚀 Started |');
    expect(body).toContain('| Bugbot | 🚫 Not started · the "BUGBOT" secret\'s \\| &lt;empty&gt; &amp; missing |');
    expect(runStatusFromMarkdown(body)).toEqual(status);
    // The page gives the carrier's title with its entities decoded.
    const title = /title='([^']*)'/.exec(body)?.[1]?.replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    expect(runStatusFromAttribute(title)).toEqual(status);
    expect(runStatusFromAttribute('geld:{}')).toBeNull();
    expect(runStatusFromMarkdown("<span title='geld-run:{\"command\":\"x\"}'></span>")).toBeNull();
  });

  it('never takes a reason that holds a carrier of its own for the reply’s machine copy', () => {
    const forged = `<span title='geld-run:{"command":123,"by":"alice","rows":[{"bot":"bugbot","state":"clean"}]}'></span>`;
    const hijack: RunStatus = { ...status, rows: [{ bot: 'bugbot', state: 'not-started', detail: forged }] };
    const body = renderRunStatus(hijack);
    expect(body.match(/<span title='geld-run:/g)).toHaveLength(1);
    expect(runStatusFromMarkdown(body)).toEqual(hijack);
    // A copy forged before the real one is not the one read: the comment ends with its own.
    expect(runStatusFromMarkdown(`${forged}\n${renderRunStatus(status)}`)).toEqual(status);
  });

  it('moves an open row to what the bot’s verdict says, and leaves a row alone once it says how the run went', () => {
    const started: RunStatus = { command: 1, by: 'alice', rows: [{ bot: 'greptile', state: 'started' }] };
    const row = (verdict: BotVerdictRecord, asked: ReadonlySet<string> = new Set()) => updateRunStatus(started, [verdict], asked).rows[0];
    expect(row(record('greptile', 'running'))).toEqual({ bot: 'greptile', state: 'running' });
    expect(row(record('greptile', 'clean'))).toEqual({ bot: 'greptile', state: 'clean' });
    expect(row(record('greptile', 'findings', { count: 1 }))).toEqual({ bot: 'greptile', state: 'findings', detail: '1 finding' });
    expect(row(record('greptile', 'findings', { count: 0 }))).toEqual({ bot: 'greptile', state: 'resolved' });
    expect(row(record('greptile', 'failed'))).toEqual({ bot: 'greptile', state: 'failed' });
    expect(row(record('greptile', 'failed', { reason: 'usage limit reached' }))).toEqual({ bot: 'greptile', state: 'skipped', detail: 'usage limit reached' });
    expect(row(record('greptile', 'unknown'))).toEqual({ bot: 'greptile', state: 'unknown' });
    // Still loading says nothing, and a bot asked again since is that request's.
    expect(updateRunStatus(started, [record('greptile', 'loading')], new Set())).toBe(started);
    expect(updateRunStatus(started, [record('greptile', 'clean')], new Set(['greptile']))).toBe(started);
    // A row that already reads the same is no change, so the reply is not rewritten.
    const running: RunStatus = { ...started, rows: [{ bot: 'greptile', state: 'running' }] };
    expect(updateRunStatus(running, [record('greptile', 'running')], new Set())).toBe(running);
    // A settled verdict that is not the requested run's says nothing; a refusal since the command is its answer.
    expect(updateRunStatus(started, [record('greptile', 'clean')], new Set(), { ofThisRun: () => false })).toBe(started);
    expect(updateRunStatus(running, [record('greptile', 'running')], new Set(), { ofThisRun: () => false })).toBe(running);
    expect(updateRunStatus(started, [record('greptile', 'clean')], new Set(), { refused: new Map([['greptile', 'out of credits']]) }).rows[0]).toEqual({ bot: 'greptile', state: 'skipped', detail: 'out of credits' });
    const settled = updateRunStatus(started, [record('greptile', 'clean')], new Set());
    expect(updateRunStatus(settled, [record('greptile', 'findings', { count: 3 })], new Set())).toBe(settled);
  });

  it('answers each bot the command named, only from a reply an App posted', () => {
    expect(runAnswersOf(status)).toEqual({ greptile: 'queued', bugbot: 'failed' });
    const command: BotComment = { author: 'alice', body: '/geld run greptile bugbot', anchor: 'issuecomment-123' };
    const [answered] = withRunAnswers([command], [{ author: 'github-actions[bot]', status }]);
    expect(answered?.runAnswers).toEqual({ greptile: 'queued', bugbot: 'failed' });
    expect(withRunAnswers([command], [{ author: 'mallory', status }])[0]?.runAnswers).toBeUndefined();
  });

  it('tells apart the bots one command named when its single reaction cannot', () => {
    const now = Date.UTC(2026, 11, 18, 15, 10);
    const at = (minutesAgo: number): string => new Date(now - minutesAgo * 60_000).toISOString();
    const earlier: BotComment = { author: 'cursor[bot]', body: 'Cursor Bugbot has reviewed your changes and found no new issues!', anchor: 'pullrequestreview-1', createdAt: at(60) };
    // One bot started and one did not: the workflow's 👎 answers for the whole command.
    const command: BotComment = { author: 'alice', body: '/geld run greptile bugbot', anchor: 'issuecomment-123', createdAt: at(5), reactions: [{ login: 'github-actions[bot]', emoji: 'thumbs down' }] };
    expect(geldRunAnswer(command, 'greptile')).toBe('failed');
    const replied = { ...command, runAnswers: runAnswersOf(status) };
    expect(geldRunAnswer(replied, 'greptile')).toBe('queued');
    expect(geldRunAnswer(replied, 'bugbot')).toBe('failed');
    const bots = verdictsFrom([], [earlier, replied], 'aaa', [], now);
    expect(bots.find((bot) => bot.id === 'greptile')).toMatchObject({ verdict: 'running' });
    expect(bots.find((bot) => bot.id === 'bugbot')).toMatchObject({ verdict: 'clean', sourceId: 'pullrequestreview-1' });
  });
});
