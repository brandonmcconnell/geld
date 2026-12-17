/**
 * Find the Geld summary comment on a PR conversation page, parse and
 * validate it, and decide freshness against the page's head SHA.
 */

import type { GeldPrMeta, ParseResult } from '@geld/review';
import { isAllowedSummaryAuthor, parseSummaryElement, PAYLOAD_CARRIER_SELECTOR, SUMMARY_HEADING } from '@geld/review';
import { markOnce, count as perfCount } from '../../lib/perf';
import { detectHeadSha } from '../head-sha';
import { authorOf as crawlAuthor } from './crawler';

export const ATTR_SUMMARY = 'data-geld-summary';

export type MetaFreshness = 'fresh' | 'stale' | 'partial';

export interface FoundSummary {
  readonly root: HTMLElement;
  readonly author: string;
  readonly meta: GeldPrMeta;
  readonly freshness: MetaFreshness;
  readonly missingAnchors: readonly string[];
}

function authorOf(root: Element): string {
  const author = crawlAuthor(root);
  if (author !== null) return author.login;
  const href = root.querySelector('a[href*="/apps/"]')?.getAttribute('href') ?? '';
  if (href.includes('github-actions')) return 'github-actions[bot]';
  return '';
}

function commentRootFrom(carrier: Element): HTMLElement | null {
  const root = carrier.closest('.js-comment-container, .js-timeline-item, .TimelineItem, [id^="issuecomment-"]');
  return root instanceof HTMLElement ? root : carrier.parentElement;
}

function collectAnchors(meta: GeldPrMeta): readonly string[] {
  const anchors: string[] = [];
  for (const item of meta.items) {
    for (const source of item.sources) anchors.push(source.anchor);
  }
  return [...anchors, ...meta.fold.comments, ...meta.fold.events];
}

function missingAnchorsOf(meta: GeldPrMeta, doc: Document): readonly string[] {
  return collectAnchors(meta).filter((anchor) => doc.getElementById(anchor) === null);
}

export function findSummaryComment(doc: Document = document): FoundSummary | null {
  // The payload's carrier (an empty span's title), else the fence older summaries carried it in.
  const carriers = [...doc.querySelectorAll(`${PAYLOAD_CARRIER_SELECTOR}, pre[lang="geld"], [class*="highlight-source-geld"] pre`)];
  for (const carrier of carriers) {
    const root = commentRootFrom(carrier);
    if (root === null) continue;
    const author = authorOf(root);
    if (!isAllowedSummaryAuthor(author)) {
      if (author !== '' && headingLooksLikeSummary(root)) {
        perfCount('summary:foreign-author');
        markOnce(`summary:foreign-author:${author}`);
      }
      continue;
    }
    const parsed = parseSummaryElement(root);
    if (!parsed.ok) continue;
    return present(root, author, parsed, doc);
  }
  return null;
}

function headingLooksLikeSummary(root: Element): boolean {
  return (root.textContent ?? '').includes(SUMMARY_HEADING);
}

function present(root: HTMLElement, author: string, parsed: Extract<ParseResult<GeldPrMeta>, { ok: true }>, doc: Document): FoundSummary {
  const missing = missingAnchorsOf(parsed.value, doc);
  const head = detectHeadSha();
  const shaMatch = head === null || parsed.value.headSha.toLowerCase() === head.toLowerCase() || head.toLowerCase().startsWith(parsed.value.headSha.toLowerCase());
  const freshness: MetaFreshness = !shaMatch ? 'stale' : missing.length > 0 ? 'partial' : 'fresh';
  return { root, author, meta: parsed.value, freshness, missingAnchors: missing };
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/**
 * The payload's bots with the page's word on what is running now. The Action
 * wrote its verdicts at one moment; a check that started since (CI, the
 * bot's own site), or a request posted since, is on the page and not in the
 * payload. A run is taken from the page as soon as it sees one. The end of a
 * run is taken from the page only when the page judged it (`runJudged`): it
 * knew the check's start and found a report newer than it, or waited out the
 * report's grace and took the check's conclusion. The Action does not run on
 * every check event (the example workflow skips completions with no pull
 * request), so a finished check could otherwise spin until the Action's next
 * run; but a page that opened after the finish, with no start to judge by,
 * may be reading the summary of the run before, and leaves the Action's word.
 * What became of a run's findings is the page's too, once the whole timeline
 * is read (`complete`): threads are resolved on the page after the Action
 * wrote, so a payload `findings` whose threads the page counts fewer of —
 * or none open — takes the page's count ("resolved", the green check), the
 * payload's score and severity staying with the run. That is a count of the
 * same run's threads (the page's verdict then hangs on a thread, or on the
 * same summary the Action read); a page verdict hanging on a *different*
 * summary is a newer report of the bot's on the same head, which the Action
 * has not written yet, and is taken whole — its own score and severity, not
 * the earlier run's under a new count. Not on a partly read timeline, where
 * a thread not yet loaded would read as resolved.
 * Every other verdict stands as the Action wrote it. A bot the payload does
 * not list joins from the page when the page sees it running — or with no
 * word (`unknown`: asked after the Action wrote, never answered, the pull
 * request since closed), which contradicts nothing the Action knew.
 */
export function withLiveRuns(payload: readonly GeldPrMeta['bots'][number][], crawled: readonly GeldPrMeta['bots'][number][], complete = false): GeldPrMeta['bots'] {
  const live = new Map(crawled.map((bot) => [bot.id, bot]));
  const out = payload.map((bot) => {
    const now = live.get(bot.id);
    if (now === undefined) return bot;
    if (now.verdict === 'running' && bot.verdict !== 'running') return now;
    if (bot.verdict === 'running' && now.runJudged === true && now.verdict !== 'running' && now.verdict !== 'loading') return now;
    if (complete && bot.verdict === 'findings' && now.verdict === 'findings' && now.count !== undefined) {
      const onThread = now.sourceId?.startsWith('discussion_r') === true;
      const sameRun = onThread || now.sourceId === bot.sourceId;
      // The same run with fewer open, or as many open graded otherwise (the high one resolved, a medium one since): its
      // threads' grade is the page's too. A count the page has more of is a run the Action has not written yet.
      const fewer = bot.count === undefined || now.count < bot.count;
      const regraded = now.count === bot.count && now.severity !== bot.severity && sameRun;
      if (fewer || regraded) {
        const { severity: _saved, ...rest } = bot;
        // The page's thread anchor is the finding still open (the saved one may be the thread just resolved).
        const anchored = onThread && now.sourceId !== undefined ? { sourceId: now.sourceId } : {};
        return sameRun ? { ...rest, count: now.count, ...(now.severity === undefined ? {} : { severity: now.severity }), ...anchored } : now;
      }
    }
    return bot;
  });
  const known = new Set(payload.map((bot) => bot.id));
  // A reader's own bot (`custom:`, from Extra review bots or Review bot checks) is one the Action may not be told of: its every verdict is the page's.
  const joins = (bot: GeldPrMeta['bots'][number]): boolean => bot.verdict === 'running' || bot.verdict === 'unknown' || bot.id.startsWith('custom:');
  return [...out, ...crawled.filter((bot) => joins(bot) && !known.has(bot.id))];
}

/** Combine a (possibly stale or truncated) payload with what the timeline currently shows. */
export function mergeWithCrawler(payload: GeldPrMeta, crawled: GeldPrMeta, complete = false): GeldPrMeta {
  const seen = new Set(payload.items.flatMap((item) => item.sources.map((source) => source.anchor)));
  const extra = crawled.items.filter((item) => item.sources.some((source) => !seen.has(source.anchor)));
  const stillTruncated = payload.truncated === true && extra.length === 0;
  const merged: GeldPrMeta = {
    v: 1,
    generatedAt: payload.generatedAt,
    headSha:
      crawled.headSha !== '' && crawled.headSha !== '0000000000000000000000000000000000000000' ? crawled.headSha : payload.headSha,
    producer: payload.producer,
    items: extra.length === 0 ? payload.items : [...payload.items, ...extra],
    bots: payload.bots.length > 0 ? withLiveRuns(payload.bots, crawled.bots, complete) : crawled.bots,
    reviewers: payload.reviewers.length > 0 ? payload.reviewers : crawled.reviewers,
    fold: {
      comments: unique([...payload.fold.comments, ...crawled.fold.comments]),
      events: unique([...payload.fold.events, ...crawled.fold.events]),
    },
  };
  return stillTruncated ? { ...merged, truncated: true } : merged;
}

/** Drop items (and fold ids) whose anchors are not on the page. */
export function usableMeta(found: Pick<FoundSummary, 'meta' | 'missingAnchors'>): GeldPrMeta {
  if (found.missingAnchors.length === 0) return found.meta;
  const missing = new Set(found.missingAnchors);
  perfCount('summary:missing-anchors', missing.size);
  markOnce(`summary:missing-anchor:${found.missingAnchors[0]}`);
  return {
    ...found.meta,
    items: found.meta.items.filter((item) => item.sources.every((source) => !missing.has(source.anchor))),
    fold: {
      comments: found.meta.fold.comments.filter((anchor) => !missing.has(anchor)),
      events: found.meta.fold.events.filter((anchor) => !missing.has(anchor)),
    },
  };
}
