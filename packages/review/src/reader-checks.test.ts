import { checkRulesOf } from '@geld/core';
import { describe, expect, it } from 'vitest';
import type { BotComment, RawCheckRun } from './bots';
import { botForCheck, REPORT_GRACE_MS, verdictsFrom } from './bots';
import { latestPreviews, previewsFromChecks } from './previews';
import { latestReports, reportsFromChecks } from './reporters';

const HEAD = 'aaa';
const T0 = Date.parse('2026-11-28T15:00:00Z');
const at = (minutes: number): string => new Date(T0 + minutes * 60_000).toISOString();
const botChecks = checkRulesOf(['my-reviewer[bot]: Internal code review']);

function check(overrides: Partial<RawCheckRun> = {}): RawCheckRun {
  return { name: 'Review / Internal code review (pull_request)', status: 'in_progress', conclusion: null, sha: HEAD, ...overrides };
}

const earlier: BotComment = { author: 'my-reviewer[bot]', body: 'Found 2 issues in this change.', anchor: 'issuecomment-1', createdAt: at(-60) };

describe('review bots named by their check (the Action’s `extra-bots`)', () => {
  it('runs from the check alone, before the bot has posted anything', () => {
    expect(verdictsFrom([check()], [], HEAD, [], T0, { botChecks })).toEqual([
      expect.objectContaining({ id: 'custom:my-reviewer[bot]', login: 'my-reviewer[bot]', verdict: 'running', checkName: 'Review / Internal code review (pull_request)' }),
    ]);
    // Without the rule the check is nobody's, so there is no pill at all.
    expect(verdictsFrom([check()], [], HEAD, ['my-reviewer[bot]'], T0)).toEqual([]);
  });

  it('runs again over an earlier finding while a new run’s check is under way', () => {
    const rerun = verdictsFrom([check({ startedAt: at(-1) })], [earlier], HEAD, [], T0, { botChecks });
    expect(rerun[0]).toMatchObject({ id: 'custom:my-reviewer[bot]', verdict: 'running' });
    expect(verdictsFrom([], [earlier], HEAD, ['my-reviewer[bot]'], T0)[0]).toMatchObject({ verdict: 'findings', count: 2 });
  });

  it('reads the finished run from what the bot posted after it began', () => {
    const report: BotComment = { author: 'my-reviewer[bot]', body: 'Found 1 issue in this change.', anchor: 'issuecomment-2', createdAt: at(-1) };
    const done = check({ status: 'completed', conclusion: 'success', startedAt: at(-5), completedAt: at(-1) });
    expect(verdictsFrom([done], [earlier, report], HEAD, [], T0, { botChecks })[0]).toMatchObject({ verdict: 'findings', count: 1, sourceId: 'issuecomment-2' });
  });

  it('takes the check’s word when the bot posts nothing once the grace is over', () => {
    const done = check({ status: 'completed', conclusion: 'success', startedAt: at(-5), completedAt: at(-4) });
    expect(verdictsFrom([done], [earlier], HEAD, [], T0 - 4 * 60_000 + REPORT_GRACE_MS / 2, { botChecks })[0]?.verdict).toBe('running');
    expect(verdictsFrom([done], [earlier], HEAD, [], T0, { botChecks })[0]).toMatchObject({ verdict: 'clean', runJudged: true });
    const failed = check({ status: 'completed', conclusion: 'failure', startedAt: at(-5), completedAt: at(-4) });
    expect(verdictsFrom([failed], [], HEAD, [], T0, { botChecks })[0]?.verdict).toBe('failed');
  });

  it('can name a registry bot’s check the registry does not know', () => {
    const rules = checkRulesOf(['coderabbitai[bot]: Enterprise review']);
    expect(botForCheck('Enterprise review', rules)).toMatchObject({ id: 'coderabbit', login: 'coderabbitai[bot]' });
    expect(botForCheck('Cursor Bugbot', rules)?.id).toBe('bugbot');
    expect(botForCheck('Unit tests', rules)).toBeNull();
  });
});

describe('reports the reader names by their check', () => {
  const rules = checkRulesOf(['Bundle size: size-limit', 'Load tests: perf / *']);

  it('reads state from the conclusion and the headline from the check’s words', () => {
    const reports = reportsFromChecks(
      [
        { name: 'size-limit', status: 'completed', conclusion: 'failure', description: 'Failing after 12s — 312 kB (+4.1 kB)', detailsUrl: 'https://github.com/o/r/actions/runs/1/job/2' },
        { name: 'Unit tests', status: 'completed', conclusion: 'failure', detailsUrl: 'https://github.com/o/r/actions/runs/1/job/3' },
      ],
      rules,
    );
    expect(reports).toEqual([
      { reporter: 'custom:bundle size', title: 'Bundle size', anchor: 'check:size-limit', author: '', state: 'failed', headline: '312 kB (+4.1 kB)', url: 'https://github.com/o/r/actions/runs/1/job/2' },
    ]);
  });

  it('says how it went when the check says nothing, and leaves out a run that did not happen', () => {
    const read = (status: string, conclusion: string | null) => reportsFromChecks([{ name: 'size-limit', status, conclusion, detailsUrl: 'https://example.com/r' }], rules)[0];
    expect(read('in_progress', null)).toMatchObject({ state: 'info', headline: 'Running' });
    expect(read('completed', 'success')).toMatchObject({ state: 'passed', headline: 'Passed' });
    expect(read('completed', 'neutral')).toMatchObject({ state: 'info', headline: 'Neutral' });
    expect(read('completed', 'skipped')).toBeUndefined();
    const timed = reportsFromChecks([{ name: 'size-limit', status: 'completed', conclusion: 'success', description: 'Successful in 8s', detailsUrl: 'https://example.com/r' }], rules)[0];
    expect(timed).toMatchObject({ state: 'passed', headline: 'Passed' });
  });

  it('gives each check a `*` matches a report of its own', () => {
    const reports = reportsFromChecks(
      [
        { name: 'perf / api (pull_request)', status: 'completed', conclusion: 'success', detailsUrl: 'https://example.com/1' },
        { name: 'perf / web (pull_request)', status: 'completed', conclusion: 'failure', detailsUrl: 'https://example.com/2' },
      ],
      rules,
    );
    expect(latestReports(reports).latest.map((entry) => [entry.title, entry.project, entry.state])).toEqual([
      ['Load tests', 'api', 'passed'],
      ['Load tests', 'web', 'failed'],
    ]);
  });

  it('keeps checks whose job names collide apart, so a failure is never hidden behind a pass', () => {
    const deploys = checkRulesOf(['Deploys: *deploy*']);
    const checks = [
      { name: 'CI / deploy (pull_request)', status: 'completed', conclusion: 'failure', detailsUrl: 'https://example.com/1' },
      { name: 'Release / deploy (pull_request)', status: 'completed', conclusion: 'success', detailsUrl: 'https://example.com/2' },
    ];
    expect(latestReports(reportsFromChecks(checks, deploys)).latest.map((entry) => [entry.project, entry.state])).toEqual([
      ['CI / deploy (pull_request)', 'failed'],
      ['Release / deploy (pull_request)', 'passed'],
    ]);
    expect(latestPreviews(previewsFromChecks(checks, deploys)).latest.map((entry) => [entry.project, entry.status])).toEqual([
      ['Deploys · CI / deploy (pull_request)', 'failed'],
      ['Deploys · Release / deploy (pull_request)', 'ready'],
    ]);
  });
});

describe('previews the reader names by their check', () => {
  const rules = checkRulesOf(['Staging: Deploy preview*']);

  it('builds while the check runs, and a Details link off GitHub is the preview', () => {
    expect(previewsFromChecks([{ name: 'Deploy preview', status: 'in_progress', conclusion: null, detailsUrl: 'https://github.com/o/r/actions/runs/1/job/2' }], rules)).toEqual([
      { host: 'check', project: 'Staging', status: 'building', url: null, inspectUrl: 'https://github.com/o/r/actions/runs/1/job/2', anchor: 'check:Deploy preview' },
    ]);
    expect(previewsFromChecks([{ name: 'Deploy preview', status: 'completed', conclusion: 'success', detailsUrl: 'https://pr-12.staging.acme.dev' }], rules)[0]).toMatchObject({ status: 'ready', url: 'https://pr-12.staging.acme.dev', inspectUrl: null });
    expect(previewsFromChecks([{ name: 'Deploy preview', status: 'completed', conclusion: 'failure', detailsUrl: 'https://ghe.acme.dev/o/r/actions/runs/1' }], rules, 'ghe.acme.dev')[0]).toMatchObject({ status: 'failed', url: null });
    expect(previewsFromChecks([{ name: 'Unit tests', status: 'completed', conclusion: 'success' }], rules)).toEqual([]);
  });

  it('keeps one preview per check a `*` matches', () => {
    const previews = previewsFromChecks(
      [
        { name: 'Deploy preview: docs', status: 'completed', conclusion: 'success', detailsUrl: 'https://docs.pr-1.acme.dev' },
        { name: 'Deploy preview: web', status: 'completed', conclusion: 'skipped' },
      ],
      rules,
    );
    expect(latestPreviews(previews).latest.map((entry) => [entry.project, entry.status])).toEqual([
      ['Staging · Deploy preview: docs', 'ready'],
      ['Staging · Deploy preview: web', 'skipped'],
    ]);
  });
});

describe('reader checks at scale', () => {
  it('names a wide matrix of matched checks in linear time', () => {
    const rules = checkRulesOf(['Matrix: *test*', 'Matrix previews: *test*']);
    const checks = Array.from({ length: 3000 }, (_, index) => ({ name: `${index % 2 === 0 ? 'CI' : 'Nightly'} / test ${Math.floor(index / 2)} (pull_request)`, status: 'completed', conclusion: 'success', detailsUrl: `https://example.com/${index}` }));
    const started = performance.now();
    const reports = reportsFromChecks(checks, rules);
    const previews = previewsFromChecks(checks, checkRulesOf(['Matrix previews: *test*']));
    expect(performance.now() - started).toBeLessThan(1000);
    expect(new Set(reports.map((entry) => entry.project)).size).toBe(3000);
    expect(new Set(previews.map((entry) => entry.project)).size).toBe(3000);
  });
});
