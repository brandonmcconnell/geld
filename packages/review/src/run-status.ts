/**
 * The Geld workflow's reply to a `/geld run` command: one comment listing each bot the command named and how its run
 * stands. The workflow's `trigger` job posts it with each bot started or not (apps/action/examples/geld.yml writes
 * the same shape, so keep the two in step), the summary Action rewrites the rows as the bots report, and the extension
 * reads which bots the command started from it instead of the command's one 🚀 or 👎.
 *
 * The machine copy rides in an empty `<span title='geld-run:…'>`, as the summary's payload does: GitHub keeps `title`
 * on a span and drops HTML comments from the rendered page.
 */

import type { BotComment } from './bots';
import { botTitle } from './bots';
import type { BotVerdictRecord } from './model';

export const RUN_STATUS_PREFIX = 'geld-run:';
export const RUN_STATUS_SELECTOR = `span[title^="${RUN_STATUS_PREFIX}"]`;

export const RUN_ROW_STATES = ['started', 'not-started', 'failed', 'running', 'clean', 'findings', 'resolved', 'skipped', 'unknown'] as const;
export type RunRowState = (typeof RUN_ROW_STATES)[number];

export interface RunStatusRow {
  /** The bot's registry id (`greptile`, `bugbot`, `devin`). */
  readonly bot: string;
  readonly state: RunRowState;
  /** Why it was not started, failed or was skipped, or how many findings it has. */
  readonly detail?: string;
}

export interface RunStatus {
  /** The command comment's id (`issuecomment-<id>`). */
  readonly command: number;
  /** Who posted the command. */
  readonly by: string;
  readonly rows: readonly RunStatusRow[];
}

const ROW_WORDS: Readonly<Record<RunRowState, string>> = {
  started: '🚀 Started',
  'not-started': '🚫 Not started',
  failed: '❌ Failed',
  running: '⏳ Running',
  clean: '✅ Clean',
  findings: '⚠️ Findings',
  resolved: '✅ Resolved',
  skipped: '⏭️ Skipped',
  unknown: '❔ No word',
};

/** States a row still moves on from: the run the command started has not said how it went. */
const OPEN_STATES: ReadonlySet<RunRowState> = new Set(['started', 'running']);

function isRowState(value: unknown): value is RunRowState {
  return typeof value === 'string' && RUN_ROW_STATES.some((state) => state === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The status from its JSON, or null when it is not one. */
export function parseRunStatus(json: string): RunStatus | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isRecord(value) || typeof value.command !== 'number' || !Number.isInteger(value.command) || typeof value.by !== 'string' || !Array.isArray(value.rows)) return null;
  const rows: RunStatusRow[] = [];
  for (const row of value.rows) {
    if (!isRecord(row) || typeof row.bot !== 'string' || !/^[a-z][a-z0-9-]*$/.test(row.bot) || !isRowState(row.state)) return null;
    const detail = typeof row.detail === 'string' && row.detail.trim() !== '' ? row.detail.trim() : null;
    rows.push({ bot: row.bot, state: row.state, ...(detail === null ? {} : { detail }) });
  }
  return { command: value.command, by: value.by, rows };
}

/** The status from a carrier's `title` as the page gives it (entities decoded), or null. */
export function runStatusFromAttribute(title: string | null | undefined): RunStatus | null {
  if (title === null || title === undefined || !title.startsWith(RUN_STATUS_PREFIX)) return null;
  return parseRunStatus(title.slice(RUN_STATUS_PREFIX.length));
}

function decodeEntities(text: string): string {
  return text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/** The status from a comment's markdown, as the API gives it, or null: the last carrier, the one the comment ends with. */
export function runStatusFromMarkdown(body: string): RunStatus | null {
  const matches = [...body.matchAll(/<span title='geld-run:([^']*)'><\/span>/g)];
  const last = matches[matches.length - 1]?.[1];
  return last === undefined ? null : parseRunStatus(decodeEntities(last));
}

/** A table cell's text: one line, short, no pipe to end the cell early and no markup (a bot's error text is not ours to render). */
function cell(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return (line.length > 200 ? `${line.slice(0, 199)}…` : line).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\|/g, '\\|');
}

/** The comment's markdown: who asked and where, one row per bot, and the machine copy. */
export function renderRunStatus(status: RunStatus): string {
  const rows = status.rows.map((row) => `| ${cell(botTitle(row.bot, row.bot))} | ${cell(row.detail === undefined ? ROW_WORDS[row.state] : `${ROW_WORDS[row.state]} · ${row.detail}`)} |`);
  const attribute = (RUN_STATUS_PREFIX + JSON.stringify(status)).replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return [
    `**Geld run** · asked by ${cell(status.by)} in [this comment](#issuecomment-${status.command})`,
    '',
    '| Bot | Status |',
    '| --- | --- |',
    ...rows,
    '',
    `<sub>Updated as the bots report.</sub><span title='${attribute}'></span>`,
  ].join('\n');
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** A row as a bot's verdict tells it, or null when the verdict says nothing about the run (still loading). */
function rowFromVerdict(bot: string, record: BotVerdictRecord): RunStatusRow | null {
  switch (record.verdict) {
    case 'running':
      return { bot, state: 'running' };
    case 'loading':
      return null;
    case 'clean':
      return { bot, state: 'clean' };
    case 'findings':
      if (record.count === 0) return { bot, state: 'resolved' };
      return record.count === undefined ? { bot, state: 'findings' } : { bot, state: 'findings', detail: plural(record.count, 'finding') };
    case 'failed':
      return record.reason === undefined ? { bot, state: 'failed' } : { bot, state: 'skipped', detail: record.reason };
    case 'unknown':
      return { bot, state: 'unknown' };
  }
}

/** What else decides a row: whether a verdict is the requested run's, and refusals the bots posted since the command. */
export interface RunStatusEvidence {
  /**
   * Whether a settled verdict says how the requested run went, rather than standing for an earlier one: a bot that
   * refuses a run keeps its last real review as its verdict (`verdictsFrom`), which is not this run's.
   */
  readonly ofThisRun?: (record: BotVerdictRecord) => boolean;
  /** Bots that refused since the command, with their reason: that is how the requested run went. */
  readonly refused?: ReadonlyMap<string, string>;
}

/** An open row's next reading: the bot's refusal since the command, else its verdict when that is the requested run's. */
function nextRow(bot: string, record: BotVerdictRecord | undefined, evidence: RunStatusEvidence): RunStatusRow | null {
  const refusal = evidence.refused?.get(bot);
  if (refusal !== undefined) return { bot, state: 'skipped', detail: refusal };
  if (record === undefined) return null;
  const settled = record.verdict !== 'running' && record.verdict !== 'loading';
  if (settled && evidence.ofThisRun?.(record) === false) return null;
  return rowFromVerdict(bot, record);
}

/**
 * The status with the bots' verdicts laid over the rows still open (started or running): once a row says how the
 * run went it stands, and a bot asked again since (`askedSince`) is that later request's, so its row stands too.
 */
export function updateRunStatus(status: RunStatus, bots: readonly BotVerdictRecord[], askedSince: ReadonlySet<string>, evidence: RunStatusEvidence = {}): RunStatus {
  const rows = status.rows.map((row) => {
    if (!OPEN_STATES.has(row.state) || askedSince.has(row.bot)) return row;
    const next = nextRow(row.bot, bots.find((entry) => entry.id === row.bot), evidence);
    return next === null || (next.state === row.state && next.detail === row.detail) ? row : next;
  });
  return rows.every((row, index) => row === status.rows[index]) ? status : { ...status, rows };
}

/** What the command's reply says each bot's request came to: started (`queued`) or not (`failed`). */
export function runAnswersOf(status: RunStatus): Readonly<Record<string, 'queued' | 'failed'>> {
  return Object.fromEntries(status.rows.map((row) => [row.bot, row.state === 'not-started' ? 'failed' : 'queued']));
}

/**
 * The comments with each `/geld run` command given what its status reply says (`BotComment.runAnswers`). Only a reply
 * an App posted counts, as only an App's reaction does (`geldRunAnswer`): the workflow writes as `github-actions[bot]`.
 */
export function withRunAnswers(comments: readonly BotComment[], replies: readonly { readonly author: string; readonly status: RunStatus | null }[]): readonly BotComment[] {
  const answers = new Map<string, Readonly<Record<string, 'queued' | 'failed'>>>();
  for (const reply of replies) {
    if (reply.status === null || !/\[bot\]$/i.test(reply.author)) continue;
    answers.set(`issuecomment-${reply.status.command}`, runAnswersOf(reply.status));
  }
  if (answers.size === 0) return comments;
  return comments.map((comment) => {
    const runAnswers = answers.get(comment.anchor);
    return runAnswers === undefined ? comment : { ...comment, runAnswers };
  });
}
