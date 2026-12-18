import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import type { BotVerdictRecord, RawIssueComment } from '@geld/review';
import { runStatusFromMarkdown } from '@geld/review';
import { refreshedRunStatuses } from './run-status';

/** The `trigger` job's script from the workflow teams copy, as GitHub's github-script step would run it. */
function triggerScript(): string {
  const workflow = readFileSync(new URL('../examples/geld.yml', import.meta.url), 'utf8').split('\n');
  const job = workflow.findIndex((line) => line === '  trigger:');
  const start = workflow.findIndex((line, index) => index > job && line.trim() === 'script: |');
  const indent = (workflow[start + 1] ?? '').length - (workflow[start + 1] ?? '').trimStart().length;
  const body: string[] = [];
  for (const line of workflow.slice(start + 1)) {
    if (line.trim() !== '' && line.length - line.trimStart().length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join('\n');
}

async function runTrigger(command: string, env: Record<string, string>): Promise<readonly string[]> {
  const posted: string[] = [];
  const github = {
    rest: {
      reactions: { createForIssueComment: async () => ({}) },
      repos: { getCollaboratorPermissionLevel: async () => ({ data: { permission: 'write' } }) },
      issues: { createComment: async (args: { readonly body: string }) => { posted.push(args.body); return {}; } },
    },
  };
  const context = {
    repo: { owner: 'acme', repo: 'app' },
    serverUrl: 'https://github.com',
    payload: { comment: { id: 123, body: command, user: { login: 'alice', type: 'User' } }, issue: { number: 7, pull_request: { html_url: 'https://github.com/acme/app/pull/7' } } },
  };
  const core = { info: () => undefined, notice: () => undefined, warning: () => undefined, setFailed: () => undefined };
  const fetch = async (url: string): Promise<Response> => new Response(JSON.stringify(url.includes('/v1/repositories') ? { items: [{ id: 'repo-1' }] } : {}), { status: 200 });
  const script: unknown = runInThisContext(`(async (github, context, core, fetch, process) => {\n${triggerScript()}\n})`);
  if (typeof script !== 'function') throw new Error('The trigger script did not compile to a function.');
  const done: unknown = Reflect.apply(script, undefined, [github, context, core, fetch, { env }]);
  await done;
  return posted;
}

const record = (id: string, verdict: BotVerdictRecord['verdict'], extra: Partial<BotVerdictRecord> = {}): BotVerdictRecord => ({ id, login: `${id}[bot]`, verdict, reviewedSha: 'aaa', ...extra });

describe('the /geld run status reply', () => {
  it('is posted by the workflow with each bot started or not, in the shape the Action reads', async () => {
    const posted = await runTrigger('/geld run greptile bugbot', { GELD_GREPTILE_SECRET_NAME: 'GREPTILE_API_KEY', GREPTILE_KEY: 'key', GELD_BUGBOT_SECRET_NAME: '' });
    expect(posted).toHaveLength(1);
    const body = posted[0] ?? '';
    expect(body).toContain('| Greptile | 🚀 Started |');
    expect(body).toMatch(/\| Bugbot \| 🚫 Not started · set GELD_BUGBOT_SECRET_NAME/);
    expect(runStatusFromMarkdown(body)).toEqual({
      command: 123,
      by: 'alice',
      rows: [
        { bot: 'greptile', state: 'started' },
        { bot: 'bugbot', state: 'not-started', detail: expect.stringMatching(/^set GELD_BUGBOT_SECRET_NAME/) },
      ],
    });
  });

  it('has its open rows brought up to date by the Action, once, and left alone once they say how the run went', async () => {
    const [reply = ''] = await runTrigger('/geld run greptile bugbot', { GELD_GREPTILE_SECRET_NAME: 'GREPTILE_API_KEY', GREPTILE_KEY: 'key', GELD_BUGBOT_SECRET_NAME: '' });
    const comments: RawIssueComment[] = [
      { databaseId: 123, author: 'alice', body: '/geld run greptile bugbot', createdAt: '2026-12-18T15:00:00Z' },
      { databaseId: 124, author: 'github-actions[bot]', body: reply, createdAt: '2026-12-18T15:00:10Z' },
    ];
    const bots = [record('greptile', 'findings', { count: 2 }), record('bugbot', 'clean')];
    const [edit] = refreshedRunStatuses(comments, bots, null);
    expect(edit?.id).toBe(124);
    expect(edit?.body).toContain('| Greptile | ⚠️ Findings · 2 findings |');
    // A row the workflow never started stays as it was, whatever the bot's earlier run says.
    expect(edit?.body).toMatch(/\| Bugbot \| 🚫 Not started/);
    // Once written, the same verdicts change nothing.
    const updated = comments.map((comment) => (comment.databaseId === 124 ? { ...comment, body: edit?.body ?? '' } : comment));
    expect(refreshedRunStatuses(updated, [record('greptile', 'clean'), record('bugbot', 'clean')], null)).toEqual([]);
  });

  it('leaves a bot asked again since to that later request, and edits only what this token can', async () => {
    const [reply = ''] = await runTrigger('/geld run greptile', { GELD_GREPTILE_SECRET_NAME: 'GREPTILE_API_KEY', GREPTILE_KEY: 'key' });
    const command: RawIssueComment = { databaseId: 123, author: 'alice', body: '/geld run greptile', createdAt: '2026-12-18T15:00:00Z' };
    const status: RawIssueComment = { databaseId: 124, author: 'github-actions[bot]', body: reply, createdAt: '2026-12-18T15:00:10Z' };
    const again: RawIssueComment = { databaseId: 125, author: 'bob', body: '@greptileai', createdAt: '2026-12-18T15:05:00Z' };
    expect(refreshedRunStatuses([command, status, again], [record('greptile', 'running')], null)).toEqual([]);
    expect(refreshedRunStatuses([command, { ...status, author: 'mallory' }], [record('greptile', 'running')], null)).toEqual([]);
    expect(refreshedRunStatuses([command, { ...status, author: 'geld-app[bot]' }], [record('greptile', 'running')], 'geld-app[bot]')).toHaveLength(1);
  });
});
