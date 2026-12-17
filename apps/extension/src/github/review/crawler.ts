/**
 * Deterministic PR conversation model from the timeline DOM. Same item
 * shape as the Action, so the panel layout does not change when a summary
 * comment is missing or stale. Review threads are read as threads (one
 * item, all replies as sources, GitHub's resolved/outdated state), issue
 * comments and review bodies as single comments.
 */

import type { CommentReaction, PreviewDoc, RawCheckRun, RawComment, ReviewerRecord, ReviewerState, ThreadPeer } from '@geld/review';
import { appAvatarForLogin, findingSeverity, looksLikeSummaryBody } from '@geld/review';
import { OWN_UI_ATTRIBUTE } from '../dom';
import { loginOfLink } from './login';
import { OVERVIEW_ITEM, OVERVIEW_THREAD_FRAME, overviewCommentsSection } from './overview-page';
import type { ReferenceLink } from './references';
import { referenceLinksIn } from './references';
import { closestAtHome, compareHome, homeOf, wornPiecesOf } from './teleport';
import { count as perfCount } from '../../lib/perf';

const ANCHOR = /^(discussion_r\d+|issuecomment-\d+|pullrequestreview-\d+)$/;
const COMMENT_SELECTOR = '[id^="issuecomment-"], [id^="discussion_r"], [id^="pullrequestreview-"]';
const EVENT_SELECTOR = '[id^="event-"]';
export const THREAD_SELECTOR = '.js-resolvable-timeline-thread-container, [data-testid="review-thread"], .review-thread-component';
const BODY_SELECTOR = '.js-comment-body, .comment-body:not(.js-preview-body), [data-testid="markdown-body"], [data-testid="comment-body"], .markdown-body:not(.js-preview-body)';
/** A timeline row: the classic `.TimelineItem`, the React conversation's row, an Overview Comments entry. */
export const TIMELINE_ROW = `.js-timeline-item, .TimelineItem, [data-testid="timeline-row"], ${OVERVIEW_ITEM}`;
const AVATAR_SELECTOR = 'img.avatar, img[data-testid="github-avatar"], img[class*="avatar" i], a[data-hovercard-type] img';

export interface Author {
  readonly login: string;
  readonly bot: boolean;
}

/**
 * GitHub shows an App as "cursor" plus a "bot" label, linked to `/apps/cursor`;
 * the API (and the Action) know the same account as `cursor[bot]`.
 */
/**
 * `root.querySelector`, also looking through header pieces a panel row is
 * wearing on the comment's behalf (teleport.ts), so a worn comment still
 * has an author, a time and an avatar for the crawler.
 */
export function findIn(root: Element, selector: string): Element | null {
  return find(root, selector);
}

function find(root: Element, selector: string): Element | null {
  const own = root.querySelector(selector);
  if (own !== null) return own;
  for (const piece of wornPiecesOf(root)) {
    if (piece.matches(selector)) return piece;
    const inside = piece.querySelector(selector);
    if (inside !== null) return inside;
  }
  return null;
}

export function authorOf(root: Element): Author | null {
  const link =
    find(root, 'a.author') ??
    find(root, 'a[data-testid="author-link"]') ??
    find(root, 'a[data-testid="avatar-link"]') ??
    find(root, 'a[data-hovercard-type="user"]') ??
    find(root, 'a[data-hovercard-type="organization"]') ??
    find(root, 'a[href^="/apps/"]');
  if (link === null) return null;
  const text = (link.textContent ?? '').replace(/\s+/g, ' ').trim().replace(/^@/, '');
  if (text === '') return null;
  // GitHub's React header labels an App "Bot", or "AI" when GitHub counts it an agent.
  const labelled = [...(link.parentElement?.querySelectorAll('.Label, [data-testid="bot-label"], [data-component="Label"]') ?? [])].some((label) => /^(?:bot|ai)$/i.test((label.textContent ?? '').trim()));
  // Who it is comes from where the link leads, never its words alone: the Overview chat shows "greptile-apps" for
  // a link to `/greptile-apps[bot]`, and "Name (login)" is what full names read as.
  const linked = loginOfLink(link);
  if (linked !== null && /\[bot\]$/i.test(linked)) return { login: linked, bot: true };
  if (/\[bot\]$/i.test(text)) return { login: text, bot: true };
  if (labelled) return { login: `${text}[bot]`, bot: true };
  return { login: linked ?? text, bot: false };
}

/**
 * The comment's own body. A review row (`pullrequestreview-N`) wraps its
 * threads, whose comments are items of their own; a body found inside a
 * thread is theirs, not the review's, so a bot's bare "reviewed" row is not
 * a comment (and does not vanish from the count when its thread moves).
 */
/** Block text where each table row is one `| a | b |` line (a rendered table's cells would otherwise each be a line). */
export function textWithTableRows(body: HTMLElement): string {
  const clone = body.cloneNode(true);
  if (!(clone instanceof HTMLElement)) return blockText(body);
  for (const row of clone.querySelectorAll('tr')) {
    // A time in a row is its exact `datetime`, as `previewDocFromMarkdown` writes it: the words drop the seconds.
    for (const time of row.querySelectorAll('relative-time[datetime]')) time.replaceWith(time.getAttribute('datetime') ?? '');
    const cells = [...row.querySelectorAll('th, td')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim());
    const line = document.createElement('div');
    line.textContent = `| ${cells.join(' | ')} |`;
    row.replaceWith(line);
  }
  return blockText(clone);
}

/**
 * The comment's own body - never one of its threads' - wherever quick view
 * has put it. A review's comment is loaned to the panel while its line is
 * open, and the id-bearing node at home then holds only a placeholder; read
 * from the home alone, the review looked bodiless, was dropped from the
 * crawl, and with it went the open line (and the bot's verdict source), so
 * the panel re-rendered without it, the loan came home, the next crawl found
 * it again, and so on: content and times blinking for as long as it was open.
 */
function bodyElementOf(root: Element): HTMLElement | null {
  const scopes: Element[] = [root, ...wornPiecesOf(root)];
  for (const scope of scopes) {
    const candidates = scope.matches(BODY_SELECTOR) ? [scope, ...scope.querySelectorAll(BODY_SELECTOR)] : [...scope.querySelectorAll(BODY_SELECTOR)];
    for (const body of candidates) {
      if (!(body instanceof HTMLElement)) continue;
      const thread = closestAtHome(body, THREAD_SELECTOR);
      if (thread !== null && thread !== root && (root.contains(thread) || scopes.some((piece) => piece.contains(thread)))) continue;
      return body;
    }
  }
  return null;
}

const BLOCK = /^(P|DIV|H[1-6]|LI|PRE|BLOCKQUOTE|TR|DETAILS|SUMMARY|SECTION|ARTICLE|UL|OL|TABLE|HR|BR|BUTTON)$/;

/** Inline markup written back as the Markdown it came from, so a title keeps its `code` and **emphasis**. */
const INLINE_MARK: Readonly<Record<string, string>> = { CODE: '`', STRONG: '**', B: '**', EM: '*', I: '*', DEL: '~~', S: '~~', STRIKE: '~~' };

/**
 * Text with the line breaks the markup implies. `textContent` glues a
 * heading to the paragraph after it ("Greptile SummaryScore 4/5"), and
 * `innerText` needs layout, which hidden nodes do not have. Inline code and
 * emphasis come back as Markdown marks (`inline-markdown.ts` reads them),
 * except inside `<pre>`, whose text is a block of its own.
 */
export function blockText(root: Element, images = false): string {
  const parts: string[] = [];
  const walk = (node: Node, inPre: boolean): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.nodeValue ?? '');
      return;
    }
    if (!(node instanceof Element)) return;
    if (node !== root && node.hasAttribute(OWN_UI_ATTRIBUTE)) return;
    if (images && node.tagName === 'IMG') {
      const alt = (node.getAttribute('alt') ?? '').trim();
      if (alt !== '') parts.push(`![${alt}]`);
      return;
    }
    const block = BLOCK.test(node.tagName);
    if (block) parts.push('\n');
    const mark = inPre ? undefined : INLINE_MARK[node.tagName];
    if (mark !== undefined) {
      const inner: string[] = [];
      const start = parts.length;
      for (const child of node.childNodes) walk(child, inPre);
      inner.push(...parts.splice(start));
      parts.push(wrapInline(inner.join(''), mark));
    } else {
      for (const child of node.childNodes) walk(child, inPre || node.tagName === 'PRE');
    }
    if (block) parts.push('\n');
  };
  walk(root, false);
  return parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** `mark` around `text`, with surrounding whitespace kept outside and code that holds a backtick fenced by two. */
function wrapInline(text: string, mark: string): string {
  const core = text.trim();
  if (core === '' || core.includes('\n')) return text;
  const lead = text.slice(0, text.length - text.trimStart().length);
  const trail = text.slice(text.trimEnd().length);
  const fence = mark === '`' && core.includes('`') ? '``' : mark;
  const padded = mark === '`' && core.includes('`') ? ` ${core} ` : core;
  return `${lead}${fence}${padded}${fence}${trail}`;
}

function textOf(body: HTMLElement | null): string {
  return body === null ? '' : blockText(body);
}

/** The whole timeline row (avatar column included); the comment card only when there is no row. */
export function timelineRootOf(node: Element): HTMLElement {
  const row = closestAtHome(node, TIMELINE_ROW) ?? closestAtHome(node, '.js-comment-container');
  if (row instanceof HTMLElement) return row;
  if (node instanceof HTMLElement) return node;
  return node.parentElement ?? node.ownerDocument.documentElement;
}

/** Avatar for a comment: inside the node, else in its timeline row (issue comments keep it in a sibling column). */
/**
 * One URL per picture: GitHub serves the same avatar at several sizes
 * (`s=40`, `s=48`, `s=60`, `s=80`…) and which copy is found depends on where
 * the node is at the moment - a loaned comment's header shows one size, its
 * row at home another. The size is pinned so the same account always reads
 * as the same string; nothing in the panel draws an avatar above 40px.
 */
export function normalizeAvatarSrc(src: string): string {
  if (src === '') return src;
  try {
    const url = new URL(src, location.href);
    if (!/(^|\.)avatars\.githubusercontent\.com$/i.test(url.hostname)) return src;
    if (url.searchParams.has('s')) url.searchParams.set('s', '80');
    return url.toString();
  } catch {
    return src;
  }
}

/** Places inside a comment where a picture is somebody else's: the body (people mentioned, a "requested by" line), forms (the reply box shows the reader), reactions. */
const NOT_THE_AUTHOR = 'form, .comment-body, .js-comment-body, .markdown-body, [data-testid="markdown-body"], [data-testid="comment-body"], .js-reactions-container, .js-comment-reactions, .reactions, [data-testid="comment-reactions"]';

function srcOfImage(img: Element | null): string | null {
  const src = (img instanceof HTMLImageElement ? img.currentSrc : '') || img?.getAttribute('src') || '';
  return src === '' ? null : normalizeAvatarSrc(src);
}

/**
 * The avatar of a comment's author, bound to the author rather than to
 * whatever picture comes first: a report comment's body carries the faces of
 * the people it mentions, and a comment on loan with its header worn by a
 * row leaves its home row's first picture to the reply box, which shows the
 * reader. So: the picture captioned with the author's login (in the node or
 * its row, through worn pieces), then for a bot GitHub's mark for its App
 * (the registries know the id), and only then the first avatar outside
 * bodies, forms and reactions.
 */
export function avatarSrcOf(node: Element | null): string | null {
  if (node === null) return null;
  const scopes: Element[] = [node];
  const row = closestAtHome(node, TIMELINE_ROW);
  if (row !== null && row !== node) scopes.push(row);
  const author = authorOf(node);
  if (author !== null) {
    const bare = author.login.replace(/\[bot\]$/i, '');
    const captioned = [`img[alt="@${bare}"]`, `img[alt="${bare}"]`, `a[href="/${bare}"] img`, `a[href$="/${bare}"][data-hovercard-type] img`, `a[href="/apps/${bare}"] img`];
    for (const scope of scopes) {
      for (const selector of captioned) {
        const src = srcOfImage(find(scope, selector));
        if (src !== null) return src;
      }
    }
    if (author.bot) {
      const mark = appAvatarForLogin(author.login);
      if (mark !== null) return mark;
    }
  }
  for (const scope of scopes) {
    for (const img of findAll(scope, AVATAR_SELECTOR)) {
      if (img.closest(NOT_THE_AUTHOR) !== null) continue;
      const src = srcOfImage(img);
      if (src !== null) return src;
    }
  }
  return null;
}

/** Every match of `selector` under `root` and the pieces a panel row wears for it, in that order. */
function findAll(root: Element, selector: string): Element[] {
  const out = [...root.querySelectorAll(selector)];
  for (const piece of wornPiecesOf(root)) {
    if (piece.matches(selector)) out.push(piece);
    out.push(...piece.querySelectorAll(selector));
  }
  return out;
}

export function avatarSrcFor(anchor: string): string | null {
  return avatarSrcOf(document.getElementById(anchor));
}

/** Any avatar the page shows for `login` — the reviewers sidebar, another comment, a hovercard link. */
export function avatarSrcForLogin(login: string, now = Date.now()): string | null {
  const known = avatarsByLogin.get(login);
  if (known !== undefined) return known;
  if (now - (avatarMisses.get(login) ?? Number.NEGATIVE_INFINITY) < AVATAR_MISS_MS) return null;
  const bare = login.replace(/\[bot\]$/i, '');
  const selectors = [`img[alt="@${bare}"]`, `a[href="/${bare}"] img`, `a[href$="/${bare}"][data-hovercard-type] img`, `img[alt="${bare}"]`, `a[href="/apps/${bare}"] img`];
  for (const selector of selectors) {
    const img = document.querySelector(selector);
    const src = (img instanceof HTMLImageElement ? img.currentSrc : '') || img?.getAttribute('src') || '';
    if (src !== '') {
      const normalized = normalizeAvatarSrc(src);
      avatarsByLogin.set(login, normalized);
      return normalized;
    }
  }
  avatarMisses.set(login, now);
  return null;
}

/**
 * Pictures found for a login, kept for the page, and when one was last looked for in vain. Every registry bot is asked
 * for on every build of the panel, and five whole-document queries for each bot the page does not show were most of
 * a build while GitHub was still rendering the page. A miss is asked again after `AVATAR_MISS_MS`, as the page fills in.
 */
const avatarsByLogin = new Map<string, string>();
const avatarMisses = new Map<string, number>();
const AVATAR_MISS_MS = 1000;

function pathLineOf(root: Element): { readonly path?: string; readonly line?: number } {
  // The Overview names a thread's file in its heading, linked into the Changes tab and wrapped in direction marks.
  const fileLink = root.querySelector('a[href*="/files"][href*="#"], a[href*="/blob/"], [data-path], h2 a[href*="/changes"]');
  const href = fileLink?.getAttribute('href') ?? '';
  const dataPath = fileLink?.getAttribute('data-path') ?? root.getAttribute('data-path') ?? '';
  const fromHref = /[?&]path=([^&]+)/.exec(href) ?? /blob\/[^/]+\/([^#?]+)/.exec(href);
  const pathText = (fileLink?.textContent ?? '').replace(/[\u200e\u200f]/g, '').trim();
  const path =
    dataPath !== '' ? dataPath : pathText !== '' && !pathText.includes(' ') ? pathText : fromHref?.[1] !== undefined ? decodeURIComponent(fromHref[1]) : undefined;
  // The Overview's heading reads "Line 341" (or "Lines 12 to 15") in a span of its own, glued to the path in the text.
  const headingLine = [...(fileLink?.closest('h2')?.querySelectorAll('span') ?? [])].map((span) => /^Lines?\s.*?(\d+)\s*$/i.exec((span.textContent ?? '').trim())).find((match) => match !== null) ?? null;
  const lineHint = /[LR](\d+)/.exec(href) ?? headingLine ?? /\bline (\d+)\b/i.exec(root.textContent ?? '');
  const parsed = lineHint?.[1] !== undefined ? Number.parseInt(lineHint[1], 10) : Number.NaN;
  const line = Number.isFinite(parsed) ? parsed : undefined;
  if (path !== undefined && line !== undefined) return { path, line };
  if (path !== undefined) return { path };
  if (line !== undefined) return { line };
  return {};
}

function kindOf(id: string): RawComment['kind'] {
  if (id.startsWith('discussion_r')) return 'thread';
  if (id.startsWith('pullrequestreview-')) return 'review';
  return 'comment';
}

/** The box a thread's state and file are written on: the Overview's thread `article` around its comments, else the container itself. */
function threadFrameOf(container: Element): Element {
  return closestAtHome(container, OVERVIEW_ITEM) === null ? container : (closestAtHome(container, OVERVIEW_THREAD_FRAME) ?? container);
}

function isResolvedThread(container: Element): boolean {
  if (container.getAttribute('data-resolved') === 'true') return true;
  for (const control of threadFrameOf(container).querySelectorAll('button, summary, span.Label, [data-component="Label"]')) {
    const text = (control.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (/^unresolve conversation$/i.test(text) || /^resolved$/i.test(text)) return true;
  }
  return false;
}

function isOutdatedThread(container: Element): boolean {
  const frame = threadFrameOf(container);
  if (frame.querySelector('.outdated-comment-label, [data-testid="outdated-label"]') !== null) return true;
  return [...frame.querySelectorAll('.Label, [data-component="Label"]')].some((label) => /^outdated$/i.test((label.textContent ?? '').trim()));
}

/** A rendered comment worth listing: real anchor id, an author, a non-empty body, not part of a form. */
function usable(node: Element): node is HTMLElement {
  if (!(node instanceof HTMLElement) || !ANCHOR.test(node.id)) return false;
  if (node.closest('form') !== null) return false;
  const body = bodyElementOf(node);
  if (body === null || (body.textContent ?? '').trim() === '' || /^nothing to preview$/i.test((body.textContent ?? '').trim())) return false;
  return authorOf(node) !== null;
}

export interface CrawledEvent {
  readonly anchor: string;
  readonly root: HTMLElement;
}

export interface CrawledComment {
  readonly comment: RawComment;
  /** Timeline node to hide when this comment is folded (the thread container for review threads). */
  readonly root: HTMLElement;
  readonly author: Author;
  readonly avatarSrc: string | null;
  /** The comment's rendered body as text, links and images — what the preview parser reads. */
  readonly previewDoc: PreviewDoc;
  /** The issues, pull requests and discussions it links to; for a review thread, every comment's. */
  readonly mentions: readonly CommentMention[];
}

/** A reference a comment makes, with who made it and when. */
export interface CommentMention extends ReferenceLink {
  readonly anchor: string;
  readonly author: Author;
  readonly avatarSrc: string | null;
  readonly at: string;
}

function mentionsOf(node: Element, author: Author): readonly CommentMention[] {
  const avatarSrc = avatarSrcOf(node);
  const at = createdAtOf(node);
  return referenceLinksIn(bodyElementOf(node)).map((link) => ({ ...link, anchor: node.id, author, avatarSrc, at }));
}

/**
 * A `PreviewDoc` from a rendered comment body: block text plus every link
 * and image in it. Table rows are written as `| cell | cell |` lines, the
 * shape the markdown side has, so the parser reads a status beside its
 * project either way.
 */
export function previewDocOf(node: Element, author: string, anchor: string): PreviewDoc {
  const body = bodyElementOf(node);
  const time = node.querySelector('relative-time[datetime]')?.getAttribute('datetime') ?? undefined;
  const doc: PreviewDoc = {
    author,
    anchor,
    text: body === null ? '' : textWithTableRows(body),
    links: body === null ? [] : [...body.querySelectorAll<HTMLAnchorElement>('a[href]')].map((link) => ({ href: link.href, text: (link.textContent ?? '').replace(/\s+/g, ' ').trim() })),
    // GitHub proxies comment images through camo; the original URL (what the parsers recognise) is in data-canonical-src.
    images: body === null ? [] : [...body.querySelectorAll<HTMLImageElement>('img')].map((image) => ({ src: image.getAttribute('data-canonical-src') ?? image.getAttribute('src') ?? '', alt: image.alt })),
  };
  return time === undefined ? doc : { ...doc, updatedAt: time };
}

function withLocation(base: RawComment, extra: { readonly path?: string; readonly line?: number }): RawComment {
  if (extra.path !== undefined && extra.line !== undefined) return { ...base, path: extra.path, line: extra.line };
  if (extra.path !== undefined) return { ...base, path: extra.path };
  if (extra.line !== undefined) return { ...base, line: extra.line };
  return base;
}

export function createdAtOf(node: Element): string {
  return find(node, 'relative-time, time-ago, time')?.getAttribute('datetime') ?? '';
}

/* ---- what was read last time ---------------------------------------------- */

/**
 * The derived reading of a comment node, a thread container or an event
 * row, kept on the element itself (a WeakMap) between passes. Reading a
 * comment means finding its body through the pieces a panel row wears,
 * its author, its avatar, its path, and turning its body into text and a
 * preview document; on a long conversation that is most of the crawl, and
 * on the usual pass nothing about the comment has changed. A node is read
 * again only after a mutation batch touched it (`markCrawlDirty`, called
 * by the controller with every batch, through loans: a piece worn by a
 * panel row counts for the comment it came from) or when the whole cache
 * was dropped (a batch too large to look at, a hidden tab's catch-up).
 * Nothing here outlives the elements; a node GitHub replaces is simply
 * read afresh.
 */
interface ThreadReading {
  /** Every `discussion_r` id inside the container, usable or not, so the comment loop skips them. */
  readonly ids: readonly string[];
  readonly crawled: CrawledComment | null;
}

interface CommentReading {
  /** A rendered comment with an author (what `usable` says), listed or not. */
  readonly usable: boolean;
  readonly crawled: CrawledComment | null;
}

interface EventReading {
  readonly event: CrawledEvent | null;
}

const threadReadings = new WeakMap<Element, ThreadReading>();
const commentReadings = new WeakMap<Element, CommentReading>();
const eventReadings = new WeakMap<Element, EventReading>();
let dirty = new Set<Element>();
/** Drop every reading at the next crawl (also the state before the first crawl). */
let allDirty = true;

/** Batches larger than this are page loads: the whole cache goes rather than a look at each record. */
const MAX_MARKED = 300;

/** Note which comments, threads and events a mutation batch touched; the next crawl reads only those again. */
export function markCrawlDirty(records: readonly MutationRecord[]): void {
  if (allDirty) return;
  if (records.length > MAX_MARKED) {
    allDirty = true;
    return;
  }
  for (const record of records) {
    const target = record.target instanceof Element ? record.target : record.target.parentElement;
    if (target === null) continue;
    markUp(target, COMMENT_SELECTOR);
    markUp(target, THREAD_SELECTOR);
    markUp(target, EVENT_SELECTOR);
    // An Overview thread's file, line and state are written in its box's header, beside its comments' container.
    const frame = closestAtHome(target, OVERVIEW_THREAD_FRAME);
    if (frame !== null && closestAtHome(frame, OVERVIEW_ITEM) !== null) for (const container of frame.querySelectorAll(THREAD_SELECTOR)) dirty.add(container);
  }
}

/**
 * Mark every element above `target` (through loans) that `selector` names:
 * GitHub repeats a comment's id on a group and the comment inside it, and
 * the reading is kept on whichever comes first in document order.
 */
function markUp(target: Element, selector: string): void {
  let cursor = closestAtHome(target, selector);
  while (cursor !== null) {
    dirty.add(cursor);
    const home = homeOf(cursor);
    const parent = home instanceof Element ? home.parentElement : null;
    cursor = parent === null ? null : closestAtHome(parent, selector);
  }
}

/** Forget every reading: the next crawl reads the page in full. */
export function resetCrawlCache(): void {
  allDirty = true;
  forgetThreads();
}

/**
 * The last full reading of each thread, by the URL its comments load from
 * and by each comment's id. GitHub answers a Resolve with the thread's
 * resolved partial: its header, `data-resolved`, the ids of the comments
 * it holds (`data-hidden-comment-ids`) and the comments themselves behind
 * a lazy fragment again. Until that fragment is fetched once more the
 * container holds no comment, and the thread — read moments ago — would
 * vanish from the digest for a second and come back resolved. It is the
 * same thread, so the reading stands, with the state the new container
 * says. (An unresolved thread rendered in full carries no URL, so the
 * comment ids are what connect it to its resolved partial.)
 */
const rememberedThreads = new Map<string, ThreadReading>();

/** The keys a container's thread is remembered under: its deferred URL, and `discussion_r<id>` for each comment it names or holds. */
function threadKeys(container: Element, ids: readonly string[]): readonly string[] {
  const keys = [...ids];
  const url = container.getAttribute('data-deferred-content-url');
  if (url !== null) keys.push(url);
  for (const id of (container.getAttribute('data-hidden-comment-ids') ?? '').split(',')) {
    if (/^\d+$/.test(id.trim())) keys.push(`discussion_r${id.trim()}`);
  }
  return keys;
}

/** Forget the remembered threads (a new page). */
export function forgetThreads(): void {
  rememberedThreads.clear();
}

function readThread(container: Element): ThreadReading {
  const all = [...container.querySelectorAll('[id^="discussion_r"]')];
  const ids = all.map((node) => node.id);
  const nodes = all.filter(usable);
  const first = nodes[0];
  if (first === undefined) {
    const known = threadKeys(container, ids).map((key) => rememberedThreads.get(key)).find((entry) => entry?.crawled != null);
    if (known === undefined || known.crawled === null) return { ids, crawled: null };
    // Read again next pass: the comments land in this container, and nothing else marks a node the panel holds.
    dirty.add(container);
    const timelineNode = closestAtHome(container, TIMELINE_ROW) ?? container;
    return {
      ids: known.ids,
      crawled: {
        ...known.crawled,
        comment: { ...known.crawled.comment, isResolved: isResolvedThread(container), isOutdated: isOutdatedThread(container) },
        root: timelineNode instanceof HTMLElement ? timelineNode : known.crawled.root,
      },
    };
  }
  const peers: ThreadPeer[] = [];
  const mentions: CommentMention[] = [];
  for (const node of nodes) {
    const author = authorOf(node);
    if (author === null) continue;
    peers.push({ anchor: node.id, kind: 'thread', author: author.login, body: textOf(bodyElementOf(node)) });
    mentions.push(...mentionsOf(node, author));
  }
  const author = authorOf(first);
  const lead = peers[0];
  if (author === null || lead === undefined) return { ids, crawled: null };
  // The finding's grade from its markup: a badge is an image whose alt the words alone lose ("P1", "![high]").
  const leadBody = bodyElementOf(first);
  const grade = leadBody === null ? null : findingSeverity(blockText(leadBody, true));
  const base: RawComment = {
    anchor: first.id,
    kind: 'thread',
    author: author.login,
    body: lead.body,
    createdAt: createdAtOf(first),
    isResolved: isResolvedThread(container),
    isOutdated: isOutdatedThread(container),
    threadAnchors: peers,
    ...(grade === null ? {} : { grade }),
  };
  const timelineNode = closestAtHome(container, TIMELINE_ROW) ?? container;
  const read: ThreadReading = {
    ids,
    crawled: {
      comment: withLocation(base, pathLineOf(threadFrameOf(container))),
      root: timelineNode instanceof HTMLElement ? timelineNode : first,
      author,
      avatarSrc: avatarSrcOf(first),
      previewDoc: previewDocOf(first, author.login, first.id),
      mentions,
    },
  };
  for (const key of threadKeys(container, ids)) rememberedThreads.set(key, read);
  return read;
}

function readComment(node: Element): CommentReading {
  if (!usable(node)) return { usable: false, crawled: null };
  const author = authorOf(node);
  if (author === null) return { usable: true, crawled: null };
  const body = textOf(bodyElementOf(node));
  if (looksLikeSummaryBody(body)) return { usable: true, crawled: null };
  const reactions = reactionsOf(node);
  const reactors = [...new Set(reactions.map((reaction) => reaction.login))];
  const base: RawComment = {
    anchor: node.id,
    kind: kindOf(node.id),
    author: author.login,
    body,
    createdAt: createdAtOf(node),
    ...(reactions.length === 0 ? {} : { reactedBy: reactors, reactions }),
  };
  return { usable: true, crawled: { comment: withLocation(base, pathLineOf(node)), root: timelineRootOf(node), author, avatarSrc: avatarSrcOf(node), previewDoc: previewDocOf(node, author.login, node.id), mentions: mentionsOf(node, author) } };
}

/**
 * Who reacted to the comment and with what, from GitHub's reaction buttons: each one is
 * described by a `tool-tip` ("greptile-apps[bot] reacted with thumbs up
 * emoji", "alice, bob and 3 more reacted with eyes emoji"). Only the
 * comment's own reactions (a review's node holds its threads' comments too),
 * from wherever quick view has put its pieces; "N more" are not names.
 */
export function reactionsOf(node: Element): readonly CommentReaction[] {
  const out = new Map<string, CommentReaction>();
  for (const scope of [node, ...wornPiecesOf(node)]) {
    for (const container of scope.querySelectorAll('.js-reactions-container, .comment-reactions, [data-testid="comment-reactions"]')) {
      const owner = container.closest('[id^="issuecomment-"], [id^="discussion_r"], [id^="pullrequestreview-"]');
      if (owner !== null && owner.id !== node.id) continue;
      for (const tip of container.querySelectorAll('tool-tip, [role="tooltip"]')) {
        const match = /^\s*(.+?)\s+reacted with\s+(.+?)(?:\s+emoji)?\s*$/i.exec(tip.textContent ?? '');
        if (match?.[1] === undefined || match[2] === undefined) continue;
        const emoji = match[2].toLowerCase();
        for (const name of match[1].split(/,\s*|\s+and\s+/)) {
          const login = name.trim();
          if (login !== '' && !/^\d+\s+(?:more|others?)$/i.test(login)) out.set(`${login}\n${emoji}`, { login, emoji });
        }
      }
    }
    // The Overview's reactions: a toolbar of buttons named by their emoji ("👍 1 reaction"), each described by a
    // tooltip that lists who reacted, names only.
    for (const bar of scope.querySelectorAll('[role="toolbar"][aria-label^="Reactions for"]')) {
      const owner = bar.closest('[id^="issuecomment-"], [id^="discussion_r"], [id^="pullrequestreview-"]');
      if (owner !== null && owner.id !== node.id) continue;
      for (const button of bar.querySelectorAll('button[aria-describedby]')) {
        const emoji = EMOJI_NAMES[[...(button.getAttribute('aria-label') ?? '')][0] ?? ''];
        if (emoji === undefined) continue;
        for (const id of (button.getAttribute('aria-describedby') ?? '').split(/\s+/)) {
          const tip = id === '' ? null : bar.ownerDocument.getElementById(id);
          if (tip === null || tip.getAttribute('role') !== 'tooltip') continue;
          for (const name of (tip.textContent ?? '').split(/,\s*(?:and\s+)?|\s+and\s+/)) {
            const login = name.trim();
            if (login !== '' && !/^\d+\s+(?:more|others?)$/i.test(login)) out.set(`${login}\n${emoji}`, { login, emoji });
          }
        }
      }
    }
  }
  return [...out.values()];
}

/** GitHub's eight reactions by their emoji, named as its classic tooltips name them ("reacted with thumbs up emoji"). */
const EMOJI_NAMES: Readonly<Record<string, string>> = { '👍': 'thumbs up', '👎': 'thumbs down', '😄': 'laugh', '🎉': 'hooray', '😕': 'confused', '❤': 'heart', '🚀': 'rocket', '👀': 'eyes' };

function readEvent(node: Element): EventReading {
  if (!/^event-\d+$/.test(node.id) || node.closest(THREAD_SELECTOR) !== null) return { event: null };
  // A force-push is a push, not an event: it opens a round like a run of commits does (crawlLeftovers lists it).
  if (isForcePushRow(node)) return { event: null };
  return { event: { anchor: node.id, root: timelineRootOf(node) } };
}

/** The reading kept for `node`, or a fresh one when it was touched since (or never read). */
function reading<T>(store: WeakMap<Element, T>, node: Element, fresh: boolean, read: (node: Element) => T): T {
  const kept = fresh || dirty.has(node) ? undefined : store.get(node);
  if (kept !== undefined) {
    perfCount('crawl:kept');
    return kept;
  }
  perfCount('crawl:read');
  const value = read(node);
  store.set(node, value);
  return value;
}

export function crawlConversation(root: ParentNode = document): {
  readonly comments: readonly CrawledComment[];
  readonly events: readonly CrawledEvent[];
} {
  const fresh = allDirty;
  allDirty = false;
  const touched = dirty;
  dirty = new Set<Element>();
  const comments: CrawledComment[] = [];
  const seen = new Set<string>();

  for (const container of root.querySelectorAll(THREAD_SELECTOR)) {
    const read = reading(threadReadings, container, fresh || touched.has(container), readThread);
    for (const id of read.ids) seen.add(id);
    if (read.crawled !== null) comments.push(read.crawled);
  }

  for (const node of root.querySelectorAll(COMMENT_SELECTOR)) {
    // GitHub repeats a comment's id on the group and the comment inside; document order gives the outermost first.
    if (seen.has(node.id)) continue;
    const read = reading(commentReadings, node, fresh || touched.has(node), readComment);
    if (!read.usable) continue;
    seen.add(node.id);
    if (read.crawled !== null) comments.push(read.crawled);
  }

  const events: CrawledEvent[] = [];
  for (const node of root.querySelectorAll(EVENT_SELECTOR)) {
    const read = reading(eventReadings, node, fresh || touched.has(node), readEvent);
    if (read.event !== null) events.push(read.event);
  }
  // Timeline order, not document order: a node shown in the panel is above the timeline right now. One lookup per
  // anchor, not two per comparison.
  const homes = new Map<string, Element | null>();
  const homeOfAnchor = (anchor: string): Element | null => {
    let home = homes.get(anchor);
    if (home === undefined) {
      home = root.querySelector(`[id="${anchor}"]`);
      homes.set(anchor, home);
    }
    return home;
  };
  const byHome = (a: string, b: string): number => {
    const x = homeOfAnchor(a);
    const y = homeOfAnchor(b);
    return x === null || y === null ? 0 : compareHome(x, y);
  };
  comments.sort((a, b) => byHome(a.comment.anchor, b.comment.anchor));
  events.sort((a, b) => byHome(a.anchor, b.anchor));
  return { comments, events };
}

export interface CrawledLeftover {
  readonly kind: LeftoverKind;
  readonly root: HTMLElement;
  /** Commits the row stands for, when it is not one: an Overview run of commits, some folded behind "N additional commits". */
  readonly count?: number;
}

/** The commits a commit row stands for: one, or an Overview group's count. */
export function commitsInRow(row: Element): number {
  return overviewCommitCount(row) ?? 1;
}

/** The commits an Overview commit group holds: its rows, and those it folds behind a summary ("57 additional commits by …"). */
function overviewCommitCount(row: Element): number | null {
  const group = row.querySelector('[data-testid="timeline-commit-group"]');
  if (group === null) return null;
  const folded = [...group.querySelectorAll('summary[aria-label]')].reduce((sum, summary) => sum + Number(/^(\d+) additional commits?\b/.exec(summary.getAttribute('aria-label') ?? '')?.[1] ?? 0), 0);
  return group.querySelectorAll('[data-testid="timeline-commit-row"]').length + folded;
}

/**
 * `push` is a force-push event ("X force-pushed the branch from a to b"): a push with no commit rows of its own.
 * `marker` is GitHub's revision marker ("New changes since you last viewed · View changes"): about the reader,
 * not the pull request, so the panel says it in its own words (`revisionMarker`) and the row folds silently.
 */
export type LeftoverKind = 'commit' | 'push' | 'mention' | 'review-event' | 'noise' | 'pending' | 'marker' | 'other';

const MARKER_LINK = 'a[data-ga-click*="revision marker"], a[href*="/files/"][href*=".."]';
/** A review thread GitHub sent as its header alone (a resolved one), its comments behind a fragment `loadMinimizedReviews` fetches. */
const DEFERRED_THREAD = 'review-thread-collapsible[data-deferred-content-url], [data-deferred-content-url].js-resolvable-timeline-thread-container';

function isWaitingThread(row: Element, commentsComing: (thread: Element) => boolean): boolean {
  const thread = row.querySelector(DEFERRED_THREAD);
  return thread !== null && row.querySelector('[id^="discussion_r"]') === null && commentsComing(thread);
}

/** GitHub's "New changes since you last viewed" row: the `+` badge with a link to the diff since the reader's last visit. */
export function isRevisionMarkerRow(row: Element): boolean {
  return row.querySelector(MARKER_LINK) !== null && /\bsince you last viewed/i.test(row.textContent ?? '');
}

export interface RevisionMarker {
  /** The diff GitHub offers: `/owner/repo/pull/N/files/<last viewed sha>..HEAD`. */
  readonly href: string;
  /** Commit rows below the marker in the timeline: what landed since the reader's last visit. */
  readonly commits: number;
}

/**
 * What GitHub's revision marker says, in numbers: where the diff since the
 * last visit is and how many commits it spans. The commits are the crawled
 * commit rows that follow the marker in timeline order (wherever they sit
 * right now); a grouped row ("X added 3 commits") counts its list items.
 */
export function revisionMarker(leftovers: readonly CrawledLeftover[]): RevisionMarker | null {
  const marker = leftovers.find((entry) => entry.kind === 'marker');
  const link = marker?.root.querySelector<HTMLAnchorElement>(MARKER_LINK);
  if (link === undefined || link === null) return null;
  let commits = 0;
  for (const entry of leftovers) {
    if (entry.kind !== 'commit' || compareHome(link, entry.root) >= 0) continue;
    commits += Math.max(1, entry.root.querySelectorAll('.js-commits-list-item').length);
  }
  return { href: link.href, commits };
}

const FORCE_PUSH_ROW = '.TimelineItem:has(.octicon-repo-push), [data-testid="force-pushed-event"], [class*="ForcePush"]';

/** "X force-pushed the branch from a to b": GitHub's row for a push that replaced the branch's commits. */
export function isForcePushRow(row: Element): boolean {
  return (row.matches(FORCE_PUSH_ROW) || row.querySelector('.octicon-repo-push') !== null) && /\bforce-pushed\b/i.test(row.textContent ?? '');
}

const COMMIT_ROW = '.js-commit-group, .TimelineItem:has(.js-commits-list-item), [data-testid="commit-row"], [data-testid="timeline-commit-row"], .TimelineItem:has(> .TimelineItem-badge .octicon-git-commit), [class*="CommitRow"]';
const MENTION_ROW = '.TimelineItem:has(.octicon-cross-reference), [data-testid="cross-referenced-event"], [class*="CrossReferencedEvent"]';

/**
 * Every timeline row not already accounted for — commits, cross-references,
 * bots' bare "reviewed" rows, anything else — so compact mode can fold the
 * whole timeline and offer each kind its own place in the panel.
 */
export function crawlLeftovers(claimed: ReadonlySet<HTMLElement>, commentsComing: (thread: Element) => boolean, root: ParentNode = document): readonly CrawledLeftover[] {
  const list: CrawledLeftover[] = [];
  const timeline = root.querySelector('.js-discussion, [data-testid="issue-timeline-container"], [data-testid="pull-request-timeline"], .pull-discussion-timeline') ?? overviewCommentsSection(root);
  if (timeline === null) return list;
  const ROW = TIMELINE_ROW;
  // GitHub collapses a run of identical comments behind "N similar comments": a `details` set directly in the
  // timeline, not a row, holding the comment rows. The rows inside are crawled (and fold) like any other; the
  // wrapper with its summary is folded silently too, else that one line stood under the panel.
  for (const wrap of timeline.querySelectorAll<HTMLElement>('details.Details-element.details-reset')) {
    if (wrap.closest(ROW) !== null || wrap.closest('form') !== null) continue;
    if (wrap.closest('.geld-review') !== null && wrap.closest('[data-geld-teleported]') === null) continue;
    const summary = wrap.querySelector(':scope > summary');
    if (summary === null || !/^\d+\s+similar comments?$/i.test((summary.textContent ?? '').replace(/\s+/g, ' ').trim())) continue;
    list.push({ kind: 'noise', root: wrap });
  }
  const rows = new Set(timeline.querySelectorAll<HTMLElement>(ROW));
  // The Overview's panel stands outside its Comments section, so rows on loan to it are not under `timeline`: a commit run
  // opened in the digest went missing, its row closed, the loan went home and the row opened again, over and over.
  const panel = root.querySelector('.geld-review');
  if (panel !== null && !timeline.contains(panel)) {
    for (const lent of panel.querySelectorAll<HTMLElement>('[data-geld-teleported]')) {
      if (lent.matches(ROW)) rows.add(lent);
      for (const inner of lent.querySelectorAll<HTMLElement>(ROW)) rows.add(inner);
    }
  }
  for (const row of [...rows].sort(compareHome)) {
    // Rows on loan sit inside the panel right now; they still belong to the timeline. Panel-made rows do not.
    if (row.closest('.geld-review') !== null && row.closest('[data-geld-teleported]') === null) continue;
    if (row.closest('form') !== null) continue;
    // Leaf rows: a `.js-timeline-item` wrapper may hold several `.TimelineItem`s (a force-push next to a mention),
    // each of which stands or folds on its own. A wrapper whose rows are on loan to the panel is still a wrapper.
    // Except a minimized comment ("This comment was marked as resolved · Show comment"): its rows sit inside a
    // closed <details>, invisible whatever we do to them; the visible thing is the wrapper, so that is the leaf.
    const innerRows = [...row.querySelectorAll<HTMLElement>(ROW)];
    const minimized = innerRows.length > 0 && innerRows.every((inner) => inner.closest('.minimized-comment') !== null && row.contains(inner.closest('.minimized-comment')));
    if (!minimized && (innerRows.length > 0 || wornPiecesOf(row).length > 0)) continue;
    if ([...claimed].some((node) => node === row || node.contains(row) || (!minimized && row.contains(node)))) continue;
    // The description card (which hosts the panel, and through it whatever is on loan) and the new-comment form are the page's own.
    // (A thread's own reply box is a `comment[body]` textarea too; only the page's new-comment form counts.)
    if (row.querySelector('.geld-review, [data-geld-attached], form.js-new-comment-form, textarea[name="comment[body]"]:not(.js-inline-comment-form textarea, .review-thread-component textarea, .js-resolvable-timeline-thread-container textarea, .minimized-comment textarea)') !== null) continue;
    if ([...row.querySelectorAll<HTMLElement>('[id^="issue-"]')].some((node) => /^issue-\d+$/.test(node.id))) continue;
    // An emptied wrapper (its rows loaded elsewhere, or a spent "Load more") is nothing to list.
    if ((row.textContent ?? '').trim() === '' && row.querySelector('img, svg') === null) continue;
    let kind: CrawledLeftover['kind'] = 'other';
    if (row.querySelector('a[href^="#commits-pushed-"], [id^="commits-pushed-"]') !== null || /\badded \d+ commits?\b/.test(row.textContent ?? '')) kind = 'noise';
    else if (row.querySelector('.minimized-comment include-fragment[src]') !== null) kind = 'pending';
    // Its comments still loading, nothing reads it as a thread yet. Once they land the thread claims the row. One whose
    // comments will not come (the fetch failed, or the visit's budget is spent) stays listed, the only way to reach it.
    else if (isWaitingThread(row, commentsComing)) kind = 'pending';
    // What someone minimized (resolved, outdated, off-topic) is noise here; its comment, once loaded, is crawled on its own.
    else if (minimized || row.querySelector('.minimized-comment') !== null) kind = 'noise';
    else if (isRevisionMarkerRow(row)) kind = 'marker';
    else if (row.matches(COMMIT_ROW) || row.querySelector('.js-commits-list-item, code.js-commit-sha, a[href*="/commits/"], [data-testid="timeline-commit-group"]') !== null) kind = 'commit';
    else if (isForcePushRow(row)) kind = 'push';
    else if (row.matches(MENTION_ROW) || row.querySelector('.octicon-cross-reference, [id^="ref-pullrequest-"], [id^="ref-issue-"]') !== null) kind = 'mention';
    else if (row.querySelector('[id^="pullrequestreview-"]') !== null) kind = 'review-event';
    const commits = kind === 'commit' ? overviewCommitCount(row) : null;
    list.push(commits === null ? { kind, root: row } : { kind, root: row, count: commits });
  }
  return list;
}

export type CrawledReviewState = 'approved' | 'changes_requested' | 'commented' | 'dismissed';

export interface CrawledReview {
  readonly anchor: string;
  readonly author: Author;
  readonly avatarSrc: string | null;
  readonly state: CrawledReviewState;
  readonly createdAt: string;
  /** The timeline row holding the review. */
  readonly root: HTMLElement;
  /** The review's own comment ("left a comment"), when it wrote one; never a thread comment. */
  readonly comment: HTMLElement | null;
}

const REVIEW_COMMENT = '.timeline-comment, .js-comment-container, [data-testid="comment-container"]';

function reviewStateOf(text: string): CrawledReviewState {
  // The Overview words a review by someone without write access as a recommendation ("recommended approval").
  if (/\bapproved\b|\brecommended approval\b/i.test(text)) return 'approved';
  if (/\brequested changes\b/i.test(text)) return 'changes_requested';
  if (/\bdismissed\b/i.test(text)) return 'dismissed';
  return 'commented';
}

/** A review's own comment ("left a comment"), wherever quick view has put it; never one of its threads' comments. */
export function reviewCommentOf(review: Element): HTMLElement | null {
  // An Overview review is one box: its header, its own words and its threads' boxes. The box is the comment when it has words.
  if (review instanceof HTMLElement && review.tagName === 'ARTICLE' && closestAtHome(review, OVERVIEW_ITEM) !== null) {
    return (bodyElementOf(review)?.textContent ?? '').trim() === '' ? null : review;
  }
  // The comment may be on loan to a panel row right now; its placeholder still sits here.
  const candidates = [...review.querySelectorAll<HTMLElement>(REVIEW_COMMENT), ...wornPiecesOf(review).flatMap((piece) => (piece.matches(REVIEW_COMMENT) ? [piece] : [...piece.querySelectorAll<HTMLElement>(REVIEW_COMMENT)]))];
  return candidates.find((candidate) => candidate.closest(THREAD_SELECTOR) === null && bodyElementOf(candidate) !== null) ?? null;
}

/** Every review verdict in the timeline (`pullrequestreview-N`), with its comment when it has one. */
/** Each review's verdict as last read with its header sentence in reach (see `crawlReviews`). */
const stateByReview = new Map<string, CrawledReviewState>();
/**
 * Each review's own comment as last found. For one pass while a loan is on
 * its way home the comment is neither at home nor worn by anything, and a
 * read then said "no comment": the line lost its words, its time and its
 * chevron for a frame. A comment once found is the review's until it leaves
 * the document.
 */
const commentByReview = new Map<string, HTMLElement>();

export function crawlReviews(root: ParentNode = document): readonly CrawledReview[] {
  const reviews: CrawledReview[] = [];
  const seen = new Set<string>();
  for (const node of root.querySelectorAll<HTMLElement>('[id^="pullrequestreview-"]')) {
    if (!/^pullrequestreview-\d+$/.test(node.id) || seen.has(node.id) || node.closest('form') !== null) continue;
    seen.add(node.id);
    const author = authorOf(node);
    if (author === null) continue;
    const knownComment = commentByReview.get(node.id);
    const comment = reviewCommentOf(node) ?? (knownComment !== undefined && knownComment.isConnected ? knownComment : null);
    if (comment !== null) commentByReview.set(node.id, comment);
    // The verdict sentence sits in the row's own header; the comment's words must not vote. Read from the row at
    // home *and* whatever of it is on loan, and remembered: a review's verdict does not change while the page is
    // open, and a read that finds no sentence (the header is worn by a panel row) must not demote it to "commented".
    const read = overviewReviewState(node) ?? reviewStateOf([node, ...wornPiecesOf(node)].map((scope) => textOutside(scope, comment)).join(' '));
    const remembered = stateByReview.get(node.id);
    const state = read === 'commented' && remembered !== undefined ? remembered : read;
    stateByReview.set(node.id, state);
    reviews.push({
      anchor: node.id,
      author,
      avatarSrc: avatarSrcOf(node) ?? avatarSrcForLogin(author.login),
      state,
      createdAt: createdAtOf(node),
      root: timelineRootOf(node),
      comment,
    });
  }
  return reviews.sort((a, b) => {
    const x = document.getElementById(a.anchor);
    const y = document.getElementById(b.anchor);
    return x === null || y === null ? 0 : compareHome(x, y);
  });
}

/**
 * An Overview review's verdict, from the words beside its author ("approved", "requested changes", "commented"); a
 * dismissed one reads "previously approved". Its screen-reader heading says "X commented" whatever the verdict.
 */
function overviewReviewState(review: Element): CrawledReviewState | null {
  if (closestAtHome(review, OVERVIEW_ITEM) === null) return null;
  const header = find(review, '[data-testid="comment-header"]');
  if (header === null) return null;
  const words = [...header.querySelectorAll('[class*="HeaderMutedText"]')].map((part) => part.textContent ?? '').join(' ');
  if (/\bpreviously\b|\bdismissed\b/i.test(words)) return 'dismissed';
  return reviewStateOf(words);
}

function textOutside(root: Element, excluded: Element | null): string {
  const parts: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
    if (excluded === null || !excluded.contains(text)) parts.push(text.nodeValue ?? '');
  }
  return parts.join(' ');
}

/** Each reviewer's latest verdict, for the approvals count. */
export function latestReviewers(reviews: readonly CrawledReview[]): readonly ReviewerRecord[] {
  const latest = new Map<string, ReviewerState>();
  for (const review of reviews) {
    if (review.author.bot) continue;
    if (review.state === 'dismissed') {
      latest.delete(review.author.login);
      continue;
    }
    // A plain comment does not withdraw an earlier verdict.
    if (review.state === 'commented' && latest.has(review.author.login)) continue;
    latest.set(review.author.login, review.state);
  }
  return [...latest].map(([login, state]) => ({ login, state }));
}

/** What the sidebar says of a reviewer: their latest verdict, or that GitHub is still waiting on them. */
export type SidebarReviewerState = 'approved' | 'changes_requested' | 'commented' | 'dismissed' | 'awaiting';

export interface SidebarReviewer {
  readonly login: string;
  readonly avatarSrc: string | null;
  readonly state: SidebarReviewerState;
  /** A GitHub App (`…[bot]`, linked to `/apps/…`): its reviews belong to the Review bots row, not to people's. */
  readonly bot: boolean;
}

const SIDEBAR_REVIEWERS = 'form[id^="pull-request-reviewers-form"], form[aria-label="Select reviewers" i], [data-testid="sidebar-reviewers"], [data-testid="reviewers-section"]';

/** "X approved these changes", "X requested changes", "X left review comments", "X's review was dismissed", "Awaiting requested review from X". */
function sidebarReviewerState(text: string, glyph: Element | null): SidebarReviewerState | null {
  if (/\bawaiting\b/i.test(text)) return 'awaiting';
  if (/\bapproved\b/i.test(text)) return 'approved';
  if (/\brequested changes\b/i.test(text)) return 'changes_requested';
  if (/\bdismissed\b/i.test(text)) return 'dismissed';
  if (/\breview comments?\b|\bcommented\b/i.test(text)) return 'commented';
  const classes = glyph?.getAttribute('class') ?? '';
  if (/octicon-dot-fill/.test(classes)) return 'awaiting';
  if (/octicon-check/.test(classes)) return 'approved';
  if (/octicon-file-diff/.test(classes)) return 'changes_requested';
  if (/octicon-comment/.test(classes)) return 'commented';
  return null;
}

/**
 * The sidebar's Reviewers block: every reviewer with their latest verdict,
 * as GitHub itself keeps it, there from the first paint. The timeline says
 * the same once it is all on the page, which on a long conversation takes
 * seconds of fetching — the reviews sit at its end, behind "Load more" and
 * minimized groups — so the Reviews row reads its heading from here and
 * fills the lines in from the timeline as it lands. Each row is a
 * `[data-assignee-name]` with the picture and, beside it, the status
 * control whose tooltip (or `aria-label`) says the sentence; the octicon's
 * name is the fallback.
 */
export function crawlSidebarReviewers(root: ParentNode = document): readonly SidebarReviewer[] {
  const block = root.querySelector(SIDEBAR_REVIEWERS);
  if (block === null) return overviewSidebarReviewers(root);
  const out: SidebarReviewer[] = [];
  for (const who of block.querySelectorAll<HTMLElement>('[data-assignee-name]')) {
    const login = who.getAttribute('data-assignee-name') ?? '';
    if (login === '' || out.some((entry) => entry.login === login)) continue;
    const row = who.parentElement ?? who;
    const control = row.querySelector<HTMLElement>('[id^="review-status-"], [id^="awaiting-review-"], .reviewers-status-icon');
    const labelledBy = control?.getAttribute('aria-labelledby') ?? '';
    const tip = labelledBy === '' ? null : root.querySelector(`[id="${CSS.escape(labelledBy)}"]`);
    const text = [tip?.textContent ?? '', control?.getAttribute('aria-label') ?? '', row.querySelector('tool-tip')?.textContent ?? ''].join(' ');
    const state = sidebarReviewerState(text, row.querySelector('.reviewers-status-icon svg, .reviewers-status-icon .octicon'));
    if (state === null) continue;
    const href = who.querySelector('a[href]')?.getAttribute('href') ?? '';
    const app = /^\/apps\/([^/?#]+)/.exec(href)?.[1];
    const bot = /\[bot\]$/i.test(login) || app !== undefined;
    // Copilot's row draws an octicon, not a picture: its App's mark comes from the registry by the App's slug.
    const appMark = app === undefined ? null : appAvatarForLogin(`${app}[bot]`);
    out.push({ login, avatarSrc: srcOfImage(who.querySelector('img')) ?? appMark ?? avatarSrcForLogin(login), state, bot });
  }
  return out;
}

/**
 * The Overview sidebar's Reviewers: one `reviewerRow` per reviewer, the name linked to their profile (an App's to
 * `/apps/<slug>`), and a status icon whose tooltip says the sentence ("X left review comments", "Awaiting requested
 * review from X"), its octicon the fallback.
 */
function overviewSidebarReviewers(root: ParentNode): readonly SidebarReviewer[] {
  const out: SidebarReviewer[] = [];
  for (const row of root.querySelectorAll<HTMLElement>('section[aria-label="Reviewers"] li[class*="reviewerRow"]')) {
    const link = row.querySelector<HTMLAnchorElement>('a[href]:has([class*="reviewerName"])');
    const name = (row.querySelector('[class*="reviewerName"]')?.textContent ?? '').trim();
    const href = link?.getAttribute('href') ?? '';
    const app = /^\/apps\/([^/?#]+)/.exec(href)?.[1];
    const login = app === undefined ? name : /\[bot\]$/i.test(name) ? name : `${app}[bot]`;
    if (login === '' || out.some((entry) => entry.login === login)) continue;
    const control = row.querySelector<HTMLElement>('[class*="statusIcon"]');
    const labelledBy = control?.getAttribute('aria-labelledby') ?? '';
    const tip = labelledBy === '' ? null : row.ownerDocument.getElementById(labelledBy);
    const text = [tip?.textContent ?? '', control?.getAttribute('aria-label') ?? ''].join(' ');
    const state = sidebarReviewerState(text, control?.querySelector('svg.octicon') ?? null);
    if (state === null) continue;
    const appMark = app === undefined ? null : appAvatarForLogin(`${app}[bot]`);
    out.push({ login, avatarSrc: srcOfImage(row.querySelector('img')) ?? appMark ?? avatarSrcForLogin(login), state, bot: app !== undefined || /\[bot\]$/i.test(login) });
  }
  return out;
}

/** A check row as the page shows it: the run, plus what GitHub draws beside its name. */
export interface CrawledCheckRun extends RawCheckRun {
  /** The picture of the App that reported the check. */
  readonly avatarUrl?: string;
  /** The colour GitHub lays behind that picture, as written on the page. */
  readonly avatarBackground?: string;
  /** GitHub marks the check Required. Only its merge box says so, never the commit's status partial. */
  readonly required?: true;
}

/**
 * The merge box's check rows as check runs, read from each row's state
 * glyph (GitHub's octicon names its state) and name, wherever the rows are
 * (the merge box, or the panel's CI slot on loan). Commit statuses count
 * too: Devin reports through one, with no "Successful in" text, and its
 * verdict is the glyph. The Action reads these from the API; the browser
 * has only the page.
 *
 * A check that is running has no octicon: its leading visual is Primer's
 * spinner (`CheckSpinner`), so the state is read from the leading visual
 * alone — the row's only octicon is then its ⋯ menu, which is no state.
 */
export function crawlCheckRuns(root: ParentNode = document, headSha = ''): readonly CrawledCheckRun[] {
  const out: CrawledCheckRun[] = [];
  const seen = new Set<string>();
  for (const row of root.querySelectorAll<HTMLElement>('li:has([class*="StatusCheckRow"]), .merge-status-item')) {
    const name = (row.querySelector('[class*="StatusCheckRow"] h4 a span, [class*="StatusCheckRow"] h4 a, .merge-status-item strong, .merge-status-item .text-emphasized')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (name === '') continue;
    const visual = row.querySelector('[class*="LeadingVisual"], .merge-status-icon') ?? row;
    const glyph = visual.querySelector('svg.octicon:not(.octicon-kebab-horizontal)');
    const state =
      glyph !== null
        ? checkStateOfGlyph(glyph.getAttribute('class') ?? '')
        : visual.querySelector('[data-component="Spinner"], [class*="CheckSpinner"], .anim-rotate') !== null
          ? { status: 'in_progress', conclusion: null }
          : null;
    if (state === null) continue;
    // Where the check's title (React) or "Details" (classic) leads, and GitHub's one-line description: a status an
    // external service posted links to that service, which the check reporters are known by.
    // By preference, not by position: a selector list answers with the first match in document order, and in a
    // classic row the App's avatar link (`/apps/cursor`) comes before "Details".
    const details =
      row.querySelector<HTMLAnchorElement>('[class*="StatusCheckRow"] h4 a[href], .merge-status-item a.status-actions[href]') ??
      row.querySelector<HTMLAnchorElement>('.merge-status-item a[href]:not([href^="#"]):not([href^="/apps/"]):not([href*="/apps/"])');
    // Two checks may share a name (two Apps, a status beside a check run): only the same row read twice is skipped.
    const identity = `${name}\n${details?.href ?? ''}\n${row.querySelector('img')?.getAttribute('src') ?? ''}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    const described = row.querySelector('[class*="titleDescription"], [class*="StatusCheckRow"] [class*="description" i], .merge-status-item .status-meta, .merge-status-item .text-small');
    // The commit's status partial (`/commit/<sha>/status-details`) writes the description as loose text beside the
    // name, in the same truncating cell: the cell's words minus the name's.
    const cell = described === null ? row.querySelector('.merge-status-item strong')?.parentElement ?? null : null;
    const nameText = (row.querySelector('.merge-status-item strong')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const description = (described !== null ? (described.textContent ?? '') : cell === null ? '' : (cell.textContent ?? '').replace(nameText, ''))
      .replace(/\s+/g, ' ')
      .trim();
    // A running check's description says when it started ("Started <relative-time>"); a finished one's does not.
    const startedAt = state.status === 'completed' ? null : (row.querySelector('[class*="titleDescription"] relative-time[datetime], .merge-status-item relative-time[datetime]')?.getAttribute('datetime') ?? null);
    out.push({
      name,
      status: state.status,
      conclusion: state.conclusion,
      sha: headSha,
      ...(details === null ? {} : { detailsUrl: details.href }),
      ...(description === '' ? {} : { description }),
      ...(startedAt === null ? {} : { startedAt }),
      ...checkRowLooks(row),
    });
  }
  return out;
}

/** What a check row shows beyond its state: the App's picture, the colour behind it, GitHub's "Required" label. */
function checkRowLooks(row: HTMLElement): Pick<CrawledCheckRun, 'avatarUrl' | 'avatarBackground' | 'required'> {
  const img = row.querySelector<HTMLImageElement>('.merge-status-item a[href*="/apps/"] img, img[data-testid="github-avatar"], img.avatar');
  const src = img?.getAttribute('src') ?? '';
  const background = img === null ? '' : img.style.backgroundColor || (img.closest<HTMLElement>('a[href*="/apps/"]')?.style.backgroundColor ?? '');
  const required = [...row.querySelectorAll('[class*="requiredLabel"], [class*="Label"]')].some((label) => (label.textContent ?? '').trim().toLowerCase() === 'required');
  return {
    ...(src === '' ? {} : { avatarUrl: src }),
    ...(background === '' ? {} : { avatarBackground: background }),
    ...(required ? { required: true } : {}),
  };
}

/** GitHub's octicon for a check row, as a run's status and conclusion; null for a glyph that is not a state. */
function checkStateOfGlyph(classes: string): { readonly status: string; readonly conclusion: string | null } | null {
  if (/octicon-check\b|octicon-check-circle/.test(classes)) return { status: 'completed', conclusion: 'success' };
  if (/octicon-x\b|octicon-x-circle/.test(classes)) return { status: 'completed', conclusion: 'failure' };
  if (/octicon-stop|octicon-circle-slash/.test(classes)) return { status: 'completed', conclusion: 'cancelled' };
  if (/octicon-skip/.test(classes)) return { status: 'completed', conclusion: 'skipped' };
  if (/octicon-alert/.test(classes)) return { status: 'completed', conclusion: 'action_required' };
  if (/octicon-square-fill|octicon-square\b/.test(classes)) return { status: 'completed', conclusion: 'neutral' };
  if (/octicon-dot|octicon-clock|octicon-hourglass|octicon-sync|octicon-in-progress/.test(classes)) return { status: 'in_progress', conclusion: null };
  return null;
}
