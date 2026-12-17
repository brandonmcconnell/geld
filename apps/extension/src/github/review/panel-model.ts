/**
 * Pure helpers behind the review panel: row order, verdict copy and tone.
 * Kept DOM-free so they can be unit tested.
 */

import type { BotVerdictRecord, GeldPrMeta, RawComment, ReviewItem, ReviewItemStatus, ReviewerRecord, ReviewerState } from '@geld/review';
import type { CustomBotSpec } from '@geld/core';
import { normalizeAvatarSrc } from './crawler';
import { allReviewBots, botAppAvatar, botByAppSlug, botByCheckName, botById, botByTrigger, botTitle, isOpenStatus, rerunTriggerFor, threadCounts } from '@geld/review';

/**
 * How Geld knows a bot is available on this pull request, best first:
 * `seen` on the page itself, `declared` by the repository's `.github/geld.yml`
 * (`reviewBots`, or `customBots` for a bot of its own), `configured` by one of the bot's own config files in the
 * repository, or `other`: in the registry, with no sign of it here.
 */
export type BotPresence = 'seen' | 'declared' | 'configured' | 'other';

export interface InstalledBot {
  readonly id: string;
  readonly label: string;
  readonly trigger: string;
  readonly iconSrc: string | null;
  readonly presence: BotPresence;
  /** For `configured`: the path that was found. */
  readonly configFile?: string;
}

/** What the repository says about its bots: the declared list (`null` while its config is still loading or not applied) and the config files found. */
export interface RepoBotsHint {
  readonly declared: readonly string[] | null;
  readonly configured: ReadonlyMap<string, string>;
  /**
   * Bot id → the comment that starts it through the Geld workflow instead
   * of its tag comment (`/geld run greptile`), for each bot the repository's
   * Geld workflow names a secret for.
   */
  readonly apiTriggers: ReadonlyMap<string, string>;
  /**
   * The repository's `review.resolveOnFix` (its word over its organisation's), `null` when it says nothing or its config
   * is not in use, `'loading'` while a config in use is still being read: Apply waits then, so it never resolves against it.
   */
  readonly resolveOnFix: boolean | null | 'loading';
  /** The review bots of its own the repository and its organisation declare (`customBots`), read whatever the reader decided. */
  readonly customBots: readonly CustomBotSpec[];
  /** Whether those bots' triggers may be offered: only once the reader allows the repository's config (`ReviewBot.offered`). */
  readonly customOffered: boolean;
}

export const NO_REPO_BOTS: RepoBotsHint = { declared: null, configured: new Map(), apiTriggers: new Map(), resolveOnFix: null, customBots: [], customOffered: false };

/** The comment that asks bot `id` to run here: the Geld workflow's command where it applies, else the bot's own trigger. */
export function triggerFor(id: string, hint: RepoBotsHint): string | null {
  return hint.apiTriggers.get(id) ?? rerunTriggerFor(id);
}

/**
 * The picture's URL when it is an App's mark. GitHub serves App avatars
 * from `/in/<id>` (OAuth Apps `/oa/<id>`) and people's from `/u/<id>`; the
 * image nearest an `/apps/<slug>` link is sometimes the person who posted
 * through the App ("via Cursor" beside their comment), and a face on the
 * bot's menu line is worse than no mark.
 */
function appAvatarSrc(img: HTMLImageElement | null | undefined): string | null {
  const src = img?.currentSrc || img?.getAttribute('src') || '';
  if (src === '') return null;
  try {
    const path = new URL(src, 'https://github.com').pathname;
    return /^\/(?:in|oa)\//.test(path) ? normalizeAvatarSrc(src) : null;
  } catch {
    return null;
  }
}

/**
 * Every registry bot a comment can ask for, with how it is known here.
 * `seen`: the page links to it as `/apps/<slug>` (comments, the checks
 * list, the reviewers box), the payload knows it from verdicts or item
 * sources, it has a check run in the merge box (a bot that found nothing
 * may post no comment at all and leave only its check), or a person asked
 * for it with a trigger comment. Then the repository's word (`hint`):
 * declared in its config, or one of the bot's config files is there. The
 * rest is the registry, offered behind a disclosure. Icons come from the
 * page's own `<img>` next to the link or the check row.
 */
export function requestableBots(meta: GeldPrMeta, doc: ParentNode, comments: readonly RawComment[] = [], hint: RepoBotsHint = NO_REPO_BOTS): readonly InstalledBot[] {
  const found = new Map<string, InstalledBot>();
  const add = (id: string, login: string, iconSrc: string | null): void => {
    const trigger = triggerFor(id, hint);
    if (trigger === null) return;
    const existing = found.get(id);
    if (existing !== undefined) {
      if (existing.iconSrc === null && iconSrc !== null) found.set(id, { ...existing, iconSrc });
      return;
    }
    found.set(id, { id, label: botTitle(id, login), trigger, iconSrc, presence: 'seen' });
  };
  for (const link of doc.querySelectorAll<HTMLAnchorElement>('a[href^="/apps/"], a[href*="github.com/apps/"]')) {
    const slug = /\/apps\/([\w.-]+)/.exec(link.getAttribute('href') ?? '')?.[1];
    if (slug === undefined) continue;
    const bot = botByAppSlug(slug);
    if (bot === null) continue;
    const img = link.querySelector('img') ?? link.parentElement?.querySelector('img') ?? link.closest('.TimelineItem, .js-timeline-item, li, tr')?.querySelector('img');
    // One URL per picture whatever size the link near the app happens to show (see `normalizeAvatarSrc`).
    add(bot.id, `${slug}[bot]`, appAvatarSrc(img));
  }
  for (const bot of meta.bots) add(bot.id, bot.login, null);
  for (const item of meta.items) {
    for (const source of item.sources) if (source.bot !== undefined) add(source.bot, source.author, null);
  }
  // Check runs: the row's name links to the run (classic) or to the checks tab (React); the row's image is the app's.
  for (const link of doc.querySelectorAll<HTMLAnchorElement>('a[href*="check_run_id="], a[href*="/runs/"], a[href*="/checks/"]')) {
    const bot = botByCheckName((link.textContent ?? '').trim());
    if (bot === null) continue;
    const row = link.closest('li, .merge-status-item, [class*="StatusCheckRow"], [class*="ListItem"]');
    add(bot.id, bot.logins[0] ?? `${bot.id}[bot]`, appAvatarSrc(row?.querySelector('img')));
  }
  for (const comment of comments) {
    const bot = botByTrigger(comment.body);
    if (bot !== null) add(bot.id, bot.logins[0] ?? `${bot.id}[bot]`, null);
  }
  for (const bot of allReviewBots()) {
    if (found.has(bot.id)) continue;
    const trigger = triggerFor(bot.id, hint);
    if (trigger === null) continue;
    const login = bot.logins[0] ?? `${bot.id}[bot]`;
    const configFile = hint.configured.get(bot.id);
    const iconSrc = botAppAvatar(bot);
    // A custom bot is only ever registered because the repository declares it.
    if (hint.declared?.includes(bot.id) === true || bot.id.startsWith('custom:')) found.set(bot.id, { id: bot.id, label: botTitle(bot.id, login), trigger, iconSrc, presence: 'declared' });
    else if (configFile !== undefined) found.set(bot.id, { id: bot.id, label: botTitle(bot.id, login), trigger, iconSrc, presence: 'configured', configFile });
    else found.set(bot.id, { id: bot.id, label: botTitle(bot.id, login), trigger, iconSrc, presence: 'other' });
  }
  // A bot seen on the page but without a picture there (a check row, a trigger comment): GitHub's mark for the App.
  for (const [id, bot] of found) {
    if (bot.iconSrc !== null) continue;
    const known = botById(id);
    const fallback = known === null ? null : botAppAvatar(known);
    if (fallback !== null) found.set(id, { ...bot, iconSrc: fallback });
  }
  // Alphabetical: the page's link order changes as nodes move into the panel, and buttons must not shuffle.
  return [...found.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/** The bots with a sign of being here (seen, declared or configured): what the menu lists before "Other bots". */
export function presentBots(bots: readonly InstalledBot[]): readonly InstalledBot[] {
  return bots.filter((bot) => bot.presence !== 'other');
}

const ORDER: Readonly<Record<ReviewItemStatus, number>> = {
  'needs-reply': 0,
  open: 1,
  addressed: 2,
  outdated: 3,
  'done-manual': 4,
  resolved: 5,
};

/** Waiting-on-you first, then open, then addressed; done items keep their relative order. */
export function sortItems(items: readonly ReviewItem[]): readonly ReviewItem[] {
  return [...items].sort((a, b) => ORDER[a.status] - ORDER[b.status]);
}

export function splitItems(items: readonly ReviewItem[]): { readonly open: readonly ReviewItem[]; readonly done: readonly ReviewItem[] } {
  const sorted = sortItems(items);
  return { open: sorted.filter((item) => isOpenStatus(item.status)), done: sorted.filter((item) => !isOpenStatus(item.status)) };
}

export type VerdictTone = 'success' | 'attention' | 'danger' | 'neutral';

export function verdictTone(bot: BotVerdictRecord): VerdictTone {
  if (bot.verdict === 'clean' || allResolved(bot)) return 'success';
  if (bot.verdict === 'failed') return bot.reason === undefined ? 'danger' : 'attention';
  if (bot.verdict === 'running' || bot.verdict === 'loading' || bot.verdict === 'unknown') return 'neutral';
  return 'attention';
}

export function isCurrent(bot: BotVerdictRecord, headSha: string): boolean {
  const reviewed = bot.reviewedSha.toLowerCase();
  const head = headSha.toLowerCase();
  return reviewed === head || head.startsWith(reviewed) || reviewed.startsWith(head);
}

/** Findings whose every thread has been resolved: nothing outstanding, though the bot never said "clean". */
export function allResolved(bot: BotVerdictRecord): boolean {
  return bot.verdict === 'findings' && bot.count === 0;
}

/** "Greptile 4/5", "Bugbot clean", "Devin 1 issue", "Copilot running", "Greptile resolved". */
export function verdictLabel(bot: BotVerdictRecord): string {
  const title = botTitle(bot.id, bot.login);
  if (bot.verdict === 'running') return `${title} running`;
  if (bot.verdict === 'loading') return `${title}: still reading the timeline`;
  if (bot.verdict === 'unknown') return `${title}: no word on this pull request`;
  if (bot.verdict === 'failed') return bot.reason === undefined ? `${title} failed` : `${title} skipped: ${bot.reason}`;
  return `${title} ${botDetail(bot)}${isSevere(bot) && bot.severity === 'high' ? ', high severity' : ''}`;
}

/** What the staleness check needs to know of a top-level comment: whether it is a bot's report, and when it was posted. */
export interface SummaryFacts {
  readonly summary: boolean;
  readonly createdAt: string;
}

/**
 * The bot's current summary when the comment at `anchor` is an older one of
 * its: a bot that posts a new comment per run (a review body each time)
 * leaves the earlier ones standing, and Rerun on those would read as a
 * control on a stale word — "See latest" leads to the current one instead.
 * `current` is the anchor the bot's verdict hangs on. Only a later *summary*
 * counts: a status line or a thread is not a word to lead to, and a bot
 * that rewrites one comment in place (Greptile) has the same anchor
 * throughout, so its older readings are a matter of edit history, not of
 * this check.
 */
export function newerSummaryAnchor(current: string | undefined, anchor: string, facts: ReadonlyMap<string, SummaryFacts>): string | null {
  if (current === undefined || current === anchor) return null;
  const latest = facts.get(current);
  const own = facts.get(anchor);
  if (latest === undefined || !latest.summary || own === undefined) return null;
  const latestAt = Date.parse(latest.createdAt);
  const ownAt = Date.parse(own.createdAt);
  return !Number.isNaN(latestAt) && !Number.isNaN(ownAt) && latestAt > ownAt ? current : null;
}

export function statusBadge(status: ReviewItemStatus): string | null {
  if (status === 'needs-reply') return 'needs reply';
  if (status === 'addressed') return 'addressed';
  if (status === 'outdated') return 'outdated';
  return null;
}

export interface MarkdownSubject {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly origin: string;
}

function locationOf(item: ReviewItem): string {
  if (item.path === undefined) return '';
  return item.line === undefined ? ` \`${item.path}\`` : ` \`${item.path}:${item.line}\``;
}

/** One item as Markdown a person can hand to an agent: title, location, context, fix, links back to every source. */
export function itemMarkdown(item: ReviewItem, subject: MarkdownSubject | null, showFix: boolean): string {
  const link = (anchor: string): string => (subject === null ? `#${anchor}` : `${subject.origin}/${subject.owner}/${subject.repo}/pull/${subject.number}#${anchor}`);
  const lines = [`- [${isOpenStatus(item.status) ? ' ' : 'x'}] **${item.title}**${locationOf(item)} — ${authorLabels(item).join(', ')}`];
  if (item.context !== undefined) lines.push(`  ${item.context}`);
  if (showFix && item.fix !== undefined) {
    lines.push(`  Suggested fix (${item.fix.source}):`, '  ```suggestion', ...item.fix.text.split('\n').map((row) => `  ${row}`), '  ```');
  }
  lines.push(`  Sources: ${item.sources.map((source) => `[${source.bot ?? source.author}](${link(source.anchor)})`).join(' · ')}`);
  return lines.join('\n');
}

export interface DigestExtras {
  /** Status lines for the top: CI checks, required reviews. */
  readonly status: readonly string[];
  /** Short text of a bot's run summary, by its comment anchor. */
  readonly excerptFor: (anchor: string) => string | null;
}

const HEALTH_MARK: Readonly<Record<Health, string>> = { good: '✅', warn: '🟡', severe: '❗', bad: '❌', pending: '⏳' };

/**
 * The whole digest as Markdown for an agent or a teammate: TL;DR, status,
 * one line per bot with a link to its run summary and what it said, then
 * every item with its sources. Without review threads this is still the
 * bots' verdicts and summaries, not just a count.
 */
export function digestMarkdown(meta: GeldPrMeta, subject: MarkdownSubject | null, showFix: (item: ReviewItem) => boolean, extras?: DigestExtras): string {
  const link = (anchor: string): string => (subject === null ? `#${anchor}` : `${subject.origin}/${subject.owner}/${subject.repo}/pull/${subject.number}#${anchor}`);
  const { open, done } = splitItems(meta.items);
  const title = subject === null ? 'Review digest' : `Review digest — ${subject.owner}/${subject.repo}#${subject.number}`;
  const lines = [`## ${title}`];
  if (meta.summary !== undefined) lines.push('', meta.summary.tldr);
  const status = [...(extras?.status ?? [])];
  const threads = threadCounts(meta.items);
  if (threads.total > 0) status.unshift(`${threads.total - threads.open} of ${threads.total} review threads resolved`);
  if (status.length > 0) lines.push('', ...status.map((line) => `- ${line}`));
  if (meta.bots.length > 0) {
    lines.push('', '### Review bots', '');
    for (const bot of meta.bots) {
      const head = `- ${HEALTH_MARK[botHealth(bot)]} **${verdictLabel(bot)}**${isCurrent(bot, meta.headSha) ? '' : ' (earlier commit)'}`;
      const source = bot.sourceId === undefined ? '' : ` — [run summary](${link(bot.sourceId)})`;
      const excerpt = bot.sourceId === undefined ? null : extras?.excerptFor(bot.sourceId) ?? null;
      lines.push(head + source);
      if (excerpt !== null && excerpt !== '') lines.push(`  ${excerpt}`);
    }
  }
  if (open.length > 0) lines.push('', '### Open', '', ...open.map((item) => itemMarkdown(item, subject, showFix(item))));
  if (done.length > 0) lines.push('', '### Done', '', ...done.map((item) => itemMarkdown(item, subject, showFix(item))));
  return lines.join('\n');
}

/** Distinct human-readable author labels for a row, bots by their product name. */
export function authorLabels(item: ReviewItem): readonly string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const source of item.sources) {
    const label = source.bot !== undefined ? botTitle(source.bot, source.author) : source.author;
    if (seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
  }
  return labels;
}

/* ---- status rows: bots, CI checks, required reviews ---------------------- */

/** Traffic light for a bot's verdict: green check, yellow dot, red X, or gray while running. */
/** `severe`: findings still open that the bot marks severe (a high grade, a score under 3/5), the exclamation; `bad` is a run that broke. */
export type Health = 'good' | 'warn' | 'severe' | 'bad' | 'pending';

export function botHealth(bot: BotVerdictRecord): Health {
  // No word either way (asked on a pull request since merged or closed, no comment, the checks gone): grey, like a run
  // not yet settled — not red, nothing says it failed.
  if (bot.verdict === 'running' || bot.verdict === 'loading' || bot.verdict === 'unknown') return 'pending';
  // A run the bot refused ("disabled for this repository") is a warning, not a failure: nothing is wrong with the
  // pull request, the bot's setup is. A run that broke with no word is a failure.
  if (bot.verdict === 'failed') return bot.reason === undefined ? 'bad' : 'warn';
  if (bot.verdict === 'clean' || allResolved(bot)) return 'good';
  // Findings are amber until they are resolved, and the exclamation while one the bot marks severe (a high grade, or a
  // score under 3/5) is still open: the red cross is only for a run that broke. The request menu still ticks a bot
  // whose findings came before the latest push, so a rerun is a click away.
  if (isSevere(bot)) return 'severe';
  // A 5/5 with a finding still open is amber too, as `botDetail`'s "5/5 · 1 issue" says.
  const open = bot.verdict === 'findings' && bot.count !== undefined && bot.count > 0;
  if (bot.score !== undefined && bot.score >= 5 && !open) return 'good';
  return 'warn';
}

/** Findings still open that the bot marks severe: a high grade on one of them, or a score under 3/5. */
export function isSevere(bot: BotVerdictRecord): boolean {
  if (bot.verdict !== 'findings' || allResolved(bot)) return false;
  return bot.severity === 'high' || (bot.score !== undefined && bot.score < 3);
}

/** Short text beside the glyph: "4/5", "2 issues", "clean", "resolved", "running", "loading". */
export function botDetail(bot: BotVerdictRecord): string {
  if (bot.verdict === 'running') return 'running';
  if (bot.verdict === 'loading') return 'loading';
  if (bot.verdict === 'unknown') return 'no word';
  // A run the bot refused ("disabled for this repository") is skipped, in its word; a run that broke is failed.
  if (bot.verdict === 'failed') return bot.reason === undefined ? 'failed' : 'skipped';
  // A scored run shows its score whatever became of its findings, and the open count beside it while threads are
  // open: "4/5 · 1 issue" amber, then "4/5" with the green check once all are resolved. Without a score the count
  // alone says it: "1 issue", then "resolved".
  const issues = bot.verdict === 'findings' && bot.count !== undefined && bot.count > 0 ? `${bot.count} issue${bot.count === 1 ? '' : 's'}` : null;
  if (bot.score !== undefined) return issues === null ? `${bot.score}/5` : `${bot.score}/5 · ${issues}`;
  if (bot.verdict === 'clean') return 'clean';
  if (allResolved(bot)) return 'resolved';
  return issues ?? (bot.needsHuman === true ? 'needs human' : 'findings');
}

export type CheckState = 'success' | 'failure' | 'queued' | 'pending' | 'skipped' | 'neutral';

export interface CheckCounts {
  readonly success: number;
  readonly failure: number;
  /** Not started: GitHub's "pending" (waiting for a status to be reported, queued, expected). */
  readonly queued: number;
  /** Started and running: GitHub's "in progress". */
  readonly pending: number;
  readonly skipped: number;
  readonly neutral: number;
}

export const EMPTY_CHECKS: CheckCounts = { success: 0, failure: 0, queued: 0, pending: 0, skipped: 0, neutral: 0 };

export function checksTotal(counts: CheckCounts): number {
  return counts.success + counts.failure + counts.queued + counts.pending + counts.skipped + counts.neutral;
}

/** The whole word between the number and "checks", so "1 pending review" on the same line never counts as a check. */
const CHECK_WORDS: ReadonlyArray<readonly [RegExp, CheckState]> = [
  [/^(?:successful|passed|passing)$/i, 'success'],
  [/^(?:failing|failed|failure|error(?:ed)?|cancell?ed|timed out|action required)$/i, 'failure'],
  // GitHub counts the two apart ("4 pending, 8 in progress checks"): a check that has not started is not a running one,
  // and one bucket taking the larger of the two numbers lost the smaller group.
  [/^(?:in progress|running)$/i, 'pending'],
  [/^(?:pending|queued|waiting|expected)$/i, 'queued'],
  [/^skipped$/i, 'skipped'],
  [/^(?:neutral|stale)$/i, 'neutral'],
];

function stateOfWord(word: string): CheckState | null {
  const trimmed = word.trim();
  return CHECK_WORDS.find(([pattern]) => pattern.test(trimmed))?.[1] ?? null;
}

/**
 * Check counts from check runs read elsewhere than the merge box (the head commit's status partial): the Overview
 * tab shows no checks section, only a "Checks" card that opens a panel of its own.
 */
export function checkCountsOfRuns(runs: readonly { readonly status: string; readonly conclusion: string | null }[]): CheckCounts | null {
  if (runs.length === 0) return null;
  const counts = { ...EMPTY_CHECKS };
  for (const run of runs) counts[checkStateOfRun(run)] += 1;
  return counts;
}

export function checkStateOfRun(run: { readonly status: string; readonly conclusion: string | null }): CheckState {
  if (run.status === 'queued' || run.status === 'pending' || run.status === 'waiting' || run.status === 'requested') return 'queued';
  if (run.status !== 'completed') return 'pending';
  if (run.conclusion === 'success') return 'success';
  if (run.conclusion === 'skipped') return 'skipped';
  if (run.conclusion === 'neutral' || run.conclusion === 'stale') return 'neutral';
  return 'failure';
}

/**
 * Check counts from the merge box's own headings: the new merge box writes
 * "1 in progress check", "3 skipped checks", "8 successful checks"; the
 * legacy one "All checks have passed" plus one row per check. Returns null
 * when no checks section is on the page.
 */
export function checkCountsFrom(text: string): CheckCounts | null {
  // "8 successful checks" (one heading per state) or "1 failing, 7 skipped, 59 successful checks" (one
  // sentence). The React merge box shows both once expanded; the sentence alone is the whole picture.
  const sentences = [...text.matchAll(/((?:\d+\s+[a-z][a-z ]*?,\s*)*\d+\s+[a-z][a-z ]*?)\s+checks?\b/gi)].map((match) => match[1] ?? '');
  const summary = sentences.find((sentence) => sentence.includes(','));
  const counts = { ...EMPTY_CHECKS };
  let found = false;
  for (const sentence of summary === undefined ? sentences : [summary]) {
    for (const part of sentence.split(',')) {
      const match = /(\d+)\s+([a-z][a-z ]*)/i.exec(part.trim());
      const state = stateOfWord(match?.[2] ?? '');
      const count = Number.parseInt(match?.[1] ?? '0', 10);
      if (state === null || !Number.isFinite(count)) continue;
      found = true;
      // The section heading and the expanded group heading state the same number; never add them up.
      counts[state] = Math.max(counts[state], count);
    }
  }
  return found ? counts : null;
}

export function checksHealth(counts: CheckCounts): Health {
  if (counts.failure > 0) return 'bad';
  if (counts.pending > 0 || counts.queued > 0) return 'pending';
  if (counts.success > 0) return 'good';
  return 'warn';
}

/** The colour a row wears: none while the page is still deciding. */
export type Tone = 'good' | 'warn' | 'bad';

export function toneOf(health: Health): Tone | null {
  if (health === 'pending') return null;
  return health === 'severe' ? 'warn' : health;
}

/**
 * The CI row's tint: red only when a check GitHub marks required failed, amber
 * for any other failure (`requiredFailing` is null when the list does not say
 * which are required, and an unknown failure is not counted as required), none
 * while anything is still running, green once everything passed.
 */
export function checksTone(counts: CheckCounts, requiredFailing: boolean | null): Tone | null {
  if (counts.failure > 0) return requiredFailing === true ? 'bad' : 'warn';
  if (counts.pending > 0 || counts.queued > 0) return null;
  if (counts.success > 0) return 'good';
  return null;
}

/** The CI status row's tint: only the red of a failing required check, since the glyph already says the rest. */
export function checksRowTone(counts: CheckCounts, requiredFailing: boolean | null): Tone | null {
  return checksTone(counts, requiredFailing) === 'bad' ? 'bad' : null;
}

/**
 * A push's row by push: amber while a thread is unresolved (red is kept for a
 * failing required check), green once its threads are settled or its CI
 * passed. A failing CI is the push's glyph alone, since the last commit's
 * summary does not say whether the failing check is required.
 */
export function pushRowTone(openThreads: boolean, ci: 'success' | 'failure' | 'pending' | null, allDone: boolean): Tone | null {
  if (openThreads) return 'warn';
  return allDone || ci === 'success' ? 'good' : null;
}

export function checksSummary(counts: CheckCounts): string {
  const parts: string[] = [];
  if (counts.failure > 0) parts.push(`${counts.failure} failing`);
  if (counts.queued > 0) parts.push(`${counts.queued} pending`);
  if (counts.pending > 0) parts.push(`${counts.pending} in progress`);
  if (counts.success > 0) parts.push(`${counts.success} successful`);
  if (counts.skipped > 0) parts.push(`${counts.skipped} skipped`);
  if (counts.neutral > 0) parts.push(`${counts.neutral} neutral`);
  return parts.join(' · ');
}

export interface RequiredReviews {
  /** Null when the page no longer states the requirement (it was met before we saw it). */
  readonly required: number | null;
  readonly approvals: number;
  readonly changesRequested: boolean;
}

/**
 * "2 approving reviews are required" / "At least 1 approving review is
 * required" plus the approvals the payload knows (or "N approvals" on the
 * page). Null when the merge box does not require reviews.
 */
export interface RequiredReviewsOptions {
  /** The requirement seen earlier on this visit: once satisfied, GitHub's merge box stops stating it. */
  readonly knownRequired?: number | null;
}

/**
 * The merge box says "At least N approving reviews are required" while
 * unsatisfied and "N approving reviews by reviewers with write access" once
 * met — the second N counts approvals, not the requirement. Approvals are the
 * larger of that sentence and the reviewers whose latest review approved.
 * `required` is null when the page no longer states it and nothing was
 * remembered; the row then shows "N approved".
 */
/** A reviewer as the sidebar lists them: the verdict it states, if any, and whether GitHub is waiting on them. */
export interface SidebarStanding {
  readonly login: string;
  readonly verdict: ReviewerState | null;
  readonly awaiting: boolean;
}

/** Someone the loaded timeline has a review from, and when the latest review loaded from them was submitted (ISO). */
export interface TimelinePresence {
  readonly login: string;
  readonly latestAt: string;
}

export interface StandingSources {
  readonly sidebar: readonly SidebarStanding[];
  /** The timeline's latest verdict per reviewer (`latestReviewers`: a dismissal leaves none). */
  readonly timeline: readonly ReviewerRecord[];
  /** Everyone the loaded timeline has a review from, verdict or not. */
  readonly onTimeline: readonly TimelinePresence[];
  /** Whether the loaded timeline is all of it: no "Load more" left to press, nothing still being fetched. */
  readonly timelineComplete: boolean;
  /** The Action's verdicts, written at one moment. */
  readonly payload: readonly ReviewerRecord[];
  /** When the payload was written (ISO); null when there is none. */
  readonly payloadAt: string | null;
  /** Whether the payload was written for the page's head: a push is when GitHub dismisses stale approvals, so an older payload may be from before one. */
  readonly payloadCurrent: boolean;
}

/**
 * Whose verdicts count toward the approvals and the warning: the sidebar's
 * first (GitHub's own latest-per-reviewer, complete from the start), the
 * timeline's for anyone whose verdict the sidebar does not state, the
 * payload's for anyone the page has not read at all. A reviewer the sidebar
 * only awaits (asked again) keeps the verdict they gave — GitHub still counts
 * it ("Changes approved · 1 approval, 1 pending review") — so the timeline
 * supplies it.
 *
 * For someone the timeline has reviews from, the payload speaks only when
 * it knows more than the page has loaded: the timeline is incomplete (a
 * long conversation's middle behind "Load more" can hold their later
 * approval while an older, dismissed review of theirs is on the page), the
 * payload was written for this head (a push is when GitHub dismisses stale
 * approvals, and a payload from before one still holds the approval it
 * took), and it was written after every review loaded from them. A
 * complete timeline with reviews from them and no verdict is a confirmed
 * dismissal, and no payload brings the approval back. And only a verdict
 * speaks: the Action records a person's *last* review, comment-only or not
 * (a dismissed one reads as `commented` too), so a payload `commented`
 * says nothing about the verdict they gave before it and leaves a loaded
 * one standing — as a plain comment on the timeline does not withdraw one.
 */
export function standingReviewers(sources: StandingSources): readonly ReviewerRecord[] {
  const reviewers: ReviewerRecord[] = sources.sidebar.flatMap((reviewer) => (reviewer.verdict === null ? [] : [{ login: reviewer.login, state: reviewer.verdict }]));
  const settled = new Set(sources.sidebar.filter((reviewer) => !reviewer.awaiting).map((reviewer) => reviewer.login.toLowerCase()));
  for (const record of sources.timeline) if (!settled.has(record.login.toLowerCase())) reviewers.push(record);
  const latestLoaded = new Map<string, number>();
  for (const presence of sources.onTimeline) {
    const key = presence.login.toLowerCase();
    const at = Date.parse(presence.latestAt);
    latestLoaded.set(key, Math.max(latestLoaded.get(key) ?? Number.NEGATIVE_INFINITY, Number.isNaN(at) ? Number.POSITIVE_INFINITY : at));
  }
  const written = sources.payloadAt === null ? Number.NaN : Date.parse(sources.payloadAt);
  for (const record of sources.payload) {
    const key = record.login.toLowerCase();
    if (settled.has(key)) continue;
    const index = reviewers.findIndex((entry) => entry.login.toLowerCase() === key);
    const loadedAt = latestLoaded.get(key);
    if (loadedAt === undefined) {
      if (index === -1) reviewers.push(record);
      continue;
    }
    // Reviews from them are on the page. An unreadable time on either side reads as "not newer".
    if (sources.timelineComplete || !sources.payloadCurrent || !(written > loadedAt)) continue;
    if (index === -1) reviewers.push(record);
    else if (record.state === 'approved' || record.state === 'changes_requested') reviewers[index] = record;
  }
  return reviewers;
}

export function requiredReviewsFrom(text: string, reviewers: readonly ReviewerRecord[], options: RequiredReviewsOptions = {}): RequiredReviews | null {
  const stated = /at least\s+(\d+)\s+approving review/i.exec(text)?.[1];
  const satisfied = /(\d+)\s+approving reviews?\s+by\b/i.exec(text)?.[1];
  const approvedByPage = /(\d+)\s+approvals?\b/i.exec(text)?.[1];
  const mentionsReviews = stated !== undefined || satisfied !== undefined || /\breview required\b/i.test(text) || /\bchanges approved\b/i.test(text);
  if (!mentionsReviews && reviewers.length === 0) return null;
  const known = options.knownRequired ?? null;
  const required = stated !== undefined ? Number.parseInt(stated, 10) : known !== null ? known : /\breview required\b/i.test(text) ? 1 : null;
  const approvals = Math.max(
    reviewers.filter((reviewer) => reviewer.state === 'approved').length,
    satisfied === undefined ? 0 : Number.parseInt(satisfied, 10),
    approvedByPage === undefined ? 0 : Number.parseInt(approvedByPage, 10),
  );
  return {
    required,
    approvals,
    // The box's own "changes requested" sentence is the merge blocker's wording and is read as it is; a reviewer's
    // standing verdict counts beside it, asked again or not (the callers keep such verdicts in `reviewers`).
    changesRequested: reviewers.some((reviewer) => reviewer.state === 'changes_requested') || /\bchanges requested\b/i.test(text),
  };
}

export function reviewsHealth(reviews: RequiredReviews): Health {
  if (reviews.changesRequested) return 'bad';
  if (reviews.required === null) return reviews.approvals > 0 ? 'good' : 'pending';
  return reviews.approvals >= reviews.required ? 'good' : 'pending';
}

/** "2/1 approvals", "2 approved" (requirement unknown) or "changes requested". */
export function reviewsLabel(reviews: RequiredReviews): string {
  if (reviews.changesRequested) return 'changes requested';
  if (reviews.required === null) return `${reviews.approvals} approved`;
  return `${reviews.approvals}/${reviews.required} approvals`;
}
