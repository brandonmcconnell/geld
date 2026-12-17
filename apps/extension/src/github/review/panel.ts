/**
 * The review panel grows out of the bottom of the pull request description:
 * same border, the description's bottom corners squared off, the panel's
 * top ones too. Inside, it borrows the merge box's checks list — a heading
 * per group ("2 open items ⌄"), then one line per item: status icon,
 * poster avatar, bold title, muted detail, and on the right view / reply /
 * a ⋯ menu. Rows are an accordion (one open at a time); the open row's
 * slot shows the slim quick view (quick-view.ts). The Geld summary comment
 * itself is hidden — its content is this.
 */

import type { DigestView } from '@geld/core';
import type { BotVerdictRecord, CommentLane, DiffLine, DiffRow, GeldPrMeta, Preview, RawCheckRun, Report, ReportPart, ReviewItem } from '@geld/review';
import { botAppAvatar, botById, CHECK_PREVIEW_HOST, previewHostById, reportsHealth } from '@geld/review';
import type { AgentNote } from './agent-notes';
import type { Deployment, DeploymentEntry, DeploymentState, PreviewLinks } from './deployments';
import { deploymentHref, deploymentMark, environmentLabel } from './deployments';
import { noteTone } from './note-tone';
import { botTitle, isOpenStatus, itemThreads, resolveBotId, threadCounts } from '@geld/review';
import { createElement, OWN_UI_ATTRIBUTE, svgFromString } from '../dom';
import { reactSettled } from '../react-hydration';
import type { RevisionMarker } from './crawler';
import { ICON_ALERT, ICON_CHECK, ICON_CHECK_CIRCLE_FILL, ICON_EYE, ICON_FILE_DIFF, ICON_GEAR, ICON_CHEVRON_DOWN, ICON_CHEVRON_RIGHT, ICON_CIRCLE, ICON_COMMENT, ICON_COMMENT_DISCUSSION, ICON_COPY, ICON_CROSS_REFERENCE, ICON_DOT_FILL, ICON_EXCLAMATION_CIRCLE_FILL, ICON_GIT_COMMIT, ICON_GIT_MERGE, ICON_GIT_PULL_REQUEST, ICON_GIT_PULL_REQUEST_CLOSED, ICON_HISTORY, ICON_IN_PROGRESS, ICON_KEBAB_HORIZONTAL, ICON_LINK_EXTERNAL, ICON_LIST_FILTER, ICON_NOTE, ICON_PAPER_AIRPLANE, ICON_REPO_PUSH, ICON_REPORT, ICON_ROCKET, ICON_SKIP, ICON_SPARKLE_FILL, ICON_SPINNER, ICON_X, ICON_TRIANGLE_DOWN, ICON_WORKFLOW, ICON_X_CIRCLE_FILL, ICON_BROWSER, ICON_EYE_CLOSED, ICON_BLOCKED } from '../ui/icons';
import { authorLabels, botDetail, botHealth, checkStateOfRun, checksHealth, checksRowTone, checksSummary, checksTotal, pushRowTone, EMPTY_CHECKS, isCurrent, reviewsHealth, reviewsLabel, splitItems, statusBadge, verdictLabel } from './panel-model';
import type { CheckCounts, CheckState, Health, InstalledBot, RequiredReviews, Tone } from './panel-model';
import type { SuggestedFix } from '@geld/review';
import type { AiState } from './ai';
import { NO_KEY_REASON } from '../../lib/ai-key';
import type { SyntaxPiece } from './snippet-syntax';
import { highlightLines, snippetLanguage } from './snippet-syntax';
import type { AiStep } from '../../lib/local-state';
import type { BotRequestState } from './bot-requests';
import { requestDetail, requestSentence } from './bot-requests';
import { formatSyncAge } from '../../ui/sync-age';
import type { Closure, ClosureKind, EventHeadline } from './fold';
import { headlineText } from './fold';
import { ATTR_TELEPORTED, reclaimOrphans, restoreAll, teleportedNodes } from './teleport';
import { overviewColumnGap, overviewDescription } from './overview-page';
import { ATTR_NOTE, ATTR_REPORT, ATTR_WHO, rehostHoverCard } from './hovercard';
import type { ReviewerCandidate } from './reviewers';
import type { HiddenPerson } from './hidden-people';
import type { BlockedBy } from '../blocked-list';
import { shapeMark } from './mark-shape';
import { brandMark, syncNewBrandMarks, watchBrandScale, watchBrandSelection } from './brand';
import { inlineText } from './inline-text';
import { fitPathInto } from './path-fit';
import { splitOverlapping } from './apply-suggestion';
import { relativeTimeElement } from './time';
import { DIGEST_VIEW_OPTIONS, digestViewLabel, viewChoice, viewLabel } from './digest-view';
import { takeViewFocus } from './view-focus';
import { helpTip } from './help-tip';
import type { MissingTool } from '../../lib/feedback';

export const PANEL_CLASS = 'geld-review';
export const ATTR_PANEL = 'data-geld-review-panel';
/** On the description card the panel is attached to (squares its bottom corners). */
export const ATTR_ATTACHED = 'data-geld-attached';
/** Geld's own list of the head's checks, which stands in a CI row until GitHub's list is on the page to lend. */
export const ATTR_CHECK_RUNS = 'data-geld-check-runs';
/** On the panel: it grows out of the Overview's description box, across the gap its column leaves between boxes. */
const ATTR_OVERVIEW = 'data-geld-overview';
const ATTR_SIG = 'data-geld-review-sig';
export const ATTR_SLOT = 'data-geld-slot';
/** On every row and slot under a group heading: the group it belongs to, so folding the group is an attribute flip (`syncPanelGroups`). */
const ATTR_IN_GROUP = 'data-geld-in-group';
/**
 * On a time cell: the anchor whose `relative-time` it repeats, so the cells
 * can be refreshed on their own when the clocks tick (`refreshReviewTimes`)
 * without a crawl or a render.
 */
export const ATTR_TIME_FOR = 'data-geld-time-for';
/** On an edited comment's time: the anchor whose edit log the clock refresh reads again (`refreshEditTimes`). */
export const ATTR_EDITED_FOR = 'data-geld-edited-for';

/**
 * A row of pills that gives way in two steps when the row is short of room
 * (`fit-chips.ts`): first every pill's name (the mark says who), then its
 * detail (the light says how it went). The bots row and the reports row;
 * the previews row keeps its names, which are the deployments' and say what
 * the mark cannot.
 */
export const ATTR_FIT = 'data-geld-fit';

/** The Geld row, which sets its buttons to their marks alone (`icons`) when its contents would otherwise wrap (`fit-chips.ts`). */
export const ATTR_FIT_TOOLS = 'data-geld-fit-tools';

/** The mounted panel's render signature (what `mountPanel` compared last), or '' without a panel: for the harness's scope check. */
export function panelSignature(): string {
  return document.querySelector(`[${ATTR_SIG}]`)?.getAttribute(ATTR_SIG) ?? '';
}

/** A row's time cell for `anchor`, or null when the page shows no time for it. */
function timeCell(model: PanelModel, anchor: string): HTMLElement | null {
  return commentTime(model, anchor, model.timeFor(anchor));
}

/**
 * A comment's time in a row: for an edited one the edit's, live, else the page's words, which the time refresh keeps
 * current. The clock that says when it was first posted is the opened comment's byline's alone (`editedMark`).
 */
function commentTime(model: PanelModel, anchor: string, text: string): HTMLElement | null {
  const edited = model.editedFor(anchor);
  if (edited !== null) return createElement('span', { class: `${PANEL_CLASS}__time`, [ATTR_EDITED_FOR]: anchor }, [relativeTimeElement(edited.editedAt, `${PANEL_CLASS}__time-text`)]);
  return text === '' ? null : createElement('span', { class: `${PANEL_CLASS}__time`, [ATTR_TIME_FOR]: anchor }, [text]);
}

export type GroupId = 'open' | 'done' | 'hidden' | 'activity' | 'pushes';

export interface FoldRow {
  readonly key: string;
  readonly label: string;
  /** Comments section (bot comments, review requests) or the activity section (commits, mentions, events). */
  readonly section: 'comments' | 'activity';
  readonly count: number;
  readonly avatarSrc: string | null;
  /** Login of the one account whose comments the fold holds, when it is one account's. */
  readonly author: string | null;
  readonly firstAnchor: string | null;
  /** When the fold holds one comment: its time, as the page shows it. */
  readonly time: string;
  /** The id whose clock `time` was read from (the headline event's, else the first node's), so the cell can follow the clock's ticks. */
  readonly timeAnchor: string | null;
  /** The moment the row's time stands for (ISO), when known: shown as a live relative time, and the activity rows' order. */
  readonly at?: string;
  /** The timeline events' state change (fold.ts `EventHeadline`): the row reads "merged into main" with who did it. */
  readonly headline?: EventHeadline;
  /** A state change paired with its comment (fold.ts `Closure`): the row reads "X closed this" with the comment's first line. */
  readonly closure?: Closure;
  /** The Mentions row: what the description mentions, so an edit that swaps one link for another redraws its open view. */
  readonly refs?: readonly string[];
}


export interface Avatar {
  readonly src: string;
  readonly bot: boolean;
  /** The account's login (`cursor[bot]` for an App); '' when the page did not say. */
  readonly login: string;
}

/**
 * A review round: everything the bots (and reviewers) posted between two
 * pushes — their run summaries and the threads they opened. The reader
 * works round by round; a round is done when every thread in it is.
 */
export interface Batch {
  readonly key: string;
  /** 1-based, in timeline order. */
  readonly index: number;
  readonly avatars: readonly Avatar[];
  /** Who posted: bot names, then people. */
  readonly names: readonly string[];
  readonly items: readonly ReviewItem[];
  /** Run summaries and other top-level comments in the round, as lines for its list. */
  readonly comments: readonly ReviewEntry[];
  /** People's verdicts and top-level comments that landed in the round. */
  readonly reviews: readonly ReviewEntry[];
  /** The commit rows and force-push events of the push(es) that opened the round, in timeline order; empty for content before any push. */
  readonly commits: readonly HTMLElement[];
  /** How many commits the round's commit rows stand for (an Overview row can hold several). */
  readonly commitCount: number;
  /** How many of `commits` are force-push events. */
  readonly forcePushes: number;
  /** CI as GitHub draws it beside the round's last commit; null when the page shows none. */
  readonly ciGlyph: 'success' | 'failure' | 'pending' | null;
  /** Who committed in the push, as GitHub draws them beside the commits (its `avatar-user` class decides the shape). */
  readonly committers: readonly Avatar[];
  /** Preview deployments announced in the round. */
  readonly previews: readonly Preview[];
  readonly time: string;
  readonly firstAnchor: string | null;
}

/**
 * Row key of a round, from what identifies it on the page rather than from
 * its position: the timeline streams in for seconds after the panel first
 * renders, and a "Load more" that brings commit rows between existing
 * content renumbers every round after them. A positional key then named a
 * different round, and the one the reader had open closed under them.
 */
export function batchKey(id: string): string {
  return `batch:${id}`;
}

/** `awaiting`: a reviewer GitHub is still waiting on (the sidebar's "Awaiting requested review from X"); a line with nothing to open. */
export type ReviewEntryState = 'approved' | 'changes_requested' | 'commented' | 'dismissed' | 'thread' | 'comment' | 'awaiting';

/** One line under the Reviews row: a review verdict, a review thread, a person's top-level comment or a pending request. */
export interface ReviewEntry {
  readonly anchor: string;
  readonly author: string;
  readonly avatarSrc: string | null;
  readonly state: ReviewEntryState;
  /** The comment's first line; empty for a bare verdict. */
  readonly preview: string;
  readonly time: string;
  /** Whether there is a comment to open under the line. */
  readonly hasBody: boolean;
  /** A review thread: GitHub can resolve it. */
  readonly done: boolean;
  /** Replies in the thread beyond the first comment. */
  readonly replies: number;
  /** The emoji the signed-in user reacted with, when they did. */
  readonly myReaction: string | null;
  /** What kind of comment Jev judged this to be, when it was asked. */
  readonly lane?: CommentLane;
  /** A review thread posted as part of a person's review: that review's anchor. The line is listed under it. */
  readonly parent?: string;
  /** A review verdict's threads, or a bot run summary's findings in its round. The line counts them; each is a row of its own in the round. */
  readonly threads?: readonly ReviewThreadRef[];
}

/** One of a review's threads, for the count on its line. */
export interface ReviewThreadRef {
  readonly anchor: string;
  readonly done: boolean;
}

/**
 * One line under the Review bots row: a bot's latest word on the pull
 * request — its newest run summary (a comment or a review body), with the
 * threads that run opened. A bot that wrote no summary (threads only, or
 * nothing yet) has a line with no comment to open; with threads it points at
 * the first.
 */
export interface BotLine {
  readonly bot: BotVerdictRecord;
  /** The summary's anchor; null when the bot has posted no summary on the page. */
  readonly anchor: string | null;
  readonly author: string;
  readonly avatarSrc: string | null;
  /** The summary's first line; '' without one. */
  readonly preview: string;
  readonly time: string;
  /** The threads of the run the summary reports on, each a row in its round. */
  readonly threads: readonly ReviewThreadRef[];
}

/** A check row's avatar: GitHub rounds a user's or an OAuth App's, squares a GitHub App's or an organisation's. */
export interface CheckAvatar {
  readonly src: string;
  readonly round: boolean;
}

/** A verdict line made from the sidebar before the timeline showed the review (`sidebar:<login>`): a fact with no row behind it yet. */
export function isProvisional(entry: ReviewEntry): boolean {
  return entry.anchor.startsWith('sidebar:');
}

/** A person's verdict on the changes (not a thread, a plain comment or a pending request). */
export function isVerdict(entry: ReviewEntry): boolean {
  return entry.state === 'approved' || entry.state === 'changes_requested' || entry.state === 'commented' || entry.state === 'dismissed';
}

/**
 * Whether the line opens: only on a comment of its own, as a one-bubble
 * chat. A verdict without words is a line with a glyph and, when it came
 * with threads, a count of them: the threads are rows of their own in the
 * same round, so nothing here repeats them.
 */
export function entryOpens(entry: ReviewEntry): boolean {
  return entry.hasBody;
}

/** The reviewers on the Reviews row's heading, one group per state, in the order the groups are shown. */
export type ReviewerGroupState = 'approved' | 'changes_requested' | 'commented' | 'awaiting';

export interface ReviewerGroup {
  readonly state: ReviewerGroupState;
  readonly reviewers: readonly Avatar[];
}

/** What the sidebar's Reviewers block says of one reviewer (crawler.ts's `SidebarReviewer`, as the heading needs it). */
export interface SidebarVerdict {
  readonly login: string;
  readonly avatarSrc: string | null;
  readonly state: ReviewerGroupState | 'dismissed';
  readonly bot: boolean;
}

/**
 * Each reviewer once, by their latest verdict: a later comment-only review
 * does not withdraw an approval or a request for changes (as GitHub counts
 * them), a re-request puts them back among the awaited. People's top-level
 * comments are not reviews and stay off the heading. The sidebar's word on a
 * reviewer is final — it is GitHub's own latest-per-reviewer, there from the
 * first paint, while the timeline's reviews are still being fetched — and
 * the timeline only adds reviewers the sidebar does not list.
 */
export function reviewerGroups(entries: readonly ReviewEntry[], sidebar: readonly SidebarVerdict[] = []): readonly ReviewerGroup[] {
  const statuses = reviewerStatuses(entries, sidebar);
  const order: readonly Exclude<ReviewerGroupState, 'awaiting'>[] = ['approved', 'changes_requested', 'commented'];
  const groups: ReviewerGroup[] = order.flatMap((state) => {
    const reviewers = statuses.filter((status) => status.verdict === state).map((status) => status.avatar);
    return reviewers.length === 0 ? [] : [{ state, reviewers }];
  });
  const awaited = statuses.filter((status) => status.awaiting).map((status) => status.avatar);
  if (awaited.length > 0) groups.push({ state: 'awaiting', reviewers: awaited });
  return groups;
}

/** One person's standing with the pull request: the verdict they gave, if any, and whether GitHub awaits them. */
export interface ReviewerStatus {
  readonly login: string;
  readonly avatar: Avatar;
  readonly verdict: Exclude<ReviewerGroupState, 'awaiting'> | null;
  readonly awaiting: boolean;
  /** The timeline's anchor for the verdict, when the page has it (a sidebar-only verdict has none yet). */
  readonly anchor: string | null;
}

/**
 * Every person once, in the order they first appear (the sidebar's first):
 * the verdict they gave and whether they are awaited. A pending request is a
 * fact beside any verdict, not instead of it — a reviewer who approved and
 * was asked again still counts as approving (GitHub's merge box: "1
 * approval, 1 pending review") while the sidebar names only the request, so
 * the timeline supplies their verdict. The sidebar's stated verdict is final;
 * a comment-only review sets no verdict aside; GitHub's dismissal leaves none.
 */
export function reviewerStatuses(entries: readonly ReviewEntry[], sidebar: readonly SidebarVerdict[] = []): readonly ReviewerStatus[] {
  const byLogin = new Map<string, { login: string; avatar: Avatar; verdict: Exclude<ReviewerGroupState, 'awaiting'> | null; awaiting: boolean; anchor: string | null; settled: boolean }>();
  const slot = (login: string, avatarSrc: string | null): NonNullable<ReturnType<typeof byLogin.get>> => {
    const key = login.toLowerCase();
    let record = byLogin.get(key);
    if (record === undefined) {
      record = { login, avatar: { src: avatarSrc ?? '', bot: false, login }, verdict: null, awaiting: false, anchor: null, settled: false };
      byLogin.set(key, record);
    } else if (record.avatar.src === '' && avatarSrc !== null && avatarSrc !== '') {
      record.avatar = { ...record.avatar, src: avatarSrc };
    }
    return record;
  };
  for (const reviewer of sidebar) {
    if (reviewer.bot) continue;
    const record = slot(reviewer.login, reviewer.avatarSrc);
    if (reviewer.state === 'awaiting') {
      record.awaiting = true;
      continue;
    }
    record.settled = true;
    if (reviewer.state !== 'dismissed') record.verdict = reviewer.state;
  }
  for (const entry of entries) {
    if (entry.state === 'thread' || entry.state === 'comment' || entry.state === 'dismissed') continue;
    const record = slot(entry.author, entry.avatarSrc);
    if (entry.state === 'awaiting') {
      record.awaiting = true;
      continue;
    }
    if (record.settled) {
      // The sidebar said the verdict; the timeline still names where it is, its latest review of that verdict.
      if (record.verdict === entry.state && !isProvisionalAnchor(entry.anchor)) record.anchor = entry.anchor;
      continue;
    }
    if (entry.state === 'commented' && record.verdict !== null && record.verdict !== 'commented') continue;
    record.verdict = entry.state;
    record.anchor = isProvisionalAnchor(entry.anchor) ? null : entry.anchor;
  }
  return [...byLogin.values()].map(({ login, avatar, verdict, awaiting, anchor }) => ({ login, avatar, verdict, awaiting, anchor }));
}

/** A line made from the sidebar alone (overview.ts `sidebarEntry`) carries no timeline anchor. */
function isProvisionalAnchor(anchor: string): boolean {
  return anchor.startsWith('sidebar:') || anchor.startsWith('awaiting:');
}

export interface PanelModel {
  readonly meta: GeldPrMeta;
  readonly freshness: 'fresh' | 'stale' | 'partial' | 'local';
  readonly truncated: boolean;
  /** GitHub's "New changes since you last viewed" marker, when the timeline has one: the summary strip links to that diff. */
  readonly sinceLastVisit: RevisionMarker | null;
  /** `item:<id>` or `fold:<key>`; at most one row is open. */
  readonly openKey: string | null;
  readonly collapsedGroups: ReadonlySet<GroupId>;
  readonly fullTimeline: boolean;
  readonly compacting: boolean;
  readonly nudge: boolean;
  readonly viewingAnchor: string | null;
  readonly folds: readonly FoldRow[];
  readonly batches: readonly Batch[];
  readonly requestable: readonly InstalledBot[];
  /** Bots that reported after the latest push, so on this commit; null when the page shows no push to tell by. */
  readonly ranSincePush: ReadonlySet<string> | null;
  /** The Review bots row's list: each bot's latest run summary, in the chips' order. */
  readonly botLines: readonly BotLine[];
  /** What agents and review bots wrote into the description, now and in its history (`agent-notes.ts`). */
  readonly agentNotes: readonly AgentNote[];
  /** The description's history is still being read for the Agent notes row. */
  readonly agentNotesReading: boolean;
  /** Bot run summaries (verdict comments) an open item can link to, by bot id. */
  readonly summaryAnchorFor: (botId: string) => string | null;
  /** What this bot's chip opens: its own source, or — while it runs (its source is then the shared trigger line) — its latest real summary, else nothing. */
  readonly botOpenAnchor: (bot: BotVerdictRecord) => string | null;
  /** The page's icon for a bot (from its `/apps/` link or comments). */
  readonly botIconFor: (botId: string) => string | null;
  /** CI checks as the merge box reports them; null when the page has no checks section. */
  readonly checks: CheckCounts | null;
  /** Whether a failing check is one GitHub marks Required; null when the list does not say. */
  readonly requiredFailing: boolean | null;
  /** GitHub's "1 workflow awaiting approval" while its merge box offers the reader "Approve workflows to run"; null otherwise. */
  readonly workflowApproval: string | null;
  /** Preview deployments: the latest per project, and the ones they superseded. */
  readonly previews: { readonly latest: readonly Preview[]; readonly archived: readonly Preview[] };
  /** Reporter bots' reports (test failures, coverage): the latest per reporter, the earlier ones left in their rounds. */
  readonly reports: { readonly latest: readonly Report[]; readonly archived: readonly Report[] };
  /** Whether the archived previews are unfolded inside the Previews row. */
  readonly archivedPreviewsOpen: boolean;
  /** GitHub's deployment events, one entry per environment, with what the host's comment adds. */
  readonly deployments: readonly DeploymentEntry[];
  /** Where a preview's pill goes and the last good build while its latest deployment is not one (`previewLinks`). */
  readonly previewLinks: (entry: Preview) => PreviewLinks;
  /** The pull request's author: a deployment they made goes unnamed, anyone else's says who. */
  readonly prAuthor: string | null;
  /** How the main list is arranged (`reviewGrouping`). */
  readonly grouping: 'type' | 'batch';
  /** How pull requests look (`digestViewOf`): the View menu's current choice. */
  readonly view: DigestView;
  /** The reader has not chosen a view yet: the intro under the Geld row offers the three. */
  readonly intro: boolean;
  /** Rounds whose commit rows are unfolded (batch grouping). */
  readonly openCommits: ReadonlySet<string>;
  /** Rounds whose Previews line is unfolded into the per-preview list. */
  readonly openPreviews: ReadonlySet<string>;
  /** Where the in-browser AI stands for this pull request: the control in the Geld row and its notices. */
  readonly ai: AiState;
  /** What the AI triage proposes and who it can hand the rest to, once it has run; null before. */
  readonly triage: TriageView | null;
  /** The avatar GitHub shows beside the check named `name` in the merge box (the service's mark) and its shape, or null. */
  readonly checkAvatarFor: (reporterId: string, name: string) => CheckAvatar | null;
  /** The page's avatar for the bot that posted the comment at `anchor` (the host's mark). */
  readonly avatarForAnchor: (anchor: string) => string | null;
  /** GitHub's own status ring from the merge box, cloned, when it has one. */
  readonly checksRing: SVGElement | null;
  readonly reviews: RequiredReviews | null;
  /** Review verdicts, threads and people's comments, in timeline order, for the Reviews row's list. */
  readonly comments: readonly ReviewEntry[];
  /** The Reviews row's heading: each reviewer once, by latest verdict, the sidebar's word first (`reviewerGroups`). */
  readonly reviewerGroups: readonly ReviewerGroup[];
  /** Each person's standing, for the Reviews row's request menu (`reviewerStatuses`). */
  readonly reviewerStatuses: readonly ReviewerStatus[];
  /** Whether the page lets the reader ask for reviews (GitHub's own form is there). */
  readonly canRequestReviewers: boolean;
  /** Whether GitHub's merge box offers its review actions here (dismiss, re-request): an open pull request the reader can act on. */
  readonly canDismissReviews: boolean;
  /**
   * The timeline is still being read (fragments on their way, a "Load more"
   * still to press): the heading is complete — it comes from the sidebar —
   * but the lines and the comment count are not yet, and the row says so.
   */
  readonly ingesting: boolean;
  /** How far Geld's own reading of the timeline has got, 0 to 1, for the bar along the digest's top; null when not reading. */
  readonly progress: number | null;
  /** Anchor of the comment open inside the Reviews row's list (one level of nesting). */
  readonly openSubKey: string | null;
  /** Threads (by first-comment anchor) whose frame shows the comment they came from. */
  readonly openSources: ReadonlySet<string>;
  /** Fixes asked for from a chat, `key:state:scope`, so the open chat's Fix control is drawn again as one lands. */
  readonly chatFixes: readonly string[];
  /** Bumps when a looked-up issue/PR title lands, so the mentions view is rebuilt with it. */
  readonly refsVersion: number;
  /** Bumps when a comment's edit history or an old revision lands, so an open chat's pinned source is rebuilt with it. */
  readonly editsVersion: number;
  /** A review bot is still running: the re-run control spins. */
  readonly running: boolean;
  /** Reviews asked for that the bot has not yet shown a sign of taking (`botRequestStates`): the pill spins, then warns. */
  readonly botRequests: ReadonlyMap<string, BotRequestState>;
  /** Avatars (up to two) for a row, read from the source comments on the page. */
  readonly avatarsFor: (item: ReviewItem) => readonly Avatar[];
  /** Timeline nodes hidden by compaction (for the "show full timeline" row). */
  readonly hiddenCount: number;
  /** Item ids (and `tldr`) the model is working on: those rows shimmer. */
  readonly aiPending: ReadonlySet<string>;
  /** The suggested fix to show for an item under the user's preference, if any. */
  readonly fixFor: (item: ReviewItem) => SuggestedFix | null;
  /** The signed-in user's reaction on the comment at `anchor`, read from the page. */
  readonly myReactionFor: (anchor: string) => string | null;
  /** The comment's time as the page shows it ("yesterday"). */
  readonly timeFor: (anchor: string) => string;
  /** When the comment was last edited and first posted, and its edit-history log; null when it was never edited. */
  readonly editedFor: (anchor: string) => { readonly editedAt: string; readonly postedAt: string | null; readonly log: string } | null;
  /** Whether GitHub offers Resolve for this item's thread (else the ⋯ menu says "Mark done"). */
  readonly resolvable: (item: ReviewItem) => boolean;
  /** People and bots left out of the digest (hidden on GitHub, or on the reader's list), for the hidden people menu. */
  readonly hiddenPeople: readonly HiddenPerson[];
  /** Who has blocked a person: a blocked person whose content GitHub still shows wears a badge on their picture. */
  readonly blockedBy: (login: string) => BlockedBy;
  /** Everyone blocked, lowercased and sorted, so a block list landing redraws the badges. */
  readonly blockedKey: string;
}

export interface PanelHandlers {
  readonly onToggle: (key: string) => void;
  readonly onToggleGroup: (group: GroupId) => void;
  readonly onStatus: (itemId: string, done: boolean) => void;
  readonly onReply: (itemId: string) => void;
  /** GitHub's own "Quote reply" on the item's first comment. */
  readonly onQuoteReply: (itemId: string) => void;
  readonly onCopy: () => void;
  readonly onCopyLink: (anchor: string) => void;
  readonly onCopyItem: (itemId: string) => void;
  readonly onCopyFix: (itemId: string) => void;
  readonly onFullTimeline: () => void;
  /** Post the trigger comment of each bot, in order. */
  readonly onRequest: (botIds: readonly string[]) => void;
  /** A menu the panel holds rebuilds for (Request a review, an edit history) closed: a rebuild may be waiting. */
  readonly onRequestMenuClosed: () => void;
  /** Everyone who can be asked to review, as GitHub's own menu lists them (fetched when the people menu first needs it). */
  readonly loadReviewerCandidates: () => Promise<readonly ReviewerCandidate[] | null>;
  /** Ask these people (user ids) and teams (team ids) to review; someone who reviewed is asked again. Resolves false when GitHub refused. */
  readonly onRequestReviewers: (userIds: readonly number[], teamIds: readonly number[]) => Promise<boolean>;
  /** Open GitHub's dismiss dialog for `login`'s review. */
  readonly onDismissReview: (login: string) => void;
  /** Ask `login` to review again. */
  readonly onReRequestReview: (login: string) => void;
  /** Show the comment at `anchor` where the reader is: inside compact view when it is folded there, else in the timeline. */
  readonly onOpenAnchor: (anchor: string) => void;
  /** Leave compact view for the full timeline and jump to `anchor` there. */
  readonly onShowInTimeline: (anchor: string) => void;
  /** Show or hide again a hidden person's content in the digest, for this visit. */
  readonly onPeek: (login: string) => void;
  /** Undo the hide itself, after the reader confirms: GitHub's own Unhide, or the line on the reader's list. */
  /** `from` is the menu section clicked: GitHub's own Unhide, or the line on the reader's hidden list in Geld. */
  readonly onUnhide: (login: string, from: 'github' | 'list') => void;
  /** Open where a section of hidden people is managed: GitHub's Blocked users pages, or Geld's settings. */
  readonly onManageHidden: (section: 'org' | 'personal' | 'list') => void;
  /** Open or close a comment inside the Reviews row's list. */
  readonly onToggleSub: (anchor: string) => void;
  /** Show every way an agent's note in the description has read (`id` is the tool's). */
  readonly onNoteHistory: (id: string) => void;
  /** A note's pill: the Agent notes row opens to that note's line (or closes it when it is the one open). */
  readonly onOpenNote: (id: string) => void;
  /** Unfold or fold the archived previews. */
  readonly onToggleArchivedPreviews: () => void;
  /** Unfold or fold a round's commit rows (batch grouping). */
  readonly onToggleCommits: (batchKey: string) => void;
  readonly onTogglePreviews: (batchKey: string) => void;
  /** Open the Reports row to the report at `anchor` (its comment opens under its line); the pill of the report already open closes it. */
  readonly onOpenReport: (anchor: string) => void;
  /** Change how the list is grouped (persisted as the `reviewGrouping` setting). */
  readonly onGrouping: (grouping: 'type' | 'batch') => void;
  /** Choose how pull requests look (the intro or the View menu); the current view answers the intro as it is. */
  readonly onView: (view: DigestView) => void;
  /** Open the Flow diagram of the changed files. */
  readonly onFlow: () => void;
  /** Open or close the chat sidebar; the button is where focus returns when it closes. */
  readonly onChat: (from: HTMLElement) => void;
  /** The pointer or focus reached the Chat button: its view can start loading. */
  readonly onChatIntent: () => void;
  /** Open Geld's settings: the toolbar popup where the browser allows it, else the options page. */
  readonly onSettings: () => void;
  /** Resolve/unresolve the thread holding `anchor` (GitHub's own button). */
  readonly onResolveAnchor: (anchor: string, done: boolean) => void;
  /** Open the row holding `anchor` and GitHub's reaction picker for its first comment. */
  readonly onReact: (anchor: string) => void;
  /** Press GitHub's own "Approve workflows to run". */
  readonly onApproveWorkflows: () => void;
  /** Run the model for this pull request now (the AI control). */
  readonly onRunAi: () => void;
  /** Geld's settings at the AI gateway key, for a run that found none on this device. */
  readonly onOpenAiSettings: () => void;
  /** Forget this device's run: the repository's Action writes the digest with AI now. */
  readonly onClearAi: () => void;
  /** Show or hide the triage card (the AI control, once nothing new is left to triage). */
  readonly onToggleTriage: () => void;
  readonly onToggleSuggestion: (key: string) => void;
  /** Commit the fix to the pull request's branch, and with `resolve` resolve every thread it answers. */
  /** Commit the fix, resolving its threads unless the reader or the repository opts out (`TriageView.resolves`). */
  readonly onApplySuggestion: (key: string) => void;
  /** Several fixes in one commit, as GitHub's batched suggestions. */
  readonly onApplyAll: (keys: readonly string[]) => void;
  readonly onDiscardAll: (keys: readonly string[]) => void;
  readonly onDiscardSuggestion: (key: string) => void;
  /** Resolves whether the path reached the clipboard. */
  readonly onCopyPath: (path: string) => Promise<boolean>;
  /**
   * Hand a finding (by its thread's key) on: `comment` posts what starts the agent `id`, `open` opens it in the open
   * target `id` (`OPEN_TARGETS`), `copy` copies the task for any other.
   */
  readonly onHandOff: (id: string, how: HandOff, key: string) => void;
  /** "Request a bot" / "Request an agent": the feedback page, its draft asking Geld to support another review bot or coding agent. */
  readonly onMissingTool: (tool: MissingTool) => void;
}

export type HandOff = 'comment' | 'open' | 'copy';

/** A fix the triage proposed, as its row shows it. */
export interface TriageSuggestionView {
  /** The first comment's anchor of the thread the fix is for. */
  readonly key: string;
  readonly title: string;
  readonly path: string;
  readonly start: number;
  readonly end: number;
  readonly summary: string;
  /** `fix`: a change to its thread's lines that can be applied. `agent`: no fix fits there, so it is for an agent. */
  readonly kind: 'fix' | 'agent';
  readonly diff: readonly DiffRow[];
  /** Who reported it, every thread the fix answers counted. */
  readonly reporters: readonly string[];
  readonly threads: number;
  readonly state: 'open' | 'applied';
  /** Written for the head commit: a fix for an earlier one may no longer fit its lines. */
  readonly current: boolean;
  /** Why it is not current: a commit since, or a comment in its threads it has not read. */
  readonly behind: 'commit' | 'comments' | null;
  /** `fix`: being applied. `writing`: being written afresh from a chat, so it cannot be applied until that lands. */
  readonly busy: 'fix' | 'writing' | null;
  readonly error: string | null;
  /** Who wrote the comment a finding outside its threads came from, when it is one (`StoredSuggestion.origin`). */
  readonly from: string | null;
  /** Sent to an agent by the check before drafting, which judged the fix needs more than its thread's lines. */
  readonly routed: boolean;
}

export interface TriageAgent {
  readonly id: string;
  readonly name: string;
  /** What starts it in a comment on the pull request; null for an agent started from its own app only (T3 Code). */
  readonly command: string | null;
  readonly iconSrc: string | null;
  readonly note: string | null;
  /** For an agent no comment starts (T3 Code): the open target its one action follows. */
  readonly opens: string | null;
  /** The pull request's links show its author used it. */
  readonly used: boolean;
  /** Likely to answer here (`agentLikely`): the menus list it before the rest, which wait behind "Other agents". */
  readonly likely: boolean;
}

/** One way to open a finding as a draft: a service's web app or its app, a line of its own in the menu. */
export interface TriageOpenTarget {
  readonly id: string;
  readonly service: string;
  readonly variant: 'web' | 'app';
  readonly iconSrc: string | null;
  readonly likely: boolean;
  /** Its link cannot carry the task, so the task is copied to paste there (Cursor on the web). */
  readonly copiesTask: boolean;
}

export interface TriageView {
  readonly suggestions: readonly TriageSuggestionView[];
  /** Every web app and app a finding opens in, in the registry's order. */
  readonly openTargets: readonly TriageOpenTarget[];
  /** Every agent, the recommended one first. */
  readonly agents: readonly TriageAgent[];
  readonly recommended: { readonly id: string; readonly reason: 'preferred' | 'used' } | null;
  readonly openKey: string | null;
  readonly collapsed: boolean;
  /** The fixes are still being written. */
  readonly writing: boolean;
  /** What the last hand-off did, said once under the card ("Posted @cursor"), and the finding to offer copying again after a failed copy. */
  readonly handedOff: { readonly text: string; readonly copyAgain: string | null } | null;
  /** Apply resolves the threads it answers: the `resolveOnFix` setting, and no `review.resolveOnFix: false` from the repository. */
  readonly resolves: boolean;
  /** The repository's config is still being read, so whether Apply resolves is not known yet: Apply waits. */
  readonly policyPending: boolean;
}

export function itemKey(id: string): string {
  return `item:${id}`;
}

export function foldKey(key: string): string {
  return `fold:${key}`;
}

/** Row key for the CI checks row; its slot shows GitHub's own checks section. */
export const CHECKS_KEY = 'checks';
/** Row key for the Reviews row; its slot lists people's comments. */
export const REVIEWS_KEY = 'reviews';
/** Row key for the Previews row; its slot lists every preview deployment. */
export const PREVIEWS_KEY = 'previews';
/** Row key for the Deployments row; its slot lists each environment's latest deployment. */
export const DEPLOYMENTS_KEY = 'deployments';
/** Row key for the Reports row; its slot lists the reporter bots' latest reports, each opening in place. */
export const REPORTS_KEY = 'reports';
/** Row key for the Review bots row; its slot lists each bot's latest run summary, each opening in place. */
export const BOTS_KEY = 'bots';
/** The Agent notes row: what agents and review bots wrote into the description. */
export const AGENT_NOTES_KEY = 'agent-notes';
/** The Reports row's label, long and short. */
export const REPORTS_LABEL: readonly [string, string] = ['Reports', 'Reports'];
const NUDGE_CLASS = 'geld-review-nudge';

function icon(markup: string): SVGElement {
  return svgFromString(markup);
}

/**
 * The panel is rebuilt as the page streams in, and a freshly mounted spinner
 * would start its turn from the top - the reader sees the CI spinner jump
 * back. Pinning every spin animation's start to the document timeline's
 * origin puts each mount at the phase one continuous spinner would be at,
 * whenever the browser gets to its first frame.
 *
 * `getAnimations` brings style and layout up to date, so it is asked in the
 * next animation frame, before the frame's own style and layout, which then
 * have nothing left to do. Asked on the apply path, it forced a whole-page
 * layout on every pass while GitHub was still rendering the page.
 */
export function syncSpinners(root: Element): void {
  spinnerRoots.add(root);
  if (spinnerFrame !== 0) return;
  spinnerFrame = requestAnimationFrame(() => {
    spinnerFrame = 0;
    const roots = [...spinnerRoots];
    spinnerRoots.clear();
    // GitHub's own spinners in the check rows on loan too: a Primer spinner starts at a fixed negative delay, so one
    // remounted on every status poll showed the same frame each time and read as frozen. Pinned to the document
    // timeline, a remount continues the turn where the last one left off.
    for (const spinner of roots.flatMap((each) => (each.isConnected ? [...each.querySelectorAll(SPINNERS)] : []))) {
      for (const animation of spinner.getAnimations()) animation.startTime = 0;
    }
  });
}

const SPINNERS = '.octicon-in-progress, .geld-spinner, [class*="Spinner-SpinnerAnimation"]';
const spinnerRoots = new Set<Element>();
let spinnerFrame = 0;

function iconButton(markup: string, label: string, extra: Readonly<Record<string, string>> = {}): HTMLButtonElement {
  return createElement('button', { type: 'button', class: `${PANEL_CLASS}__icon`, 'aria-label': label, title: label, ...extra }, [icon(markup)]);
}

/**
 * The panel is rebuilt on every change, so the control the user just used
 * is a new element. Each focusable control carries a stable key; after a
 * rebuild focus returns to the same key (without scrolling). Besides being
 * right for keyboard users, the focused element is the browser's preferred
 * scroll anchor, which keeps the row under the pointer put while the
 * content that opened under it settles.
 */
const ATTR_FOCUS = 'data-geld-focus';
/** The chat sidebar is built and kept working but offered nowhere until it is ready to show. */
const CHAT_BUTTON_SHOWN = false;
/** Marks the span in an open row that receives the comment's header. */
export const ATTR_HEAD_SLOT = 'data-geld-head-slot';
/** Marks the span in the open CI row that receives GitHub's checks-settings gear. */
export const ATTR_GEAR_SLOT = 'data-geld-gear-slot';
/** Marks the span in a row that receives the comment's own reaction trigger and ⋯ menu, open or closed. */
export const ATTR_CTL_SLOT = 'data-geld-ctl';

/** Where GitHub's own per-comment controls (reaction trigger, ⋯) sit in a row, whether it is open or not. */
/** Where a comment's own ⋯ is worn once found. `held`: the square is kept while empty, so the time beside it does not move. */
function controlSlot(anchor: string, held = false): HTMLElement {
  return createElement('span', { class: `${PANEL_CLASS}__ctl-slot${held ? ` ${PANEL_CLASS}__ctl-slot--held` : ''}`, [ATTR_CTL_SLOT]: anchor });
}

function focusKeyOf(root: Element | null): string | null {
  if (root === null) return null;
  const active = document.activeElement;
  if (!(active instanceof Element) || !root.contains(active)) return null;
  return active.closest(`[${ATTR_FOCUS}]`)?.getAttribute(ATTR_FOCUS) ?? null;
}

function restoreFocus(root: Element, key: string | null): void {
  if (key === null) return;
  const target = root.querySelector<HTMLElement>(`[${ATTR_FOCUS}="${key}"]`);
  target?.focus({ preventScroll: true });
}


/**
 * A person's avatar carries GitHub's own hovercard attributes (its script
 * picks them up on any element, `img` included); a bot's carries Geld's
 * identity-card hook, since GitHub has no hovercard for Apps.
 */
export function whoAttributes(login: string, bot: boolean): Readonly<Record<string, string>> {
  if (login === '') return {};
  // Only an App (`…[bot]`) lacks GitHub's card; a bot-like person's account has one.
  if (bot && /\[bot\]$/i.test(login)) return { [ATTR_WHO]: login };
  return { 'data-hovercard-type': 'user', 'data-hovercard-url': `/users/${encodeURIComponent(login)}/hovercard` };
}

const NOT_BLOCKED: BlockedBy = { org: false, personal: false };

/** Who has blocked whom, as the panel being built knows it (`mountPanel` sets it from the model). */
let blockedOf: (login: string) => BlockedBy = () => NOT_BLOCKED;

/** The words for a block, as everywhere else Geld says it. */
export function blockedWords(by: BlockedBy): string {
  if (by.org && by.personal) return 'Blocked by you and this organization';
  return by.org ? 'Blocked by this organization' : 'Blocked by you';
}

/** A blocked person whose content GitHub still shows keeps their picture, with GitHub's blocked mark on its corner. */
function withBlockBadge(picture: HTMLElement, login: string): HTMLElement {
  const by = login === '' ? NOT_BLOCKED : blockedOf(login);
  if (!by.org && !by.personal) return picture;
  return createElement('span', { class: `${PANEL_CLASS}__blocked-avatar`, title: blockedWords(by) }, [picture, createElement('span', { class: `${PANEL_CLASS}__blocked-badge`, 'aria-hidden': 'true' }, [icon(ICON_BLOCKED)]), createElement('span', { class: 'geld-sr-only' }, [blockedWords(by)])]);
}

function avatarImg(entry: Avatar): HTMLElement {
  const img = createElement('img', { class: `${PANEL_CLASS}__avatar`, 'data-kind': entry.bot ? 'bot' : 'user', src: entry.src, alt: '', width: '20', height: '20', loading: 'lazy', ...whoAttributes(entry.login, entry.bot) });
  // A bot's mark takes the shape of its picture (`shapeMark`), a person's stays GitHub's circle.
  if (entry.bot) shapeMark(img, entry.src, false);
  return withBlockBadge(img, entry.login);
}

/** Bots and Apps are rounded squares on GitHub, people are circles; the same pictures the page shows. */
function avatarStack(avatars: readonly Avatar[], fallback: string, bot: boolean, max = 2): HTMLElement {
  const stack = createElement('span', { class: `${PANEL_CLASS}__avatars`, 'aria-hidden': 'true' });
  if (avatars.length === 0) {
    stack.append(createElement('span', { class: `${PANEL_CLASS}__avatar ${PANEL_CLASS}__avatar--letter`, 'data-kind': bot ? 'bot' : 'user' }, [fallback.charAt(0).toUpperCase() || '?']));
    return stack;
  }
  for (const entry of avatars.slice(0, max)) stack.append(avatarImg(entry));
  return stack;
}

/** The row's chevron. A real button so a click on it opens the row; `tabindex=-1` because the main button is the keyboard stop. */
function chevron(open: boolean, onToggle: () => void): HTMLElement {
  const button = createElement('button', { type: 'button', class: `${PANEL_CLASS}__chevron`, 'data-open': String(open), tabindex: '-1', 'aria-label': open ? 'Collapse' : 'Expand', 'aria-expanded': String(open) }, [icon(ICON_CHEVRON_DOWN)]);
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    onToggle();
  });
  return button;
}

/**
 * A pointer row's chevron points right: the row does not open here, it
 * takes the reader to the one place where its conversation opens (a thread
 * inside a push goes to its Needs attention row, a review in the Reviews
 * index to its round).
 */
function pointerChevron(onGo: () => void): HTMLElement {
  const button = createElement('button', { type: 'button', class: `${PANEL_CLASS}__chevron ${PANEL_CLASS}__chevron--pointer`, tabindex: '-1', 'aria-label': 'Open where it lives' }, [icon(ICON_CHEVRON_RIGHT)]);
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    onGo();
  });
  return button;
}


let approveIds = 0;
const APPROVE_RETRY_MS = 5000;

/** Why a fix waits on another triage, in the words its controls and notes use. */
function behindWords(fix: TriageSuggestionView): string {
  return fix.behind === 'commit' ? 'Written for an earlier commit. Triage again to check it against the new code.' : 'New comments in its thread since it was written. Triage again to read them.';
}

let tipIds = 0;

/**
 * An icon button named by GitHub's own tooltip (the page's `tool-tip`, which upgrades one made here), else by its
 * `title` on a page that has rendered no `tool-tip`: the content script's world cannot ask `customElements`.
 */
function withTip(button: HTMLElement, words: string): HTMLElement {
  if (document.querySelector('tool-tip') === null) {
    button.setAttribute('aria-label', words);
    button.title = words;
    return button;
  }
  tipIds += 1;
  const id = `geld-tip-${tipIds}`;
  button.id = id;
  button.setAttribute('aria-labelledby', `${id}-tip`);
  const tip = document.createElement('tool-tip');
  for (const [name, value] of Object.entries({ id: `${id}-tip`, for: id, popover: 'manual', 'data-direction': 's', 'data-type': 'label', class: 'sr-only position-absolute', role: 'tooltip' })) tip.setAttribute(name, value);
  tip.textContent = words;
  return createElement('span', { class: `${PANEL_CLASS}__tipped` }, [button, tip]);
}

/** A flashed tooltip's own words and the timer putting them back, so a second flash neither keeps nor restores its own. */
const flashes = new WeakMap<Element, { readonly words: string; readonly timer: number }>();

/** Say something in place of a tooltip's words for a moment ("Copied"), then put them back. */
function flashTip(tipped: HTMLElement, words: string): void {
  const tip = tipped.querySelector('tool-tip');
  const target = tip ?? tipped;
  const read = (): string => (tip === null ? tipped.title : (tip.textContent ?? ''));
  const write = (text: string): void => {
    if (tip === null) tipped.title = text;
    else tip.textContent = text;
  };
  const earlier = flashes.get(target);
  if (earlier !== undefined) window.clearTimeout(earlier.timer);
  const own = earlier?.words ?? read();
  write(words);
  const timer = window.setTimeout(() => {
    flashes.delete(target);
    if (target.isConnected) write(own);
  }, 1500);
  flashes.set(target, { words: own, timer });
}

/**
 * "Run" on the CI row: GitHub's "Approve workflows to run", whose section the
 * folded merge box hides. One click approves, as GitHub's button does, and
 * GitHub's own tooltip element carries the heading that section showed.
 */
function approveWorkflowsControl(label: string, onApprove: () => void): HTMLElement {
  approveIds += 1;
  const id = `geld-approve-workflows-${approveIds}`;
  const button = createElement('button', { type: 'button', id, class: `${PANEL_CLASS}__rerun ${PANEL_CLASS}__approve-run`, 'aria-label': 'Approve workflows to run', 'aria-describedby': `${id}-tip` }, [icon(ICON_ALERT), createElement('span', {}, ['Run'])]);
  const tip = document.createElement('tool-tip');
  for (const [name, value] of Object.entries({ id: `${id}-tip`, for: id, popover: 'manual', 'data-direction': 'n', 'data-type': 'description', class: 'sr-only position-absolute', role: 'tooltip' })) tip.setAttribute(name, value);
  tip.textContent = label;
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    if (button.disabled) return;
    button.disabled = true;
    onApprove();
    // An approval that went through takes GitHub's button away and the rebuilt panel drops this control; one that did
    // not leaves both, and the panel's signature unchanged, so the control is offered again here.
    window.setTimeout(() => {
      if (button.isConnected) button.disabled = false;
    }, APPROVE_RETRY_MS);
  });
  return createElement('span', { class: `${PANEL_CLASS}__approve-run-wrap` }, [button, tip]);
}

/** The check counts with their own state glyphs: "✕ 1 failing · ✓ 8 successful · ⊘ 3 skipped". */
function checksBreakdown(counts: CheckCounts): HTMLElement {
  const parts: ReadonlyArray<{ readonly count: number; readonly label: string; readonly state: string; readonly glyph: string }> = [
    { count: counts.failure, label: 'failing', state: 'failure', glyph: ICON_X_CIRCLE_FILL },
    { count: counts.queued, label: 'pending', state: 'queued', glyph: ICON_DOT_FILL },
    { count: counts.pending, label: 'in progress', state: 'pending', glyph: ICON_IN_PROGRESS },
    { count: counts.success, label: 'successful', state: 'success', glyph: ICON_CHECK_CIRCLE_FILL },
    { count: counts.skipped, label: 'skipped', state: 'skipped', glyph: ICON_SKIP },
    { count: counts.neutral, label: 'neutral', state: 'neutral', glyph: ICON_CIRCLE },
  ];
  const detail = createElement('span', { class: `${PANEL_CLASS}__detail ${PANEL_CLASS}__checks-breakdown` });
  for (const part of parts) {
    if (part.count === 0) continue;
    detail.append(createElement('span', { class: `${PANEL_CLASS}__check-part`, 'data-state': part.state }, [icon(part.glyph), String(part.count), createElement('span', { class: `${PANEL_CLASS}__check-label` }, [` ${part.label}`])]));
  }
  return detail;
}

function statusIcon(item: ReviewItem): SVGElement {
  if (!isOpenStatus(item.status)) return icon(ICON_CHECK_CIRCLE_FILL);
  if (item.status === 'needs-reply') return icon(ICON_DOT_FILL);
  return icon(ICON_CIRCLE);
}

interface MenuEntry {
  readonly label: string;
  readonly href?: string;
  readonly onSelect?: () => void;
}

let menusInstalled = false;

/** A click anywhere outside an open ⋯ / ⟳ menu closes it, like GitHub's own menus. */
function installMenuDismissal(): void {
  if (menusInstalled) return;
  menusInstalled = true;
  document.addEventListener(
    'mousedown',
    (event) => {
      for (const open of document.querySelectorAll<HTMLDetailsElement>(`.${PANEL_CLASS}__menu[open]`)) {
        if (!(event.target instanceof Node) || !open.contains(event.target)) open.removeAttribute('open');
      }
    },
    true,
  );
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    for (const open of document.querySelectorAll<HTMLDetailsElement>(`.${PANEL_CLASS}__menu[open]`)) open.removeAttribute('open');
  });
}

function menu(entries: readonly MenuEntry[], focusKey: string): HTMLElement {
  installMenuDismissal();
  const details = createElement('details', { class: `${PANEL_CLASS}__menu` });
  const summary = createElement('summary', { class: `${PANEL_CLASS}__icon`, 'aria-label': 'More actions', title: 'More actions', role: 'button', [ATTR_FOCUS]: `menu:${focusKey}` }, [icon(ICON_KEBAB_HORIZONTAL)]);
  summary.addEventListener('click', (event) => event.stopPropagation());
  const list = createElement('div', { class: `${PANEL_CLASS}__menu-list`, role: 'menu' });
  for (const entry of entries) {
    const node =
      entry.href !== undefined
        ? createElement('a', { class: `${PANEL_CLASS}__menu-item`, role: 'menuitem', href: entry.href }, [entry.label])
        : createElement('button', { type: 'button', class: `${PANEL_CLASS}__menu-item`, role: 'menuitem' }, [entry.label]);
    node.addEventListener('click', (event) => {
      event.stopPropagation();
      details.removeAttribute('open');
      entry.onSelect?.();
    });
    list.append(node);
  }
  details.append(summary, list);
  return details;
}

/**
 * `pointer`: the thread opens elsewhere (its Needs attention row, by push)
 * and this row only takes the reader there, so it wears a right-pointing
 * chevron and never a slot of its own.
 */
function itemRow(item: ReviewItem, model: PanelModel, handlers: PanelHandlers, nested = false, pointer = false): HTMLElement {
  const key = itemKey(item.id);
  const open = !pointer && (nested ? model.openSubKey === key : model.openKey === key);
  const done = !isOpenStatus(item.status);
  const first = item.sources[0];
  const bot = first?.bot !== undefined || /\[bot\]$/i.test(first?.author ?? '');

  const status = createElement(
    'button',
    { type: 'button', class: `${PANEL_CLASS}__status`, 'aria-label': done ? 'Reopen' : 'Mark done', title: done ? 'Reopen' : 'Mark done', 'aria-pressed': String(done), [ATTR_FOCUS]: `status:${key}` },
    [statusIcon(item)],
  );
  status.addEventListener('click', (event) => {
    event.stopPropagation();
    handlers.onStatus(item.id, !done);
  });

  const detailBits: string[] = [];
  if (item.path !== undefined) detailBits.push(item.line === undefined ? item.path : `${item.path}:${item.line}`);
  detailBits.push(authorLabels(item).join(', '));
  const threads = itemThreads(item);
  // A row merging threads on the same lines (two bots, or one bot twice) counts each, as the bots' chips do.
  if (threads.total > 1) detailBits.push(threads.open > 0 && threads.open < threads.total ? `${threads.total - threads.open} of ${threads.total} threads resolved` : `${threads.total} threads`);
  if (item.sources.length > 1) detailBits.push(`${item.sources.length} comments`);
  const pending = model.aiPending.has(item.id);
  // A pointer row's focus key differs from the canonical row's, so a reveal or a focus restore lands on the latter.
  const main = createElement('button', { type: 'button', class: `${PANEL_CLASS}__main`, ...(pointer ? {} : { 'aria-expanded': String(open) }), [ATTR_FOCUS]: pointer ? `main:ptr:${key}` : `main:${key}` }, [
    createElement('span', { class: `${PANEL_CLASS}__title`, ...(pending ? { 'data-pending': '', title: 'Geld is consolidating this item' } : {}) }, inlineText(item.title)),
    createElement('span', { class: `${PANEL_CLASS}__detail` }, [detailBits.join(' · ')]),
  ]);
  const anchorOfItem = first?.anchor ?? null;
  const toggle = (): void => {
    if (pointer) {
      if (anchorOfItem !== null) handlers.onOpenAnchor(anchorOfItem);
      return;
    }
    if (nested) handlers.onToggleSub(key);
    else handlers.onToggle(key);
  };
  mainClickToggles(main, toggle);

  const right = createElement('span', { class: `${PANEL_CLASS}__right` });
  if (item.rewritten) right.append(createElement('span', { class: `${PANEL_CLASS}__ai`, title: 'Title written by Geld from the sources' }, ['AI']));
  const badge = statusBadge(item.status);
  if (badge !== null) right.append(createElement('span', { class: `${PANEL_CLASS}__pill`, 'data-badge': item.status }, [badge]));
  if (first !== undefined) {
    const time = timeCell(model, first.anchor);
    if (time !== null) right.append(time);
  }
  const entries: MenuEntry[] = [];
  const resolvable = model.resolvable(item);
  entries.push({
    label: resolvable ? (done ? 'Unresolve conversation' : 'Resolve conversation') : done ? 'Reopen' : 'Mark done',
    onSelect: () => handlers.onStatus(item.id, !done),
  });
  entries.push({ label: 'Quote reply', onSelect: () => handlers.onQuoteReply(item.id) });
  entries.push({ label: 'Copy as Markdown', onSelect: () => handlers.onCopyItem(item.id) });
  if (model.fixFor(item) !== null) entries.push({ label: 'Copy suggested fix', onSelect: () => handlers.onCopyFix(item.id) });
  if (first !== undefined) {
    const anchor = first.anchor;
    entries.push({ label: 'Show in timeline', onSelect: () => handlers.onShowInTimeline(anchor) });
    entries.push({ label: 'Copy link', onSelect: () => handlers.onCopyLink(anchor) });
  }
  right.append(menu(entries, key), pointer ? pointerChevron(toggle) : chevron(open, toggle));

  const row = createElement(
    'li',
    { class: `${PANEL_CLASS}__row`, 'data-geld-item': item.id, 'data-state': done ? 'done' : item.status, 'data-severity': item.severity, ...(done ? { 'data-tone': 'good' } : {}), ...(pointer ? { 'data-pointer': '' } : {}) },
    [status, avatarStack(model.avatarsFor(item), first?.author ?? '', bot), main, right],
  );
  rowClickToggles(row, toggle);
  if (open) row.setAttribute('data-open', '');
  if (model.viewingAnchor !== null && item.sources.some((source) => source.anchor === model.viewingAnchor)) row.setAttribute('data-viewing', '');
  return row;
}

/** Rows oldest first by the moment each shows, as the rounds read; a row with no known moment keeps its place after them. */
export function inTimeOrder(folds: readonly FoldRow[]): readonly FoldRow[] {
  const moment = (fold: FoldRow): number => {
    const at = fold.at === undefined ? Number.NaN : Date.parse(fold.at);
    return Number.isNaN(at) ? Number.POSITIVE_INFINITY : at;
  };
  return folds
    .map((fold, index) => ({ fold, index, at: moment(fold) }))
    .sort((a, b) => (a.at === b.at ? a.index - b.index : a.at - b.at))
    .map((entry) => entry.fold);
}

function foldRowEl(fold: FoldRow, model: PanelModel, handlers: PanelHandlers): HTMLElement {
  const key = foldKey(fold.key);
  const open = model.openKey === key;
  // A state change reads as a line: who, then the first words of the comment they left with it. The glyph on the
  // left says what they did (closed, merged, reopened), so the words "closed this" are for screen readers alone,
  // where the button's name would otherwise be a login and a quote. The timeline events row reads its state change
  // in words (who merged, into what), the count beside it.
  const headline = fold.headline;
  const asLine = fold.closure !== undefined || headline !== undefined;
  const mainChildren: Node[] =
    fold.closure !== undefined
      ? [
          createElement('span', { class: `${PANEL_CLASS}__name`, ...whoAttributes(fold.author ?? '', /\[bot\]$/i.test(fold.author ?? '')) }, [fold.author ?? '']),
          createElement('span', { class: 'geld-sr-only' }, [` ${fold.closure.kind} this `]),
          ...(fold.closure.preview === '' ? [] : [createElement('span', { class: `${PANEL_CLASS}__preview` }, inlineText(fold.closure.preview))]),
        ]
      : headline !== undefined
        ? [
            ...(headline.actor === '' ? [] : [createElement('span', { class: `${PANEL_CLASS}__name`, ...whoAttributes(headline.actor, /\[bot\]$/i.test(headline.actor)) }, [headline.actor])]),
            createElement('span', { class: `${PANEL_CLASS}__preview ${PANEL_CLASS}__preview--verdict` }, [headlineText(headline)]),
            createElement('span', { class: `${PANEL_CLASS}__preview ${PANEL_CLASS}__preview--count` }, [fold.label]),
          ]
        : [createElement('span', { class: `${PANEL_CLASS}__title ${PANEL_CLASS}__title--plain` }, [fold.label])];
  const main = createElement('button', { type: 'button', class: `${PANEL_CLASS}__main${asLine ? ` ${PANEL_CLASS}__main--entry` : ''}`, 'aria-expanded': String(open), [ATTR_FOCUS]: `main:${key}` }, mainChildren);
  const toggle = (): void => handlers.onToggle(key);
  mainClickToggles(main, toggle);
  const right = createElement('span', { class: `${PANEL_CLASS}__right` });
  if (fold.at !== undefined) right.append(createElement('span', { class: `${PANEL_CLASS}__time` }, [relativeTimeElement(fold.at, `${PANEL_CLASS}__time-text`)]));
  else if (fold.time !== '') right.append(createElement('span', { class: `${PANEL_CLASS}__time`, ...(fold.timeAnchor === null ? {} : { [ATTR_TIME_FOR]: fold.timeAnchor }) }, [fold.time]));
  if (fold.firstAnchor !== null) {
    const anchor = fold.firstAnchor;
    // A single comment (a closure's is one: the event beside it has no menu) wears GitHub's own ⋯ (Copy link,
    // Quote reply, Edit, Hide, Delete) with Show in timeline added; Geld's small menu stands in until it arrives,
    // and for groups.
    if ((fold.count === 1 || fold.closure !== undefined) && fold.avatarSrc !== null) right.append(controlSlot(anchor));
    right.append(menu([{ label: 'Show in timeline', onSelect: () => handlers.onShowInTimeline(anchor) }, { label: 'Copy link', onSelect: () => handlers.onCopyLink(anchor) }], key));
  } else {
    // Keeps the times of rows without a menu in line with those that have one.
    right.append(createElement('span', { class: `${PANEL_CLASS}__spacer`, 'aria-hidden': 'true' }));
  }
  right.append(chevron(open, toggle));
  // A state change wears the pull request's own state glyph in the state's colour (merged purple, closed red,
  // reopened green), as GitHub draws it.
  const state = fold.closure?.kind ?? headline?.kind ?? null;
  const glyph =
    state === null
      ? createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--muted`, 'aria-hidden': 'true' }, [icon(FOLD_GLYPH[fold.key] ?? ICON_COMMENT_DISCUSSION)])
      : createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--verdict`, 'data-pr-state': state, role: 'img', 'aria-label': STATE_LABEL[state] }, [icon(STATE_ICON[state])]);
  // Who: the closure's commenter, or the headline's actor; a person's picture is round and carries GitHub's hovercard.
  const who = headline === undefined ? { src: fold.avatarSrc, login: fold.author ?? '', bot: fold.closure === undefined } : { src: headline.avatarSrc, login: headline.actor, bot: false };
  const row = createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--fold${asLine ? ` ${PANEL_CLASS}__row--sub` : ''}`, 'data-geld-fold': fold.key, 'data-section': fold.section }, [
    glyph,
    ...(who.src === null ? [] : [avatarStack([{ src: who.src, bot: who.bot, login: who.login }], fold.label, who.bot)]),
    main,
    right,
  ]);
  if (open) row.setAttribute('data-open', '');
  rowClickToggles(row, toggle);
  return row;
}

const FOLD_GLYPH: Readonly<Record<string, string>> = { events: ICON_HISTORY, commits: ICON_GIT_COMMIT, mentions: ICON_CROSS_REFERENCE };
const STATE_ICON: Readonly<Record<ClosureKind, string>> = { merged: ICON_GIT_MERGE, closed: ICON_GIT_PULL_REQUEST_CLOSED, reopened: ICON_GIT_PULL_REQUEST };
const STATE_LABEL: Readonly<Record<ClosureKind, string>> = { merged: 'Merged', closed: 'Closed', reopened: 'Reopened' };

/** "Push 03 · 2 commits" — the round named by what opened it; numbers padded to the widest so the column lines up. */
function pushLabel(batch: Batch, total: number): string {
  if (batch.commits.length === 0) return 'Earlier';
  return `Push ${String(batch.index).padStart(String(total).length, '0')} · ${pushContents(batch)}`;
}

/** "2 commits", "force-push", or "2 commits · force-push" for a round that had both. */
function pushContents(batch: Batch): string {
  const forced = batch.forcePushes;
  const parts = [batch.commitCount > 0 ? plural(batch.commitCount, 'commit') : '', forced > 0 ? (forced === 1 ? 'force-push' : `${forced} force-pushes`) : ''];
  return parts.filter((part) => part !== '').join(' · ');
}

const CI_WORDS: Readonly<Record<'success' | 'failure' | 'pending', string>> = { success: 'checks passed', failure: 'checks failed', pending: 'checks running' };

function batchProgress(batch: Batch): { readonly done: number; readonly total: number } {
  const threads = threadCounts(batch.items);
  return { done: threads.total - threads.open, total: threads.total };
}

/** The meter from the Geld row — a bar that fills as threads resolve, then "d/t resolved" — shown only once there is something to measure. */
function progressMeter(done: number, total: number, noun: string): HTMLElement {
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  const progress = createElement('span', { class: `${PANEL_CLASS}__progress`, title: total === 0 ? `No ${noun}s yet` : `${done} of ${total} ${total === 1 ? noun : `${noun}s`} resolved` });
  if (total > 0) progress.append(createElement('span', { class: `${PANEL_CLASS}__meter`, 'aria-hidden': 'true' }, [createElement('i', { style: `width:${percent}%` })]));
  progress.append(total === 0 ? createElement('span', {}, [`No ${noun}s`]) : createElement('span', {}, [`${done}/${total} `, createElement('span', { class: `${PANEL_CLASS}__progress-word` }, ['resolved'])]));
  return progress;
}

/** A small pill with the comment glyph and a count, as the Reviews row wears. */
function countChip(count: number, label: string): HTMLElement {
  return createElement('span', { class: `${PANEL_CLASS}__count-chip`, title: label }, [icon(ICON_COMMENT_DISCUSSION), createElement('span', {}, [String(count)])]);
}

/**
 * GitHub's own in-progress mark (the spinning ring the CI breakdown uses),
 * small, after a row's content: what is shown is real, more is on its way.
 * Not a skeleton — the sidebar's verdicts are the page's from the start —
 * and not a bare spinner in the content's place either.
 */
function ingestingMark(label: string): HTMLElement {
  return createElement('span', { class: `${PANEL_CLASS}__ingesting`, role: 'img', 'aria-label': label, title: label }, [icon(ICON_IN_PROGRESS)]);
}

/**
 * A round's row: progress glyph, who posted (their avatars say it — no
 * names), "Round N", the meter for its threads, a chip with how many run
 * summaries it holds, when.
 */
function batchRow(batch: Batch, model: PanelModel, handlers: PanelHandlers): HTMLElement {
  const open = model.openKey === batch.key;
  const { done, total } = batchProgress(batch);
  const allDone = total > 0 && done === total;
  const lead =
    total === 0
      ? createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--muted`, 'aria-hidden': 'true' }, [icon(ICON_COMMENT_DISCUSSION)])
      : createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--progress`, role: 'img', 'aria-label': `${done} of ${total} threads resolved`, 'data-done': String(allDone) }, [icon(allDone ? ICON_CHECK_CIRCLE_FILL : ICON_CIRCLE)]);
  const byPush = model.grouping === 'batch';
  const mainChildren: Node[] = [createElement('span', { class: `${PANEL_CLASS}__title ${PANEL_CLASS}__title--plain` }, [byPush ? pushLabel(batch, model.batches.length) : `Round ${batch.index}`])];
  // By push the row reads left to right: who pushed, how CI ended, how the threads stand, how many comments, previews.
  if (byPush && batch.committers.length > 0) mainChildren.push(avatarStack(batch.committers, '', false, batch.committers.length));
  if (byPush && batch.ciGlyph !== null) {
    const ci: Readonly<Record<'success' | 'failure' | 'pending', readonly [string, string]>> = { success: [ICON_CHECK_CIRCLE_FILL, 'CI passed'], failure: [ICON_X_CIRCLE_FILL, 'CI failed'], pending: [ICON_IN_PROGRESS, 'CI running'] };
    const [glyph, label] = ci[batch.ciGlyph];
    mainChildren.push(createElement('span', { class: `${PANEL_CLASS}__health`, 'data-ci': batch.ciGlyph, role: 'img', 'aria-label': `${label} on this push's last commit`, title: `${label} on this push's last commit` }, [icon(glyph)]));
  }
  if (total > 0 && byPush && allDone) mainChildren.push(createElement('span', { class: `${PANEL_CLASS}__health`, 'data-health': 'good', role: 'img', 'aria-label': `${total} of ${total} threads resolved`, title: 'All threads resolved' }, [icon(ICON_CHECK_CIRCLE_FILL)]));
  else if (total > 0) mainChildren.push(progressMeter(done, total, 'thread'));
  const commentCount = batch.comments.length + batch.reviews.filter((entry) => entry.hasBody).length + batch.items.reduce((sum, item) => sum + item.sources.length, 0);
  if (commentCount > 0) mainChildren.push(countChip(commentCount, `${plural(commentCount, 'comment')} in this round`));
  // The push's one preview is its pill - a link to it, as on the Previews row. Several are counted instead, as the
  // hosts' marks and "N previews" set inline like the committers' avatars beside them: not a pill, since it is not
  // a link, and a click on it opens the push like the rest of the row.
  const [onlyPreview] = batch.previews;
  if (byPush && onlyPreview !== undefined && batch.previews.length === 1) {
    mainChildren.push(previewPill(onlyPreview, model));
  } else if (byPush && batch.previews.length > 1) {
    const hosts: string[] = [];
    for (const entry of batch.previews) {
      const src = model.avatarForAnchor(entry.anchor);
      if (src !== null && !hosts.includes(src)) hosts.push(src);
    }
    mainChildren.push(
      createElement('span', { class: `${PANEL_CLASS}__deploy-sum`, 'aria-hidden': 'true' }, [
        createElement('span', { class: `${PANEL_CLASS}__deploy-sum-hosts` }, hosts.slice(0, 3).map((src) => markImg(src, false))),
        createElement('span', { class: `${PANEL_CLASS}__deploy-sum-text` }, [plural(batch.previews.length, 'preview')]),
      ]),
    );
  }
  const main = createElement('button', { type: 'button', class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--batch`, 'aria-expanded': String(open), [ATTR_FOCUS]: `main:${batch.key}`, title: batch.names.join(', ') }, mainChildren);
  const toggle = (): void => handlers.onToggle(batch.key);
  mainClickToggles(main, toggle);
  const right = createElement('span', { class: `${PANEL_CLASS}__right` });
  if (batch.time !== '') right.append(createElement('span', { class: `${PANEL_CLASS}__time` }, [batch.time]));
  if (batch.firstAnchor !== null) {
    const anchor = batch.firstAnchor;
    right.append(menu([{ label: 'Show in timeline', onSelect: () => handlers.onShowInTimeline(anchor) }, { label: 'Copy link', onSelect: () => handlers.onCopyLink(anchor) }], batch.key));
  }
  right.append(chevron(open, toggle));
  // By push, one solid mark says "a push" and the row's facts follow; by type the round's progress glyph and posters lead.
  // A push is red while CI failed or a thread is open, green once CI passed (or, with no CI to read, once its threads
  // are all resolved) and nothing is open, and plain while CI is still running with nothing to resolve. A comment
  // that lands later and opens a thread turns a green push red again.
  const tone: Tone | null = byPush ? pushRowTone(batch.items.some((item) => isOpenStatus(item.status)), batch.ciGlyph, allDone) : allDone ? 'good' : null;
  const row = createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--batch`, 'data-geld-batch': batch.key, 'data-state': allDone ? 'done' : total === 0 ? 'none' : 'open', ...toneAttr(tone) }, [
    ...(byPush ? [createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--muted`, 'aria-hidden': 'true' }, [icon(ICON_REPO_PUSH)])] : [lead, avatarStack(batch.avatars, batch.names[0] ?? '', true, batch.avatars.length)]),
    main,
    right,
  ]);
  if (open) row.setAttribute('data-open', '');
  rowClickToggles(row, toggle);
  return row;
}

/**
 * An open round: people's reviews first, then its bot comments, then its
 * threads under two headings — unresolved first, resolved after — and (by
 * push) its commits, all as rows that open one at a time (`openSubKey`: a comment's anchor or an
 * item key). Returns the nested slot and what is open in it.
 */
export function renderBatchView(slot: HTMLElement, batch: Batch, model: PanelModel, handlers: PanelHandlers): { readonly nested: HTMLElement | null; readonly openItem: ReviewItem | null; readonly openComment: string | null; readonly commitsSlot: HTMLElement | null } {
  const list = createElement('ul', { class: `${PANEL_CLASS}__rows ${PANEL_CLASS}__rows--sub ${PANEL_CLASS}__rows--threads`, role: 'list' });
  let nested: HTMLElement | null = null;
  let openItem: ReviewItem | null = null;
  let openComment: string | null = null;
  let commitsSlot: HTMLElement | null = null;
  const byPush = model.grouping === 'batch';
  // The previews this round deployed (or failed to), as the Previews row has them: the pills on one line that
  // unfolds into a line per preview (status, picture, name, host and state, Open, Inspect, when). A host's comment
  // is its preview, never a bot comment line.
  if (batch.previews.length > 0) {
    const open = model.openPreviews.has(batch.key);
    const toggle = (): void => handlers.onTogglePreviews(batch.key);
    const main = createElement('button', { type: 'button', class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--status`, 'aria-expanded': String(open), [ATTR_FOCUS]: `previews:${batch.key}`, 'aria-label': plural(batch.previews.length, 'preview') }, [
      createElement('span', { class: `${PANEL_CLASS}__status-content ${PANEL_CLASS}__deploys` }, batch.previews.map((entry) => previewPill(entry, model))),
    ]);
    mainClickToggles(main, toggle);
    const health = previewHealth(batch.previews);
    const row = createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--sub ${PANEL_CLASS}__row--status ${PANEL_CLASS}__row--previews`, 'data-health': health }, [
      createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--muted`, 'aria-hidden': 'true' }, [icon(ICON_BROWSER)]),
      rowLabel('Previews', 'Previews'),
      main,
      createElement('span', { class: `${PANEL_CLASS}__right` }, [chevron(open, toggle)]),
    ]);
    if (open) row.setAttribute('data-open', '');
    rowClickToggles(row, toggle);
    list.append(row);
    if (open) for (const entry of batch.previews) list.append(previewLine(entry, model, null).row);
  }
  const section = (label: string, items: readonly ReviewItem[]): void => {
    if (items.length === 0) return;
    list.append(subhead(label, items.some((item) => isOpenStatus(item.status)) ? ICON_CIRCLE : ICON_CHECK_CIRCLE_FILL));
    for (const item of items) {
      // By push an open thread's one home is its Needs attention row; the push lists it and points there.
      const pointer = byPush && isOpenStatus(item.status);
      list.append(itemRow(item, model, handlers, true, pointer));
      if (!pointer && model.openSubKey === itemKey(item.id)) {
        const body = createElement('div', { class: `${PANEL_CLASS}__slot-body` });
        const notes = notesFor(item, model, handlers);
        list.append(createElement('li', { class: `${PANEL_CLASS}__slot ${PANEL_CLASS}__slot--sub` }, notes === null ? [body] : [notes, body]));
        nested = body;
        openItem = item;
      }
    }
  };
  // People's verdicts and remarks that landed in the round, in either grouping, first: a review is the verdict on
  // the round and the threads are its detail, so the reader sees "looks good, a few nits" before the nits. The
  // header counts them and shows their avatars (the Reviews row still lists every review across the PR).
  if (batch.reviews.length > 0) {
    // A person's verdict is a review; their top-level comment is a comment, and the heading says which it lists.
    const verdicts = batch.reviews.filter((entry) => entry.state !== 'comment').length;
    const remarks = batch.reviews.length - verdicts;
    const label = [verdicts > 0 ? plural(verdicts, 'review') : '', remarks > 0 ? plural(remarks, 'comment') : ''].filter((part) => part !== '').join(' · ');
    list.append(subhead(label, verdicts > 0 ? ICON_COMMENT_DISCUSSION : ICON_COMMENT));
    const entries = orderEntries(batch.reviews);
    const reserve = entries.some(entryOpens);
    for (const entry of entries) {
      const { row, open } = entryRow(entry, model, handlers, reserve);
      list.append(row);
      if (open) {
        const sub = nestedSlot();
        list.append(sub.item);
        nested = sub.body;
        openComment = entry.anchor;
      }
    }
  }
  if (batch.comments.length > 0) {
    // The round's bot comments (run summaries, deploy notes) before its threads, as lines that open one at a
    // time — right there, not behind another toggle: a round is already two clicks in. A run's summary says what
    // the threads below it are about, as a person's review does.
    list.append(subhead(plural(batch.comments.length, 'bot comment'), ICON_COMMENT));
    for (const entry of batch.comments) {
      const { row, open } = entryRow(entry, model, handlers);
      list.append(row);
      if (open) {
        const sub = nestedSlot();
        list.append(sub.item);
        nested = sub.body;
        openComment = entry.anchor;
      }
    }
  }
  const unresolved = batch.items.filter((item) => isOpenStatus(item.status));
  const resolved = batch.items.filter((item) => !isOpenStatus(item.status));
  section(plural(threadCounts(unresolved).open, 'unresolved thread'), unresolved);
  section(plural(threadCounts(resolved).total, 'resolved thread'), resolved);
  if (byPush && batch.commits.length > 0) {
    // The push itself, last: its commit rows unfold under a heading like the bot comments do.
    const open = model.openCommits.has(batch.key);
    const button = createElement('button', { type: 'button', class: `${PANEL_CLASS}__notes-btn ${PANEL_CLASS}__notes-btn--commits`, 'aria-expanded': String(open), [ATTR_FOCUS]: `commits:${batch.key}` }, [
      icon(batch.commitCount > 0 ? ICON_GIT_COMMIT : ICON_REPO_PUSH),
      // The push's CI state in words, next to what it applies to: the reason a push is red when nothing inside it says so.
      createElement('span', {}, [`${pushContents(batch)}${batch.ciGlyph === null ? '' : ` · ${CI_WORDS[batch.ciGlyph]}`}`]),
      icon(ICON_CHEVRON_DOWN),
    ]);
    button.addEventListener('click', () => handlers.onToggleCommits(batch.key));
    list.append(createElement('li', { class: `${PANEL_CLASS}__subhead ${PANEL_CLASS}__notes`, 'data-open': String(open) }, [button]));
    if (open) {
      commitsSlot = createElement('div', { class: `${PANEL_CLASS}__slot-body ${PANEL_CLASS}__commits-body` });
      list.append(createElement('li', { class: `${PANEL_CLASS}__slot ${PANEL_CLASS}__slot--sub`, 'data-kind': 'commits' }, [commitsSlot]));
    }
  }
  slot.replaceChildren(list);
  return { nested, openItem, openComment, commitsSlot };
}

/** A sub-list heading on the header grid: a glyph in the glyph column, the words where the headers' words start. */
function subhead(label: string, glyph: string): HTMLElement {
  return createElement('li', { class: `${PANEL_CLASS}__subhead` }, [createElement('span', { class: `${PANEL_CLASS}__subhead-glyph`, 'aria-hidden': 'true' }, [icon(glyph)]), createElement('span', {}, [label])]);
}

/** The slot under an open comment line: one comment, its header worn by the line above. */
function nestedSlot(): { readonly item: HTMLElement; readonly body: HTMLElement } {
  const body = createElement('div', { class: `${PANEL_CLASS}__slot-body` });
  return { item: createElement('li', { class: `${PANEL_CLASS}__slot ${PANEL_CLASS}__slot--sub`, 'data-solo': '' }, [body]), body };
}

/** Clicking anywhere in the row that is not a control (avatars, blank space) toggles it, like the title does. */
/**
 * A row's main button toggles it - except when the click was on a link it
 * holds (a preview pill, a bot chip): that click opens the link, and only
 * the link. Without this a preview pill opened the preview *and* flipped
 * the row, since the pill sits inside the button and its click bubbled up.
 */
function mainClickToggles(main: HTMLElement, toggle: () => void): void {
  main.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('a[href]') !== null) return;
    toggle();
  });
}

function rowClickToggles(row: HTMLElement, toggle: () => void): void {
  // The stylesheet gives the whole row the pointer: every part of it opens the row unless it is a control of its own.
  row.setAttribute('data-toggles', '');
  row.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest('button, a, details, summary, input, textarea, [contenteditable], [data-geld-ctl], [data-geld-gear-slot]') !== null) return;
    toggle();
  });
}

/** "2 hours ago", from the sync-age wording, for when the model last ran here. */
function ranAgo(iso: string): string {
  const age = formatSyncAge(Date.parse(iso));
  return age.compact === 'now' ? 'just now' : `${age.compact} ago`;
}

/**
 * The AI control in the Geld row: the sparkle beside where the model stands
 * for this pull request. "Triage with AI" before a run, "AI · 2 hrs ago" after
 * one (stale or failed runs say so in the notice below), the sparkle alone
 * while it runs and on narrow panels. Nothing when AI is switched off in the
 * settings, and nothing when the repository's Action already writes the digest
 * with AI: there is nothing for this device to add.
 */
function aiButton(state: AiState, handlers: PanelHandlers): HTMLElement | null {
  if (state.kind === 'off' || state.kind === 'app') return null;
  const label = state.kind === 'ready' || state.kind === 'needs-key' ? 'Triage with AI' : state.kind === 'nothing' ? 'Nothing to triage' : state.kind === 'running' ? 'AI is reading…' : `AI · ${ranAgo(state.ranAt)}`;
  const title =
    state.kind === 'ready'
      ? 'Ask the model what the open threads and the bots’ other findings need, with fixes to preview and apply. Kept on this device only.'
      : state.kind === 'needs-key'
        ? NO_KEY_REASON
      : state.kind === 'nothing'
        ? 'AI titles open review threads and summarizes what is still open. No review thread is open here and no bot reports findings outside one, so there is nothing to ask it.'
        : state.kind === 'running'
        ? 'The model is reading the open threads'
        : state.kind === 'stale'
          ? state.reason === 'commits'
            ? 'Commits landed since the model proposed its fixes here. Run it again to check them against the new code.'
            : state.reason === 'both'
              ? 'Commits and comments landed since the model last ran here. Run it again to check its fixes against them.'
              : 'Comments or threads arrived since the model last ran here. Run it again for the new ones.'
          : state.kind === 'failed'
            ? aiFailureText(state)
            : 'Nothing new to triage since it ran. Show or hide the triage.';
  // `aria-disabled` rather than `disabled` for nothing-to-triage: a disabled button gets no hover, and the title is the explanation.
  const button = createElement('button', { type: 'button', class: `${PANEL_CLASS}__icon ${PANEL_CLASS}__ai-btn`, 'data-state': state.kind, 'aria-label': `${label}. ${title}`, title, [ATTR_FOCUS]: 'ai', ...(state.kind === 'running' ? { 'aria-busy': 'true', disabled: '' } : state.kind === 'nothing' ? { 'aria-disabled': 'true' } : {}) }, [
    icon(ICON_SPARKLE_FILL),
    createElement('span', { class: `${PANEL_CLASS}__ai-label` }, [label]),
  ]);
  if (state.kind === 'current') button.addEventListener('click', () => handlers.onToggleTriage());
  else if (state.kind !== 'nothing') button.addEventListener('click', () => handlers.onRunAi());
  return button;
}

/**
 * A notice under the Geld row when the reader should decide something about
 * AI: new comments since it last ran here, a run that failed, or a repository
 * whose Action now writes the digest with AI while this device still holds its
 * own run. Copy uses no dashes or semicolons.
 */
function aiNotice(state: AiState, handlers: PanelHandlers): HTMLElement | null {
  if (state.kind === 'app' && state.hasLocal) {
    return aiNoticeRow('This repository now writes its digest with Geld AI through its GitHub Action. The digest you see is that one. Clear the run kept on this device to keep it that way.', 'Clear my local run', () => handlers.onClearAi(), 'accent');
  }
  return null;
}

/** A full-width row about AI with the one button that acts on it: the panel's notices and the triage's failed or stale run. */
function aiNoticeRow(text: string, action: string, onAction: () => void, tone: 'attention' | 'danger' | 'accent', focusKey?: string): HTMLElement {
  const button = createElement('button', { type: 'button', class: `${PANEL_CLASS}__ai-notice-btn`, ...(focusKey === undefined ? {} : { [ATTR_FOCUS]: focusKey }) }, [action]);
  button.addEventListener('click', onAction);
  return createElement('div', { class: `${PANEL_CLASS}__ai-notice`, 'data-tone': tone, role: 'status' }, [
    createElement('span', { class: `${PANEL_CLASS}__ai-notice-glyph`, 'aria-hidden': 'true' }, [icon(tone === 'danger' ? ICON_ALERT : ICON_SPARKLE_FILL)]),
    createElement('span', { class: `${PANEL_CLASS}__ai-notice-text` }, [text]),
    button,
  ]);
}

const FAILED_STEP: Readonly<Record<AiStep, string>> = {
  findings: 'title the findings',
  tldr: 'write the summary',
  fixes: 'propose fixes',
};

/** "Geld AI could not propose fixes just now. Completion failed (400): …" */
function aiFailureText(state: Extract<AiState, { readonly kind: 'failed' }>): string {
  return `Geld AI could not ${state.step === undefined ? 'get an answer' : FAILED_STEP[state.step]} ${ranAgo(state.ranAt)}. ${state.error}`;
}

/**
 * The AI triage, right under the Geld row it was asked for from: what the open threads need (the TL;DR), a line when
 * something new arrived since, then one row per fix it proposes, each opening to its diff with Discard and Apply, then
 * Discard all and Apply all under two or more, and the hand-off of what is left to a coding agent.
 */
function triageCard(model: PanelModel, handlers: PanelHandlers): HTMLElement | null {
  const state = model.ai;
  const triage = model.triage;
  const tldrPending = model.aiPending.has('tldr');
  const summary = model.meta.summary?.tldr ?? null;
  if (state.kind === 'off' || state.kind === 'ready' || state.kind === 'nothing') return null;
  if (state.kind === 'app') {
    if (summary === null) return null;
    return createElement('div', { class: `${PANEL_CLASS}__triage` }, [triageText(summary, false)]);
  }
  if (triage?.collapsed === true && state.kind === 'current') return null;
  const card = createElement('div', { class: `${PANEL_CLASS}__triage`, 'aria-label': 'Geld AI triage', role: 'region' });
  // Above whatever a run left: its fixes apply through GitHub with no key, so they stay.
  if (state.kind === 'needs-key') card.append(aiNoticeRow(NO_KEY_REASON, 'Add an API key', () => handlers.onOpenAiSettings(), 'danger', 'triage-add-key'));
  else if (state.kind === 'failed') card.append(aiNoticeRow(aiFailureText(state), 'Try again', () => handlers.onRunAi(), 'danger', 'triage-rerun'));
  else if (state.kind === 'stale') {
    const ago = ranAgo(state.ranAt);
    const text = state.reason === 'commits' ? `New commits since the triage ${ago}. Its fixes may no longer fit.` : state.reason === 'both' ? `New commits and comments since the triage ${ago}. Its fixes may no longer fit.` : `New comments or threads since the triage ${ago}.`;
    card.append(aiNoticeRow(text, 'Triage what is new', () => handlers.onRunAi(), 'attention', 'triage-rerun'));
  }
  if (summary !== null) card.append(triageText(summary, tldrPending));
  else if (tldrPending || state.kind === 'running')
    card.append(
      createElement('div', { class: `${PANEL_CLASS}__triage-head` }, [
        createElement('span', { class: `${PANEL_CLASS}__triage-glyph`, 'aria-hidden': 'true' }, [icon(ICON_SPARKLE_FILL)]),
        createElement('p', { class: `${PANEL_CLASS}__triage-text`, 'data-pending': '', 'aria-label': 'Writing the triage' }, [
          createElement('span', { class: `${PANEL_CLASS}__skeleton`, style: 'width: 78%' }),
          createElement('span', { class: `${PANEL_CLASS}__skeleton`, style: 'width: 52%' }),
        ]),
      ]),
    );
  if (triage !== null) {
    if (triage.suggestions.length > 0) {
      const list = createElement('ul', { class: `${PANEL_CLASS}__triage-fixes`, role: 'list', 'aria-label': 'Suggested fixes' });
      for (const fix of triage.suggestions) list.append(fixRow(fix, triage, handlers));
      card.append(list);
      const bulk = bulkActions(triage, handlers);
      if (bulk !== null) card.append(bulk);
    } else if (triage.writing) {
      card.append(createElement('p', { class: `${PANEL_CLASS}__triage-writing`, 'data-pending': '' }, ['Writing fixes for the open threads…']));
    }
    if (triage.handedOff !== null) {
      const status = createElement('p', { class: `${PANEL_CLASS}__triage-status`, role: 'status' }, [triage.handedOff.text]);
      const again = triage.handedOff.copyAgain;
      if (again !== null) {
        const button = createElement('button', { type: 'button', class: `${PANEL_CLASS}__triage-fix-link`, [ATTR_FOCUS]: 'triage-copy-again' }, ['Copy the task']);
        button.addEventListener('click', () => handlers.onHandOff('', 'copy', again));
        status.append(' ', button);
      }
      card.append(status);
    }
  }
  return card.children.length === 0 ? null : card;
}

/**
 * Under two or more open findings: Discard all and Apply all at the right, as an opened fix's own buttons stand.
 * Apply all takes every fix written for the head in one commit; Discard all takes every finding still listed.
 */
function bulkActions(triage: TriageView, handlers: PanelHandlers): HTMLElement | null {
  const open = triage.suggestions.filter((fix) => fix.state === 'open');
  if (open.length < 2) return null;
  const busy = open.some((fix) => fix.busy !== null);
  const applying = open.some((fix) => fix.busy === 'fix');
  const eligible = open.filter((fix) => fix.kind === 'fix' && fix.current && fix.busy === null);
  // Every eligible fix goes to the handler, which leaves the overlapping ones out and says why on their rows.
  const { batch, overlapping } = splitOverlapping(eligible);
  const ready = batch.map((fix) => fix.key);
  const discard = createElement('button', { type: 'button', class: 'btn btn-sm', title: `Discard all ${open.length} findings from the triage`, [ATTR_FOCUS]: 'fix-discard-all', ...(busy ? { disabled: '' } : {}) }, [icon(ICON_X), 'Discard all']);
  discard.addEventListener('click', () => handlers.onDiscardAll(open.map((fix) => fix.key)));
  const what = triage.resolves ? 'Post each fix as a suggestion, commit them together, and resolve their threads' : 'Post each fix as a suggestion and commit them together';
  const left = overlapping.length === 0 ? '' : `. ${overlapping.length === 1 ? 'One fix overlaps' : `${overlapping.length} fixes overlap`} another’s lines and waits for the next triage`;
  const title = triage.policyPending ? 'Reading the repository’s Geld config first' : ready.length === 0 ? 'No fix here fits the head commit. Triage again first.' : `${what} (${ready.length} ${ready.length === 1 ? 'fix' : 'fixes'})${left}`;
  const fixAll = createElement('button', { type: 'button', class: `btn btn-sm btn-primary ${PANEL_CLASS}__triage-apply-all`, title, [ATTR_FOCUS]: 'fix-all', ...(applying || ready.length === 0 || triage.policyPending ? { disabled: '' } : {}), ...(applying ? { 'aria-busy': 'true' } : {}) }, [
    applying ? 'Applying…' : 'Apply all',
    ...(ready.length > 0 && !applying ? [createElement('span', { class: `Counter ${PANEL_CLASS}__triage-count` }, [String(ready.length)])] : []),
  ]);
  fixAll.addEventListener('click', () => handlers.onApplyAll(eligible.map((fix) => fix.key)));
  return createElement('div', { class: `${PANEL_CLASS}__triage-fix-actions ${PANEL_CLASS}__triage-bulk` }, [discard, fixAll]);
}

function triageText(text: string, pending: boolean): HTMLElement {
  return createElement('div', { class: `${PANEL_CLASS}__triage-head` }, [
    createElement('span', { class: `${PANEL_CLASS}__triage-glyph`, 'aria-hidden': 'true' }, [icon(ICON_SPARKLE_FILL)]),
    createElement('p', { class: `${PANEL_CLASS}__triage-text`, ...(pending ? { 'data-pending': '' } : {}) }, [...inlineText(text)]),
  ]);
}

/**
 * One finding the triage read. A fix: its title, where it applies, how much it changes, then the X (Discard) and
 * "Apply" with its menu (copy the task, or hand the finding to an agent instead). A finding no fix fits: "Fix with"
 * the recommended agent and its menu. The row opens to the diff, or to what the triage says is needed.
 */
/** What an opened triage row says above and under its diff: the model's sentence, then why it is shaped as it is. */
export function fixWords(fix: TriageSuggestionView, resolves: boolean): { readonly summary: string; readonly notes: readonly string[] } {
  const isFix = fix.kind === 'fix';
  // A row the check sent to an agent had its lines read: only an unread thread lacks a sentence for that reason.
  const summary = fix.summary !== '' ? fix.summary : isFix || fix.routed ? '' : 'Geld could not read the lines this thread is on, so it proposed no fix here.';
  const notes: string[] = [];
  if (fix.threads > 1) notes.push(`One change for ${fix.threads} threads reporting the same problem (${fix.reporters.join(', ')}). ${resolves ? 'Apply resolves them all.' : 'It answers them all.'}`);
  if (isFix && !fix.current && fix.state !== 'applied') notes.push(behindWords(fix));
  if (!isFix) notes.push(fix.from !== null ? `${fix.from}’s comment asks for this outside its threads, so there is no thread to suggest a fix in. Hand it to an agent.` : fix.routed ? 'Geld’s check found that a proper fix likely changes more than the lines this thread is on, such as other code, other files or tests. So no suggestion was drafted. Hand it to an agent.' : 'A fix that fits the lines a thread is on can be applied as a suggestion. This one needs more than that, so hand it to an agent.');
  return { summary, notes };
}

function fixRow(fix: TriageSuggestionView, triage: TriageView, handlers: PanelHandlers): HTMLElement {
  const open = triage.openKey === fix.key;
  const applied = fix.state === 'applied';
  const isFix = fix.kind === 'fix';
  const added = fix.diff.filter((line) => line.kind === 'add').length;
  const removed = fix.diff.filter((line) => line.kind === 'del').length;
  const lines = fix.start === 0 ? '' : fix.start === fix.end ? `:${fix.start}` : `:${fix.start}–${fix.end}`;
  const where = createElement('span', { class: `${PANEL_CLASS}__triage-fix-where` });
  const lineText = createElement('span', { class: `${PANEL_CLASS}__triage-fix-lines` }, [lines]);
  const toggle = createElement('button', { type: 'button', class: `${PANEL_CLASS}__triage-fix-toggle`, 'aria-expanded': String(open), [ATTR_FOCUS]: `fix:${fix.key}` }, [
    createElement('span', { class: `${PANEL_CLASS}__triage-fix-glyph`, 'aria-hidden': 'true' }, [icon(applied ? ICON_CHECK_CIRCLE_FILL : isFix ? ICON_FILE_DIFF : ICON_ALERT)]),
    createElement('span', { class: `${PANEL_CLASS}__triage-fix-title` }, [...inlineText(fix.title)]),
  ]);
  toggle.addEventListener('click', () => handlers.onToggleSuggestion(fix.key));
  // The path and its copy button stand under the toggle, not in it: a button cannot hold another.
  const path = createElement('span', { class: `${PANEL_CLASS}__triage-fix-path` }, [where, lineText]);
  const place = createElement('div', { class: `${PANEL_CLASS}__triage-fix-place` }, [path]);
  if (fix.path === '' && fix.from !== null) {
    where.setAttribute('data-from', '');
    where.append(`From ${fix.from}’s comment`);
  }
  if (fix.path !== '') {
    const copy = createElement('button', { type: 'button', class: `${PANEL_CLASS}__icon ${PANEL_CLASS}__triage-fix-copy`, [ATTR_FOCUS]: `fix-copy:${fix.key}` }, [icon(ICON_COPY)]);
    const tipped = withTip(copy, 'Copy path');
    copy.addEventListener('click', () => {
      void handlers.onCopyPath(fix.path).then((copied) => flashTip(tipped, copied ? 'Copied' : 'Copy failed'));
    });
    path.append(tipped);
    fitPathInto(where, fix.path, path);
  }
  const status = applied
    ? createElement('span', { class: `${PANEL_CLASS}__triage-fix-state` }, ['Applied'])
    : isFix
      ? createElement('span', { class: `${PANEL_CLASS}__triage-fix-counts`, 'aria-label': `${added} added, ${removed} removed` }, [createElement('span', { 'data-kind': 'add' }, [`+${added}`]), createElement('span', { 'data-kind': 'del' }, [`−${removed}`])])
      : createElement('span', { class: `${PANEL_CLASS}__triage-fix-state`, 'data-kind': 'agent' }, ['Needs an agent']);
  // A fix that waits on another triage says so beside its counts, while its Apply is greyed out.
  const behind = isFix && !applied && !fix.current ? createElement('span', { class: `${PANEL_CLASS}__triage-fix-state`, 'data-kind': 'behind', title: behindWords(fix) }, ['Out of date']) : null;
  place.append(createElement('span', { class: `${PANEL_CLASS}__triage-fix-facts` }, behind === null ? [status] : [behind, status]));
  const head = createElement('div', { class: `${PANEL_CLASS}__triage-fix-row` }, [toggle]);
  for (const line of [head, place]) {
    line.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('button, a, details') !== null) return;
      handlers.onToggleSuggestion(fix.key);
    });
  }
  if (!applied) {
    const busy = fix.busy !== null;
    const dismiss = createElement('button', { type: 'button', class: `${PANEL_CLASS}__icon ${PANEL_CLASS}__triage-fix-discard`, [ATTR_FOCUS]: `fix-trash:${fix.key}`, ...(busy ? { disabled: '' } : {}) }, [icon(ICON_X)]);
    dismiss.addEventListener('click', () => handlers.onDiscardSuggestion(fix.key));
    head.append(withTip(dismiss, isFix ? 'Discard this fix' : 'Dismiss from the triage'), isFix ? applyControl(fix, triage, handlers) : agentControl(fix.key, triage, handlers));
  }
  const chevron = createElement('button', { type: 'button', class: `${PANEL_CLASS}__icon ${PANEL_CLASS}__chevron`, 'aria-label': open ? 'Close' : 'Open', 'aria-expanded': String(open), tabindex: '-1' }, [icon(ICON_CHEVRON_DOWN)]);
  chevron.addEventListener('click', () => handlers.onToggleSuggestion(fix.key));
  head.append(chevron);
  const row = createElement('li', { class: `${PANEL_CLASS}__triage-fix`, 'data-state': fix.state, 'data-kind': fix.kind, ...(open ? { 'data-open': '' } : {}) }, [head, place]);
  if (!open) return row;
  const body = createElement('div', { class: `${PANEL_CLASS}__triage-fix-body` });
  const words = fixWords(fix, triage.resolves);
  if (words.summary !== '') body.append(createElement('p', { class: `${PANEL_CLASS}__triage-fix-summary` }, [...inlineText(words.summary)]));
  if (isFix) body.append(diffTable(fix));
  for (const note of words.notes) body.append(createElement('p', { class: `${PANEL_CLASS}__triage-fix-note` }, [note]));
  if (isFix && !applied) {
    const busy = fix.busy !== null;
    const discard = createElement('button', { type: 'button', class: 'btn btn-sm', [ATTR_FOCUS]: `fix-discard:${fix.key}`, ...(busy ? { disabled: '' } : {}) }, [icon(ICON_X), 'Discard']);
    discard.addEventListener('click', () => handlers.onDiscardSuggestion(fix.key));
    const commit = createElement('button', { type: 'button', class: 'btn btn-sm btn-primary', title: fixWhy(fix, triage), [ATTR_FOCUS]: `fix-commit:${fix.key}`, ...(busy || !fix.current || triage.policyPending ? { disabled: '' } : {}), ...(fix.busy === 'fix' ? { 'aria-busy': 'true' } : {}) }, [fix.busy === 'fix' ? 'Applying…' : 'Apply']);
    commit.addEventListener('click', () => handlers.onApplySuggestion(fix.key));
    body.append(createElement('div', { class: `${PANEL_CLASS}__triage-fix-actions` }, [discard, commit]));
  }
  if (fix.error !== null) body.append(createElement('p', { class: `${PANEL_CLASS}__triage-fix-error`, role: 'alert' }, [fix.error]));
  row.append(body);
  return row;
}

/**
 * Each shown line's syntax pieces. Each side is read with its unchanged lines, the new file (unchanged and added) and
 * the old (unchanged and removed), so a comment or string an unchanged line opens colours both alike; unchanged lines
 * take the new side's colours, removed ones the old's. A gap row starts afresh: the lines it hides are not there.
 */
function diffSyntax(fix: TriageSuggestionView): ReadonlyMap<DiffLine, readonly SyntaxPiece[]> {
  const language = snippetLanguage(fix.path);
  const pieces = new Map<DiffLine, readonly SyntaxPiece[]>();
  if (language === null) return pieces;
  const blocks: DiffLine[][] = [[]];
  for (const row of fix.diff) {
    if (row.kind === 'gap') blocks.push([]);
    else blocks.at(-1)?.push(row);
  }
  const paint = (side: readonly DiffLine[], keep: (line: DiffLine) => boolean): void => {
    const painted = highlightLines(side.map((line) => line.text), language);
    side.forEach((line, index) => {
      const found = painted?.[index];
      if (found !== undefined && keep(line)) pieces.set(line, found);
    });
  };
  for (const block of blocks) {
    paint(block.filter((line) => line.kind !== 'del'), () => true);
    paint(block.filter((line) => line.kind !== 'add'), (line) => line.kind === 'del');
  }
  return pieces;
}

function diffTable(fix: TriageSuggestionView): HTMLElement {
  const table = createElement('table', { class: `${PANEL_CLASS}__diff`, 'aria-label': `Change to ${fix.path}` });
  const rows = createElement('tbody');
  const syntax = diffSyntax(fix);
  for (const line of fix.diff) {
    if (line.kind === 'gap') {
      rows.append(createElement('tr', { 'data-kind': 'gap' }, [createElement('td', { colspan: '4', class: `${PANEL_CLASS}__diff-gap` }, [`⋯ ${plural(line.hidden, 'unchanged line')}`])]));
      continue;
    }
    rows.append(
      createElement('tr', { 'data-kind': line.kind }, [
        createElement('td', { class: `${PANEL_CLASS}__diff-num` }, [line.before === undefined ? '' : String(line.before)]),
        createElement('td', { class: `${PANEL_CLASS}__diff-num` }, [line.after === undefined ? '' : String(line.after)]),
        createElement('td', { class: `${PANEL_CLASS}__diff-sign`, 'aria-hidden': 'true' }, [line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' ']),
        createElement('td', { class: `${PANEL_CLASS}__diff-code` }, codeCell(line, syntax.get(line))),
      ]),
    );
  }
  table.append(rows);
  return createElement('div', { class: `${PANEL_CLASS}__diff-wrap` }, [table]);
}

function codeCell(line: DiffLine, pieces: readonly SyntaxPiece[] | undefined): readonly (Node | string)[] {
  if (line.text === '') return [' '];
  if (pieces === undefined || pieces.length === 0) return [line.text];
  return pieces.map((piece) => (piece.scope === null ? piece.text : createElement('span', { 'data-syn': piece.scope }, [piece.text])));
}

function agentMark(agent: TriageAgent): HTMLElement {
  return agent.iconSrc === null ? createElement('span', { class: `${PANEL_CLASS}__bot-icon`, 'aria-hidden': 'true' }) : markImg(agent.iconSrc, false);
}

/** A split button: its main half, and a caret opening `entries` (built when opened, so a closed menu costs nothing). */
function splitButton(main: HTMLButtonElement, label: string, focusKey: string, fill: (list: HTMLElement, close: () => void) => void): HTMLElement {
  installMenuDismissal();
  const details = createElement('details', { class: `${PANEL_CLASS}__menu ${PANEL_CLASS}__split-menu` });
  const caret = createElement('summary', { class: `btn btn-sm ${PANEL_CLASS}__split-caret`, role: 'button', 'aria-label': label, title: label, [ATTR_FOCUS]: focusKey }, [icon(ICON_TRIANGLE_DOWN)]);
  caret.addEventListener('click', (event) => event.stopPropagation());
  const list = createElement('div', { class: `${PANEL_CLASS}__menu-list ${PANEL_CLASS}__split-list`, role: 'menu' });
  fill(list, () => details.removeAttribute('open'));
  // "Other agents" folds again when the menu closes, so the menu always opens on the likely agents.
  details.addEventListener('toggle', () => {
    if (!details.open) for (const more of list.querySelectorAll('details[open]')) more.removeAttribute('open');
  });
  details.append(caret, list);
  main.classList.add(`${PANEL_CLASS}__split-main`);
  return createElement('div', { class: `${PANEL_CLASS}__split` }, [main, details]);
}

/** A button that only opens its menu: the label with the dropdown caret inside it, the menu placed as a split button's. */
function menuButton(label: string, title: string, focusKey: string, fill: (list: HTMLElement, close: () => void) => void): HTMLElement {
  installMenuDismissal();
  const details = createElement('details', { class: `${PANEL_CLASS}__menu ${PANEL_CLASS}__split-menu` });
  const summary = createElement('summary', { class: `btn btn-sm ${PANEL_CLASS}__menu-button`, role: 'button', 'aria-haspopup': 'menu', title, [ATTR_FOCUS]: focusKey }, [createElement('span', { class: `${PANEL_CLASS}__split-label` }, [label]), icon(ICON_TRIANGLE_DOWN)]);
  summary.addEventListener('click', (event) => event.stopPropagation());
  const list = createElement('div', { class: `${PANEL_CLASS}__menu-list ${PANEL_CLASS}__split-list`, role: 'menu' });
  fill(list, () => details.removeAttribute('open'));
  details.addEventListener('toggle', () => {
    if (!details.open) for (const more of list.querySelectorAll('details[open]')) more.removeAttribute('open');
  });
  details.append(summary, list);
  return createElement('div', { class: `${PANEL_CLASS}__split` }, [details]);
}

function menuItem(content: readonly (Node | string)[], close: () => void, onSelect: () => void): HTMLElement {
  const node = createElement('button', { type: 'button', class: `${PANEL_CLASS}__menu-item ${PANEL_CLASS}__split-item`, role: 'menuitem' }, [...content]);
  node.addEventListener('click', (event) => {
    event.stopPropagation();
    close();
    onSelect();
  });
  return node;
}

const VARIANT_WORD: Readonly<Record<TriageOpenTarget['variant'], string>> = { web: 'Web', app: 'App' };

/**
 * For one finding, two sections under small sticky headings. "Fix in this pull request": "Fix with" each agent a comment on the pull
 * request starts. "Open in agent": "Open in" each service's web app or app, one line per way in, a pill saying which,
 * each with the service's mark. In both, what is likely here comes first (as the review bots' request menu puts the
 * bots it has a sign of first) and the rest wait behind a disclosure; with nothing likely, everything is listed.
 */
function agentItems(list: HTMLElement, key: string, triage: TriageView, handlers: PanelHandlers, close: () => void, skip: string | null): void {
  const section = (heading: string, items: readonly HTMLElement[], folded: readonly HTMLElement[], more: string): void => {
    if (items.length + folded.length === 0) return;
    list.append(createElement('div', { class: `${PANEL_CLASS}__split-heading`, role: 'presentation' }, [heading]));
    list.append(...items);
    if (folded.length === 0) return;
    const disclosure = createElement('details', { class: `${PANEL_CLASS}__request-more ${PANEL_CLASS}__split-more` });
    const summary = createElement('summary', { class: `${PANEL_CLASS}__request-more-summary` }, [icon(ICON_CHEVRON_RIGHT), more]);
    summary.addEventListener('click', (event) => event.stopPropagation());
    disclosure.append(summary, ...folded);
    list.append(disclosure);
  };
  const fixItem = (agent: TriageAgent): HTMLElement => menuItem([agentMark(agent), `Fix with ${agent.name}`], close, () => handlers.onHandOff(agent.id, 'comment', key));
  const openItem = (target: TriageOpenTarget): HTMLElement => {
    const item = menuItem(
      [
        target.iconSrc === null ? createElement('span', { class: `${PANEL_CLASS}__bot-icon`, 'aria-hidden': 'true' }) : markImg(target.iconSrc, false),
        createElement('span', { class: `${PANEL_CLASS}__split-name` }, [`Open in ${target.service}`]),
        createElement('span', { class: `${PANEL_CLASS}__split-pill` }, [VARIANT_WORD[target.variant]]),
      ],
      close,
      () => handlers.onHandOff(target.id, 'open', key),
    );
    if (target.copiesTask) item.title = `Copies the task, then opens ${target.service} to paste it`;
    return item;
  };
  const fixers = likelyFirst(triage.agents.filter((agent) => agent.command !== null));
  const lead = skip === null ? undefined : triage.agents.find((agent) => agent.id === skip);
  const show = (agent: TriageAgent): boolean => agent.id !== skip;
  const shown = fixers.first.filter(show);
  const foldedFixers = fixers.folded.filter(show);
  section('Fix in this pull request', shown.map(fixItem), foldedFixers.map(fixItem), `Other agents (${foldedFixers.length})`);
  const targets = likelyFirst(triage.openTargets);
  const keep = (target: TriageOpenTarget): boolean => target.id !== lead?.opens;
  const shownTargets = targets.first.filter(keep);
  const foldedTargets = targets.folded.filter(keep);
  section('Open in agent', shownTargets.map(openItem), foldedTargets.map(openItem), `Other apps (${foldedTargets.length})`);
  list.append(createElement('div', { class: `${PANEL_CLASS}__menu-sep`, role: 'separator' }), missingToolHelp('coding agent', handlers, close, 'menuitem'));
}

/**
 * What a menu lists first and what waits behind its disclosure: the likely entries first, and everything only when none
 * is likely. Decided by the entries, not by what the menu shows of them: the likely agent may be the row's own button
 * and so absent from its menu, and the rest still stay folded then. Exported for its test.
 */
export function likelyFirst<T extends { readonly likely: boolean }>(entries: readonly T[]): { readonly first: readonly T[]; readonly folded: readonly T[] } {
  const likely = entries.filter((entry) => entry.likely);
  return likely.length === 0 ? { first: entries, folded: [] } : { first: likely, folded: entries.filter((entry) => !entry.likely) };
}

/** "Copy the task" for any other agent, at the top of the menu, then the divider over the agents. */
function copyItem(list: HTMLElement, key: string, handlers: PanelHandlers, close: () => void): void {
  list.append(menuItem([createElement('span', { class: `${PANEL_CLASS}__split-glyph`, 'aria-hidden': 'true' }, [icon(ICON_COPY)]), 'Copy the task'], close, () => handlers.onHandOff('', 'copy', key)));
  list.append(createElement('div', { class: `${PANEL_CLASS}__menu-sep`, role: 'separator' }));
}

const MISSING_TOOL_NOUN: Readonly<Record<MissingTool, string>> = { 'review bot': 'bot', 'coding agent': 'agent' };

/** A help icon whose tip reads "Don't see your preferred bot? Request it", the link opening the feedback page with its draft. */
function missingToolHelp(tool: MissingTool, handlers: PanelHandlers, close: () => void, role: 'menuitem' | null = null): HTMLElement {
  const noun = MISSING_TOOL_NOUN[tool];
  const link = createElement('button', { type: 'button', class: `${PANEL_CLASS}__help-link` }, ['Request it']);
  link.addEventListener('click', (event) => {
    event.stopPropagation();
    close();
    handlers.onMissingTool(tool);
  });
  return helpTip({
    prefix: PANEL_CLASS,
    label: `Don\u2019t see your preferred ${noun}?`,
    content: [`Don\u2019t see your preferred ${noun}? `, link],
    ...(role === null ? {} : { role }),
  });
}

/** What Apply does, for its tooltip: post the suggestion, commit it, and resolve the threads it answers when that is on. */
function fixWhy(fix: TriageSuggestionView, triage: TriageView): string {
  if (!fix.current) return `Triage again first. ${behindWords(fix)}`;
  if (fix.busy === 'writing') return 'Being written afresh from its chat';
  if (triage.policyPending) return 'Reading the repository’s Geld config first';
  const threads = fix.threads === 1 ? 'its thread' : `all ${fix.threads} threads`;
  return triage.resolves ? `Post this fix as a suggestion in the thread, commit it, and resolve ${threads}` : 'Post this fix as a suggestion in the thread and commit it';
}

function applyControl(fix: TriageSuggestionView, triage: TriageView, handlers: PanelHandlers): HTMLElement {
  const blocked = fix.busy !== null || !fix.current || triage.policyPending;
  const main = createElement('button', { type: 'button', class: 'btn btn-sm', title: fixWhy(fix, triage), [ATTR_FOCUS]: `fix-head-apply:${fix.key}`, ...(blocked ? { disabled: '' } : {}), ...(fix.busy === 'fix' ? { 'aria-busy': 'true' } : {}) }, [
    icon(ICON_CHECK),
    createElement('span', { class: `${PANEL_CLASS}__split-label` }, [fix.busy === 'fix' ? 'Applying…' : 'Apply']),
  ]);
  main.addEventListener('click', () => handlers.onApplySuggestion(fix.key));
  return splitButton(main, 'More ways to fix this', `fix-head-more:${fix.key}`, (list, close) => {
    copyItem(list, fix.key, handlers, close);
    agentItems(list, fix.key, triage, handlers, close, null);
  });
}

/** For a finding no fix fits: hand it to the recommended agent, the others in the menu. */
function agentControl(key: string, triage: TriageView, handlers: PanelHandlers): HTMLElement {
  const lead = triage.recommended === null ? undefined : triage.agents.find((agent) => agent.id === triage.recommended?.id);
  if (lead === undefined) {
    // With no agent to lead, a split would be two halves opening one menu: one button, its caret inside, opens it.
    return menuButton('Fix with agent', 'Hand this finding to a coding agent', `fix-agent:${key}`, (list, close) => {
      copyItem(list, key, handlers, close);
      agentItems(list, key, triage, handlers, close, null);
    });
  }
  const why = triage.recommended?.reason === 'used' ? `${lead.name} worked on this pull request` : 'Your coding agent in Geld settings';
  const what = lead.command === null ? `Open this finding in ${lead.name} as a draft on this pull request` : `Post ${lead.command} on the pull request with this finding`;
  const main = createElement('button', { type: 'button', class: `btn btn-sm ${PANEL_CLASS}__split-agent`, title: `${what}. ${why}.`, [ATTR_FOCUS]: `fix-agent:${key}` }, [
    agentMark(lead),
    // "Fix with" starts an agent from a comment; an agent that only opens a draft in its app says so, as its menu item does.
    createElement('span', { class: `${PANEL_CLASS}__split-label` }, [lead.command === null ? `Open in ${lead.name}` : `Fix with ${lead.name}`]),
  ]);
  main.addEventListener('click', () => (lead.command === null ? lead.opens !== null && handlers.onHandOff(lead.opens, 'open', key) : handlers.onHandOff(lead.id, 'comment', key)));
  return splitButton(main, 'Other coding agents', `fix-agent-more:${key}`, (list, close) => {
    copyItem(list, key, handlers, close);
    agentItems(list, key, triage, handlers, close, lead.id);
  });
}

const GROUPING_LABEL: Readonly<Record<PanelModel['grouping'], string>> = { type: 'Type', batch: 'Push' };

/**
 * The grouping control in the Geld row: the list-filter mark (the one sign
 * for filter, sort and group) beside the current choice, "Type" or "Push";
 * on narrow panels the mark alone, as an icon button like the copy button
 * beside it. Choosing the other arrangement rebuilds the list and keeps the choice.
 */
function groupingMenu(model: PanelModel, handlers: PanelHandlers): HTMLElement {
  installMenuDismissal();
  const details = createElement('details', { class: `${PANEL_CLASS}__menu ${PANEL_CLASS}__grouping` });
  const summary = createElement('summary', { class: `${PANEL_CLASS}__icon ${PANEL_CLASS}__grouping-btn`, role: 'button', 'aria-label': `Grouped by ${GROUPING_LABEL[model.grouping].toLowerCase()}. Change grouping`, title: 'Group the digest by', [ATTR_FOCUS]: 'grouping' }, [
    icon(ICON_LIST_FILTER),
    createElement('span', { class: `${PANEL_CLASS}__grouping-label` }, [GROUPING_LABEL[model.grouping]]),
  ]);
  summary.addEventListener('click', (event) => event.stopPropagation());
  const list = createElement('div', { class: `${PANEL_CLASS}__menu-list`, role: 'menu' }, [createElement('div', { class: `${PANEL_CLASS}__menu-title` }, ['Group the digest by'])]);
  const options: ReadonlyArray<{ readonly value: PanelModel['grouping']; readonly label: string; readonly hint: string }> = [
    { value: 'type', label: 'Type', hint: 'Bots, CI, reviews, rounds, activity' },
    { value: 'batch', label: 'Push', hint: 'What landed between two pushes' },
  ];
  for (const option of options) {
    const chosen = option.value === model.grouping;
    const item = createElement('button', { type: 'button', class: `${PANEL_CLASS}__menu-item ${PANEL_CLASS}__menu-item--choice`, role: 'menuitemradio', 'aria-checked': String(chosen) }, [
      createElement('span', { class: `${PANEL_CLASS}__menu-check`, 'aria-hidden': 'true' }, [icon(chosen ? ICON_CHECK_CIRCLE_FILL : ICON_CIRCLE)]),
      createElement('span', { class: `${PANEL_CLASS}__menu-text` }, [createElement('span', {}, [option.label]), createElement('span', { class: `${PANEL_CLASS}__menu-hint` }, [option.hint])]),
    ]);
    item.addEventListener('click', (event) => {
      event.stopPropagation();
      details.removeAttribute('open');
      if (option.value !== model.grouping) handlers.onGrouping(option.value);
    });
    list.append(item);
  }
  details.append(summary, list);
  return details;
}

/**
 * The View control in the Geld row: how pull requests look, one of three. The
 * way back to GitHub's own page, and to the digest with GitHub's timeline
 * under it, sits on the digest itself rather than in the settings.
 */
function viewMenu(model: PanelModel, handlers: PanelHandlers): HTMLElement {
  installMenuDismissal();
  const details = createElement('details', { class: `${PANEL_CLASS}__menu ${PANEL_CLASS}__view` });
  const summary = createElement('summary', { class: `${PANEL_CLASS}__icon ${PANEL_CLASS}__view-btn`, role: 'button', 'aria-label': `View: ${digestViewLabel(model.view)}. Change how pull requests look`, title: 'How pull requests look', [ATTR_FOCUS]: 'view' }, [
    icon(ICON_EYE),
    createElement('span', { class: `${PANEL_CLASS}__view-label` }, ['View']),
  ]);
  summary.addEventListener('click', (event) => event.stopPropagation());
  const list = createElement('div', { class: `${PANEL_CLASS}__menu-list ${PANEL_CLASS}__view-list`, role: 'menu' }, [createElement('div', { class: `${PANEL_CLASS}__menu-title` }, ['How pull requests look'])]);
  for (const option of DIGEST_VIEW_OPTIONS) {
    const chosen = option.view === model.view;
    const item = createElement('button', { type: 'button', class: `${PANEL_CLASS}__menu-item ${PANEL_CLASS}__menu-item--choice`, role: 'menuitemradio', 'aria-checked': String(chosen), 'data-view': option.view }, [
      createElement('span', { class: `${PANEL_CLASS}__menu-check`, 'aria-hidden': 'true' }, [icon(chosen ? ICON_CHECK_CIRCLE_FILL : ICON_CIRCLE)]),
      createElement('span', { class: `${PANEL_CLASS}__menu-text` }, [viewLabel(option), createElement('span', { class: `${PANEL_CLASS}__menu-hint` }, [option.hint])]),
    ]);
    item.addEventListener('click', (event) => {
      event.stopPropagation();
      details.removeAttribute('open');
      // The current view still answers the intro when it is waiting on one.
      if (option.view !== model.view || model.intro) handlers.onView(option.view);
    });
    list.append(item);
  }
  details.append(summary, list);
  return details;
}

/**
 * Once, until the reader picks: what this panel is and the three ways the page
 * can look, the current one pressed. "Got it" keeps it as it is.
 */
function introNotice(model: PanelModel, handlers: PanelHandlers): HTMLElement | null {
  if (!model.intro) return null;
  const keep = createElement('button', { type: 'button', class: `${PANEL_CLASS}__intro-dismiss`, [ATTR_FOCUS]: 'intro:keep' }, ['Got it']);
  keep.addEventListener('click', () => handlers.onView(model.view));
  return createElement('div', { class: `${PANEL_CLASS}__intro`, role: 'region', 'aria-label': 'About the Geld digest' }, [
    createElement('div', { class: `${PANEL_CLASS}__intro-text` }, [
      createElement('strong', {}, ['This is Geld’s pull request digest.']),
      ' It sums up reviews, bots, CI and open threads, and folds GitHub’s timeline into it. Pick how you want pull requests to look. You can change it any time from View.',
    ]),
    createElement('div', { class: `${PANEL_CLASS}__intro-actions` }, [viewChoice(model.view, handlers.onView, (view) => ({ [ATTR_FOCUS]: `intro:${view}` })), keep]),
  ]);
}

/** Geld's own notes for an open item — merged context and the fix — above the moved comments. */
function notesFor(item: ReviewItem, model: PanelModel, handlers: PanelHandlers): HTMLElement | null {
  const fix = model.fixFor(item);
  if (item.context === undefined && fix === null) return null;
  const notes = createElement('div', { class: `${PANEL_CLASS}__notes` });
  if (item.context !== undefined) notes.append(createElement('p', { class: `${PANEL_CLASS}__context` }, [item.context]));
  if (fix !== null) {
    const head = createElement('div', { class: `${PANEL_CLASS}__fix-head` }, [
      createElement('span', {}, [fix.source === 'ai' ? 'Suggested fix (Geld)' : fix.source === 'bot' ? 'Suggested fix (bot)' : 'Suggested fix']),
    ]);
    const copy = iconButton(ICON_COPY, 'Copy fix');
    copy.addEventListener('click', () => handlers.onCopyFix(item.id));
    head.append(copy);
    notes.append(head, createElement('pre', { class: `${PANEL_CLASS}__fix` }, [createElement('code', {}, [fix.text])]));
  }
  return notes;
}

function slotRow(key: string, notes: HTMLElement | null = null, kind: string | null = null): HTMLElement {
  const body = createElement('div', { class: `${PANEL_CLASS}__slot-body` });
  const attrs: Record<string, string> = { class: `${PANEL_CLASS}__slot`, [ATTR_SLOT]: key };
  if (kind === 'solo') attrs['data-solo'] = '';
  else if (kind !== null) attrs['data-kind'] = kind;
  return createElement('li', attrs, notes === null ? [body] : [notes, body]);
}

function groupHeading(id: GroupId, label: string, model: PanelModel, handlers: PanelHandlers): HTMLElement {
  const collapsed = model.collapsedGroups.has(id);
  const button = createElement('button', { type: 'button', class: `${PANEL_CLASS}__group-btn`, 'aria-expanded': String(!collapsed), [ATTR_FOCUS]: `group:${id}` }, [
    createElement('span', {}, [label]),
    icon(ICON_CHEVRON_DOWN),
  ]);
  button.addEventListener('click', () => handlers.onToggleGroup(id));
  return createElement('li', { class: `${PANEL_CLASS}__group`, 'data-group': id }, [button]);
}

/**
 * By type, how the rounds fall into the groups. Rounds with a thread still open come first and stay open; settled
 * rounds fold away by default. A round is its review content, so a run of commits that nothing followed (the last
 * pushes of a PR nobody has reviewed yet) is no round at all: its commits are in the Commits fold. By push the same
 * run is a push and stays, and none of this applies.
 */
function roundGroups(model: PanelModel): { readonly current: Batch | null; readonly attention: readonly Batch[]; readonly settled: readonly Batch[] } {
  if (model.grouping === 'batch') return { current: null, attention: [], settled: [] };
  const withContent = model.batches.filter((batch) => batch.items.length + batch.comments.length + batch.reviews.length + batch.previews.length > 0);
  // The latest round with no threads at all is the current one, not a settled one: nothing in it was ever to settle,
  // and what it holds (a reviewer's remark, a bot's note on the newest push) is the state of the conversation, so it
  // stands in the open group rather than folding away under "settled rounds".
  // The newest round of all, not the newest with something to show: a newer round whose only content is seated under
  // Reports or Review bots is still the newer one, and the round before it is history, not the current conversation.
  const latest = model.batches[model.batches.length - 1];
  const current = latest !== undefined && withContent.includes(latest) && latest.items.length === 0 ? latest : null;
  const attention = withContent.filter((batch) => batch === current || batch.items.some((item) => isOpenStatus(item.status)));
  const settled = withContent.filter((batch) => !attention.includes(batch));
  return { current, attention, settled };
}

/** The group the open row is listed under, or null when nothing is open or the open row (a status row) is in no group. */
export function openRowGroup(model: PanelModel): GroupId | null {
  const key = model.openKey;
  if (key === null) return null;
  if (model.grouping === 'batch') {
    if (model.meta.items.some((item) => isOpenStatus(item.status) && itemKey(item.id) === key)) return 'open';
    if (model.batches.some((batch) => batch.key === key)) return 'pushes';
    return null;
  }
  const { attention, settled } = roundGroups(model);
  if (attention.some((batch) => batch.key === key)) return 'open';
  if (settled.some((batch) => batch.key === key)) return 'done';
  if (model.fullTimeline) return null;
  const fold = model.folds.find((entry) => foldKey(entry.key) === key);
  if (fold === undefined) return null;
  return fold.section === 'comments' ? 'hidden' : 'activity';
}

/** Whether the open row's slot is left out because its group is folded: in the signature, and in what a held rebuild compares. */
function openRowFolded(model: PanelModel): boolean {
  const group = openRowGroup(model);
  return group !== null && model.collapsedGroups.has(group);
}

const GROUP_IDS: readonly GroupId[] = ['open', 'done', 'hidden', 'activity', 'pushes'];

function isFolded(collapsed: ReadonlySet<GroupId>, id: string | null): boolean {
  return GROUP_IDS.some((group) => group === id && collapsed.has(group));
}

function syncGroups(root: HTMLElement, collapsed: ReadonlySet<GroupId>): void {
  for (const heading of root.querySelectorAll<HTMLElement>(`.${PANEL_CLASS}__rows > .${PANEL_CLASS}__group[data-group]`)) {
    heading.querySelector(`.${PANEL_CLASS}__group-btn`)?.setAttribute('aria-expanded', String(!isFolded(collapsed, heading.getAttribute('data-group'))));
  }
  for (const row of root.querySelectorAll<HTMLElement>(`[${ATTR_IN_GROUP}]`)) {
    row.toggleAttribute('hidden', isFolded(collapsed, row.getAttribute(ATTR_IN_GROUP)));
  }
}

/**
 * Folds and unfolds the mounted panel's groups to match `collapsed`, in place. True when that is all a group toggle
 * needs; false when the toggled group holds the open row, whose slot only a render adds or takes away.
 */
export function syncPanelGroups(collapsed: ReadonlySet<GroupId>, toggled: GroupId): boolean {
  const root = document.querySelector<HTMLElement>(`.${PANEL_CLASS}[${ATTR_PANEL}]`);
  if (root === null) return false;
  syncGroups(root, collapsed);
  return root.querySelector(`[${ATTR_IN_GROUP}="${toggled}"][data-open]`) === null;
}

function plural(count: number, noun: string, nounPlural = `${noun}s`): string {
  return `${count} ${count === 1 ? noun : nounPlural}`;
}




/* ---- status rows: review bots · CI checks · required reviews -------------- */

const HEALTH_ICON: Readonly<Record<Health, string>> = {
  good: ICON_CHECK_CIRCLE_FILL,
  warn: ICON_DOT_FILL,
  severe: ICON_EXCLAMATION_CIRCLE_FILL,
  bad: ICON_X_CIRCLE_FILL,
  pending: ICON_DOT_FILL,
};

/** The Review bots row wears its worst bot's light: a broken run, then severe findings, findings, a run under way. */
const HEALTH_RANK: Readonly<Record<Health, number>> = { good: 0, pending: 1, warn: 2, severe: 3, bad: 4 };

function healthGlyph(health: Health, label: string, glyph: string = HEALTH_ICON[health]): HTMLElement {
  return createElement('span', { class: `${PANEL_CLASS}__health`, 'data-health': health, role: 'img', 'aria-label': label, title: label }, [icon(glyph)]);
}

function anchorLink(anchor: string, label: string, handlers: PanelHandlers, children: Node[], extra: Readonly<Record<string, string>>): HTMLElement {
  const link = createElement('a', { class: `${PANEL_CLASS}__bot`, href: `#${anchor}`, 'aria-label': label, ...extra }, children);
  link.addEventListener('click', (event) => {
    event.preventDefault();
    handlers.onOpenAnchor(anchor);
  });
  return link;
}

/**
 * How a bot's pill and line look: its verdict's light, word and label, or,
 * while a review asked for has had no sign from the bot, the spinner
 * (`starting`) and then the warning triangle (`unanswered`).
 */
function botLook(bot: BotVerdictRecord, model: Pick<PanelModel, 'botRequests'>): { readonly health: Health; readonly glyph: string; readonly detail: string; readonly label: string } {
  const request = model.botRequests.get(bot.id);
  const title = botTitle(bot.id, bot.login);
  if (request !== undefined) {
    const label = `${title}: ${requestSentence(request)}`;
    return request.kind === 'starting' ? { health: 'pending', glyph: ICON_SPINNER, detail: requestDetail(request), label } : { health: 'warn', glyph: ICON_ALERT, detail: requestDetail(request), label };
  }
  const health = botHealth(bot);
  // A run that did not happen (refused, or broken) wears the warning triangle, not a verdict's light: nothing was
  // reviewed, and the chip opens the bot's own words on why.
  return { health, glyph: bot.verdict === 'failed' ? ICON_ALERT : HEALTH_ICON[health], detail: botDetail(bot), label: verdictLabel(bot) };
}

/**
 * One bot: its icon, name, detail and a traffic-light glyph; clicking opens
 * its run summary where the reader is. Resting on it shows the identity
 * card (the verdict is in there too, so no native tooltip competes with it).
 */
function botChip(bot: BotVerdictRecord, model: PanelModel, handlers: PanelHandlers): HTMLElement {
  const look = botLook(bot, model);
  const current = isCurrent(bot, model.meta.headSha);
  const label = `${look.label}${current ? '' : ' (earlier commit)'}`;
  const children: Node[] = [];
  const iconSrc = model.botIconFor(bot.id);
  if (iconSrc !== null) children.push(markImg(iconSrc, false));
  children.push(createElement('span', { class: `${PANEL_CLASS}__bot-name` }, [botTitle(bot.id, bot.login)]));
  children.push(createElement('span', { class: `${PANEL_CLASS}__bot-detail` }, [look.detail]));
  const glyph = healthGlyph(look.health, label, look.glyph);
  glyph.removeAttribute('title');
  children.push(glyph);
  const who = whoAttributes(bot.login, true);
  // The anchor this chip opens is the bot's own (`botOpenAnchor`), never a trigger line shared with other bots it
  // was requested alongside: a running chip opens this bot's latest summary, or is inert when it has posted none.
  const open = model.botOpenAnchor(bot);
  if (open !== null) return anchorLink(open, label, handlers, children, who);
  return createElement('span', { class: `${PANEL_CLASS}__bot`, ...who, ...(current ? {} : { 'data-current': 'false' }) }, children);
}

const REVIEWER_ORDER: readonly Exclude<ReviewerGroupState, 'awaiting'>[] = ['approved', 'changes_requested', 'commented'];

function reviewerRank(status: ReviewerStatus): number {
  return status.verdict === null ? REVIEWER_ORDER.length : REVIEWER_ORDER.indexOf(status.verdict);
}

const REVIEWER_HEALTH: Readonly<Record<ReviewerGroupState, Health>> = {
  approved: 'good',
  changes_requested: 'bad',
  commented: 'pending',
  awaiting: 'warn',
};

/**
 * One person on the Reviews row, shaped like a bot's pill: their picture (GitHub's hovercard on the pill), their
 * login, which goes first when the row is short of room (`fitChips`), then what their review said. A verdict's glyph,
 * then the comment glyph when it came with a comment, or the threads glyph and how many threads instead when it opened
 * any (a comment review's threads take its comment glyph's place), then the awaiting dot when they were asked again.
 * It opens their review where it sits; someone only awaited has nothing to open.
 */
function reviewerPill(status: ReviewerStatus, review: ReviewEntry | undefined, handlers: PanelHandlers): HTMLElement {
  const threads = review?.threads?.length ?? 0;
  const commented = review?.hasBody ?? false;
  const words = [statusWords(status).words];
  if (threads > 0) words.push(plural(threads, 'thread'));
  else if (commented && status.verdict !== 'commented') words.push('with a comment');
  const label = `${status.login}: ${words.join(' · ')}`;
  const children: Node[] = [];
  // Without a picture the login's first letter stands in, so a pill whose name the row has dropped still says who.
  children.push(withBlockBadge(status.avatar.src !== '' ? markImg(status.avatar.src, true) : createElement('span', { class: `${PANEL_CLASS}__bot-icon ${PANEL_CLASS}__bot-icon--letter`, 'data-shape': 'round', 'aria-hidden': 'true' }, [status.login.charAt(0).toUpperCase() || '?']), status.login));
  children.push(createElement('span', { class: `${PANEL_CLASS}__bot-name` }, [status.login]));
  const glyph = (health: Health, glyphIcon: string, count?: number): HTMLElement =>
    createElement('span', { class: `${PANEL_CLASS}__health`, 'data-health': health, 'aria-hidden': 'true' }, [icon(glyphIcon), ...(count === undefined ? [] : [createElement('span', { class: `${PANEL_CLASS}__reviewer-threads` }, [String(count)])])]);
  if (status.verdict !== null && status.verdict !== 'commented') children.push(glyph(REVIEWER_HEALTH[status.verdict], ENTRY_GLYPH[status.verdict]));
  if (threads > 0) children.push(glyph('pending', ICON_COMMENT_DISCUSSION, threads));
  else if (status.verdict === 'commented' || commented) children.push(glyph('pending', ENTRY_GLYPH.commented));
  if (status.awaiting) children.push(glyph(REVIEWER_HEALTH.awaiting, ENTRY_GLYPH.awaiting));
  const who = whoAttributes(status.login, false);
  if (status.verdict !== null && status.anchor !== null) return anchorLink(status.anchor, label, handlers, children, who);
  return createElement('span', { class: `${PANEL_CLASS}__bot`, role: 'img', 'aria-label': label, ...who }, children);
}

/** What a bot's line in the request menu says about its last run here, and whether it is ticked to begin with. */
export interface BotRunState {
  readonly health: Health | null;
  readonly word: string;
  /** Ticked when the menu opens: a failed run, one on an earlier commit, or one whose findings came before the latest push. */
  readonly preselect: boolean;
}

export function botRunState(botId: string, model: Pick<PanelModel, 'ranSincePush'> & Partial<Pick<PanelModel, 'botRequests'>> & { readonly meta: Pick<PanelModel['meta'], 'bots' | 'headSha'> }): BotRunState {
  // A request the bot never answered is worth asking again (ticked); one still starting is not.
  const request = model.botRequests?.get(botId);
  if (request !== undefined) return request.kind === 'starting' ? { health: 'pending', word: 'Starting', preselect: false } : { health: 'warn', word: request.reason === 'not-posted' ? 'Not posted' : 'No response', preselect: true };
  const record = model.meta.bots.find((entry) => entry.id === botId);
  if (record === undefined) return { health: null, word: 'Not run', preselect: false };
  const health = botHealth(record);
  if (health === 'pending') return { health, word: record.verdict === 'loading' ? 'Loading' : record.verdict === 'unknown' ? 'No word' : 'Running', preselect: false };
  if (!isCurrent(record, model.meta.headSha)) return { health, word: 'Earlier commit', preselect: true };
  // A refused run ("disabled for this repository") is Skipped, and not ticked: asking again changes nothing until
  // the bot's setup does.
  if (record.verdict === 'failed' && record.reason !== undefined) return { health, word: 'Skipped', preselect: false };
  // A run that had findings says "Findings" whether or not its threads have been resolved since (the chip shows the
  // green check once they are). It is ticked only when the bot has not reported since the latest push: then it has
  // not seen the fixes, while a bot that already reviewed this commit would say the same again.
  const findings = record.verdict === 'findings';
  const word = record.verdict === 'failed' ? 'Failed' : record.needsHuman === true && record.count === undefined ? 'Needs human' : findings || health === 'warn' || health === 'bad' ? 'Findings' : 'Passed';
  const reviewedThisCommit = model.ranSincePush?.has(botId) ?? true;
  return { health, word, preselect: record.verdict === 'failed' || (findings && !reviewedThisCommit) };
}

/** How Geld knows the bot is here, for the line's tooltip. */
function presenceWords(bot: InstalledBot): string {
  switch (bot.presence) {
    case 'seen':
      return 'Active on this pull request';
    case 'declared':
      return 'Declared in .github/geld.yml';
    case 'configured':
      return `Configured in the repository (${bot.configFile ?? ''})`;
    case 'other':
      return 'Not seen on this repository';
  }
}

/**
 * Request a review: a checkbox per bot, with what its last run here said
 * (failed, findings, passed, running, on an earlier commit, not run), so
 * the reader can run only the ones that need it. Failed and stale runs
 * start ticked, and so does a run whose findings came before the latest
 * push, resolved since or not: the bot has not seen the fixes. Bots with a sign of being here (active on the page,
 * declared by the repository, configured in it) are listed first; the rest
 * of the registry waits behind "Other bots", since a trigger for a bot that
 * is not installed is a public comment with a handle in it. Run posts one
 * trigger comment per ticked bot; Cancel, Escape or a click outside closes.
 */
function requestMenu(model: PanelModel, handlers: PanelHandlers): HTMLElement | null {
  if (model.requestable.length === 0) return null;
  installMenuDismissal();
  const details = createElement('details', { class: `${PANEL_CLASS}__menu ${PANEL_CLASS}__request` });
  const summary = createElement(
    'summary',
    { class: `${PANEL_CLASS}__icon`, 'aria-label': model.running ? 'A review is running · Request a review' : 'Request a review', title: model.running ? 'A review is running' : 'Request a review', role: 'button', [ATTR_FOCUS]: 'rerun' },
    // Idle, the control is an action — it posts the trigger comments — so it wears the send glyph, not the ⋯ of a
    // menu that only offers choices; running, GitHub's spinner says a review is under way.
    [icon(model.running ? ICON_SPINNER : ICON_PAPER_AIRPLANE)],
  );
  summary.addEventListener('click', (event) => event.stopPropagation());
  // Closed by Run, Cancel, Escape or a click outside: whatever changed meanwhile renders now.
  details.addEventListener('toggle', () => {
    if (!details.open) handlers.onRequestMenuClosed();
  });
  const list = createElement('div', { class: `${PANEL_CLASS}__menu-list ${PANEL_CLASS}__request-list` });
  list.append(createElement('div', { class: `${PANEL_CLASS}__menu-title` }, ['Request a review']));

  const checks = new Map<string, HTMLInputElement>();
  const run = createElement('button', { type: 'button', class: `btn btn-sm btn-primary ${PANEL_CLASS}__request-run` }, ['Run']);
  const syncRun = (): void => {
    const picked = [...checks.values()].filter((input) => input.checked).length;
    run.textContent = picked === 0 ? 'Run' : picked === 1 ? `Run ${model.requestable.find((bot) => checks.get(bot.id)?.checked === true)?.label ?? ''}` : `Run ${picked} bots`;
    run.toggleAttribute('disabled', picked === 0);
  };
  const line = (bot: InstalledBot): HTMLElement => {
    const state = botRunState(bot.id, model);
    const input = createElement('input', { type: 'checkbox', class: `${PANEL_CLASS}__request-check`, 'aria-label': `${bot.label}, ${state.word.toLowerCase()}` });
    input.checked = state.preselect;
    checks.set(bot.id, input);
    input.addEventListener('change', syncRun);
    // The same mark the bot's chip wears: `botIconFor` looks beyond the `/apps/` link `requestableBots` saw (the run
    // summary's avatar, a review comment of the bot's); a bot with no picture on the page gets an empty square.
    const iconSrc = model.botIconFor(bot.id) ?? bot.iconSrc;
    const mark = iconSrc !== null ? markImg(iconSrc, false) : createElement('span', { class: `${PANEL_CLASS}__bot-icon ${PANEL_CLASS}__bot-icon--blank`, 'aria-hidden': 'true' });
    const stateNode = createElement('span', { class: `${PANEL_CLASS}__request-state`, ...(state.health === null ? {} : { 'data-health': state.health }) }, [
      ...(state.health === null ? [] : [createElement('span', { class: `${PANEL_CLASS}__health`, 'data-health': state.health, 'aria-hidden': 'true' }, [icon(HEALTH_ICON[state.health])])]),
      state.word,
    ]);
    const label = createElement('label', { class: `${PANEL_CLASS}__request-item`, title: `Posts \u201c${bot.trigger}\u201d · ${presenceWords(bot)}`, 'data-presence': bot.presence }, [input, mark, createElement('span', { class: `${PANEL_CLASS}__menu-text` }, [bot.label]), stateNode]);
    label.addEventListener('click', (event) => event.stopPropagation());
    return label;
  };

  const present = model.requestable.filter((bot) => bot.presence !== 'other');
  const others = model.requestable.filter((bot) => bot.presence === 'other');
  for (const bot of present) list.append(line(bot));
  if (others.length > 0) {
    if (present.length === 0) {
      // Nothing points at any bot here: the registry is the list.
      for (const bot of others) list.append(line(bot));
    } else {
      const more = createElement('details', { class: `${PANEL_CLASS}__request-more` });
      const moreSummary = createElement('summary', { class: `${PANEL_CLASS}__request-more-summary` }, [icon(ICON_CHEVRON_RIGHT), `Other bots (${others.length})`]);
      moreSummary.addEventListener('click', (event) => event.stopPropagation());
      more.append(moreSummary, ...others.map(line));
      list.append(more);
    }
  }

  list.append(createElement('div', { class: `${PANEL_CLASS}__request-sep`, role: 'separator' }));
  const cancel = createElement('button', { type: 'button', class: `btn btn-sm ${PANEL_CLASS}__request-cancel` }, ['Cancel']);
  run.addEventListener('click', (event) => {
    event.stopPropagation();
    const ids = model.requestable.filter((bot) => checks.get(bot.id)?.checked === true).map((bot) => bot.id);
    details.removeAttribute('open');
    if (ids.length > 0) handlers.onRequest(ids);
  });
  cancel.addEventListener('click', (event) => {
    event.stopPropagation();
    details.removeAttribute('open');
  });
  const help = missingToolHelp('review bot', handlers, () => details.removeAttribute('open'));
  list.append(createElement('div', { class: `${PANEL_CLASS}__request-footer` }, [help, run, cancel]));
  syncRun();
  details.append(summary, list);
  return details;
}

/** How a person's standing reads in the people menu: glyph(s) and a word, "approved · awaiting" when both hold. */
function statusWords(status: ReviewerStatus): { readonly glyphs: readonly string[]; readonly words: string; readonly health: Health | null } {
  const glyphs: string[] = [];
  const parts: string[] = [];
  if (status.verdict !== null) {
    glyphs.push(ENTRY_GLYPH[status.verdict]);
    parts.push(REVIEWER_GROUP_WORD[status.verdict]);
  }
  if (status.awaiting) {
    glyphs.push(ICON_DOT_FILL);
    parts.push('awaiting');
  }
  const health: Health | null = status.verdict === 'approved' ? 'good' : status.verdict === 'changes_requested' ? 'bad' : status.awaiting ? 'pending' : null;
  return { glyphs, words: parts.join(' · '), health };
}

/** Which hidden people menu stays open across a rebuild (Show rebuilds the panel). */
let hiddenMenuOpen: 'people' | 'bots' | null = null;

type HiddenSection = 'pull' | 'org' | 'personal' | 'list';

const HIDDEN_SECTIONS: readonly { readonly id: HiddenSection; readonly title: string; readonly manage: string | null; readonly has: (person: HiddenPerson) => boolean }[] = [
  { id: 'pull', title: 'Hidden on this pull request', manage: null, has: (person) => person.github !== null && !person.blocked.org && !person.blocked.personal },
  { id: 'org', title: 'Blocked by this organization', manage: 'Manage organization blocks', has: (person) => person.github !== null && person.blocked.org },
  { id: 'personal', title: 'Blocked by you', manage: 'Manage your blocks', has: (person) => person.github !== null && person.blocked.personal },
  { id: 'list', title: 'On your hidden list in Geld', manage: 'Manage your hidden list in Geld', has: (person) => person.rule !== null },
];

function hiddenRow(person: HiddenPerson, section: HiddenSection, details: HTMLDetailsElement, handlers: PanelHandlers): HTMLElement {
  const picture = person.avatarSrc !== null ? createElement('img', { class: `${PANEL_CLASS}__bot-icon`, src: person.avatarSrc, alt: '', width: '20', height: '20', ...whoAttributes(person.login, person.bot) }) : createElement('span', { class: `${PANEL_CLASS}__bot-icon ${PANEL_CLASS}__bot-icon--blank`, 'aria-hidden': 'true' });
  const verdict =
    person.verdict === null
      ? []
      : [createElement('span', { class: `${PANEL_CLASS}__health ${PANEL_CLASS}__hidden-verdict`, 'data-health': REVIEWER_HEALTH[person.verdict], role: 'img', 'aria-label': REVIEWER_GROUP_WORD[person.verdict], title: REVIEWER_GROUP_WORD[person.verdict] }, [icon(ENTRY_GLYPH[person.verdict])])];
  const show = createElement('button', { type: 'button', class: `btn btn-sm ${PANEL_CLASS}__hidden-action`, role: 'menuitem', 'aria-pressed': String(person.peeking), 'aria-label': `${person.peeking ? 'Hide' : 'Show'} ${person.login}`, title: person.peeking ? 'Hide again' : 'Temporarily show', [ATTR_FOCUS]: `hidden:${section}:${person.login}:show` }, [icon(person.peeking ? ICON_EYE_CLOSED : ICON_EYE), person.peeking ? 'Hide' : 'Show']);
  show.addEventListener('click', (event) => {
    event.stopPropagation();
    handlers.onPeek(person.login);
  });
  const actions: Node[] = [show];
  const exactRule = person.rule !== null && person.rule.replace(/^@/, '').toLowerCase() === person.login.toLowerCase();
  const from = section === 'list' ? 'list' : 'github';
  const unhideTitle = from === 'list' ? (exactRule ? 'Remove them from your hidden list in Geld' : null) : person.github?.unhide === true ? 'Unhide their content for everyone on GitHub' : null;
  if (unhideTitle !== null) {
    const unhide = createElement('button', { type: 'button', class: `btn btn-sm ${PANEL_CLASS}__hidden-action`, role: 'menuitem', 'aria-label': `Unhide ${person.login}`, title: unhideTitle, [ATTR_FOCUS]: `hidden:${section}:${person.login}:unhide` }, ['Unhide']);
    unhide.addEventListener('click', (event) => {
      event.stopPropagation();
      details.removeAttribute('open');
      handlers.onUnhide(person.login, from);
    });
    actions.push(unhide);
  }
  return createElement('div', { class: `${PANEL_CLASS}__hidden-item`, 'data-login': person.login, ...(person.peeking ? { 'data-peeking': '' } : {}) }, [
    picture,
    createElement('span', { class: `${PANEL_CLASS}__hidden-name` }, [person.login]),
    ...verdict,
    createElement('span', { class: `${PANEL_CLASS}__hidden-actions` }, actions),
  ]);
}

/**
 * The closed eye at the right of the Reviews row (people) or the Review bots
 * row (bots), with how many are hidden. It opens to who is hidden, in four
 * sections from this pull request outward: content GitHub hid here, people
 * blocked by the organization, people blocked by the reader, and people on the
 * reader's hidden list in Geld; someone blocked both ways stands in both. A
 * section's gear opens where it is managed (GitHub's Blocked users pages,
 * Geld's settings). Each person has one line: picture, login, the verdict their
 * pill would have shown, Show (their content in the digest for this visit,
 * then Hide), and Unhide where GitHub, or the reader's list, can undo the hide.
 */
function hiddenMenu(model: PanelModel, handlers: PanelHandlers, scope: 'people' | 'bots'): HTMLElement | null {
  const people = model.hiddenPeople.filter((person) => person.bot === (scope === 'bots'));
  if (people.length === 0) return null;
  installMenuDismissal();
  const peeking = people.filter((person) => person.peeking).length;
  const noun = scope === 'bots' ? plural(people.length, 'hidden bot') : people.length === 1 ? '1 hidden person' : `${people.length} hidden people`;
  const details = createElement('details', { class: `${PANEL_CLASS}__menu ${PANEL_CLASS}__hidden` });
  if (hiddenMenuOpen === scope) details.setAttribute('open', '');
  details.addEventListener('toggle', () => {
    if (details.open) hiddenMenuOpen = scope;
    else if (hiddenMenuOpen === scope) hiddenMenuOpen = null;
  });
  const summary = createElement('summary', { class: `${PANEL_CLASS}__hidden-btn`, role: 'button', 'aria-label': `${noun}${peeking > 0 ? `, showing ${peeking}` : ''}. Show who`, title: `${noun} on this pull request`, [ATTR_FOCUS]: `hidden:${scope}` }, [
    icon(peeking > 0 ? ICON_EYE : ICON_EYE_CLOSED),
    createElement('span', { class: `${PANEL_CLASS}__hidden-count` }, [String(people.length)]),
  ]);
  summary.addEventListener('click', (event) => event.stopPropagation());
  const list = createElement('div', { class: `${PANEL_CLASS}__menu-list ${PANEL_CLASS}__hidden-list`, role: 'menu' });
  for (const section of HIDDEN_SECTIONS) {
    const members = people.filter(section.has);
    if (members.length === 0) continue;
    const heading: Node[] = [createElement('span', { class: `${PANEL_CLASS}__hidden-heading-text` }, [section.title])];
    const manage = section.manage;
    const id = section.id;
    if (manage !== null && id !== 'pull') {
      const gear = createElement('button', { type: 'button', class: `${PANEL_CLASS}__icon ${PANEL_CLASS}__hidden-manage`, 'aria-label': manage, title: manage, [ATTR_FOCUS]: `hidden:${id}:manage` }, [icon(ICON_GEAR)]);
      gear.addEventListener('click', (event) => {
        event.stopPropagation();
        details.removeAttribute('open');
        handlers.onManageHidden(id);
      });
      heading.push(gear);
    }
    list.append(createElement('div', { class: `${PANEL_CLASS}__hidden-section`, 'data-section': id }, [createElement('div', { class: `${PANEL_CLASS}__hidden-heading` }, heading), ...members.map((person) => hiddenRow(person, id, details, handlers))]));
  }
  details.append(summary, list);
  return details;
}

/**
 * Request a review, for people: the Reviews row's ⋯. Everyone with a
 * standing — a verdict given, a request pending — is listed first with it
 * (ticking someone who reviewed asks them again, which is how GitHub itself
 * re-requests); "Other reviewers" opens the rest, as GitHub's own menu lists
 * them, behind a search box that filters as you type and takes the arrow
 * keys, Enter to tick and Escape to close. Request posts GitHub's own form
 * once with everyone ticked; Cancel, Escape or a click outside closes.
 */
function reviewersMenu(model: PanelModel, handlers: PanelHandlers): HTMLElement | null {
  if (!model.canRequestReviewers) return null;
  installMenuDismissal();
  const details = createElement('details', { class: `${PANEL_CLASS}__menu ${PANEL_CLASS}__request ${PANEL_CLASS}__people` });
  const summary = createElement('summary', { class: `${PANEL_CLASS}__icon`, 'aria-label': 'Request a review', title: 'Request a review', role: 'button', [ATTR_FOCUS]: 'reviewers' }, [icon(ICON_KEBAB_HORIZONTAL)]);
  summary.addEventListener('click', (event) => event.stopPropagation());
  details.addEventListener('toggle', () => {
    if (!details.open) handlers.onRequestMenuClosed();
  });
  const list = createElement('div', { class: `${PANEL_CLASS}__menu-list ${PANEL_CLASS}__request-list` });
  list.append(createElement('div', { class: `${PANEL_CLASS}__menu-title` }, ['Request a review']));

  /** Ticked reviewers by kind and login (`u:` a person, `t:` a team — a team's slug may read like a login); candidates carry the ids the form wants. */
  const ticked = new Map<string, HTMLInputElement>();
  const keyOf = (login: string, team: boolean): string => `${team ? 't' : 'u'}:${login.toLowerCase()}`;
  const picked = (): string[] => [...ticked.entries()].filter(([, input]) => input.checked).map(([key]) => key);
  const request = createElement('button', { type: 'button', class: `btn btn-sm btn-primary ${PANEL_CLASS}__request-run` }, ['Request']);
  const problem = createElement('span', { class: `${PANEL_CLASS}__menu-hint ${PANEL_CLASS}__request-problem`, role: 'alert' });
  let busy = false;
  const syncRequest = (): void => {
    if (busy) return;
    const count = picked().length;
    request.textContent = count === 0 ? 'Request' : count === 1 ? 'Request review' : `Request ${count} reviews`;
    request.toggleAttribute('disabled', count === 0);
  };
  const personLine = (login: string, team: boolean, avatarSrc: string, name: string, status: ReviewerStatus | null, title: string): HTMLElement => {
    const key = keyOf(login, team);
    const input = ticked.get(key) ?? createElement('input', { type: 'checkbox', class: `${PANEL_CLASS}__request-check`, 'aria-label': team ? `${login} (team)` : login });
    ticked.set(key, input);
    input.addEventListener('change', syncRequest);
    const picture = avatarSrc !== '' ? createElement('img', { class: `${PANEL_CLASS}__bot-icon ${PANEL_CLASS}__people-avatar`, src: avatarSrc, alt: '', width: '16', height: '16' }) : createElement('span', { class: `${PANEL_CLASS}__bot-icon ${PANEL_CLASS}__bot-icon--blank`, 'aria-hidden': 'true' });
    const children: Node[] = [input, picture, createElement('span', { class: `${PANEL_CLASS}__menu-text` }, [login, ...(name === '' || name === login ? [] : [createElement('span', { class: `${PANEL_CLASS}__people-name` }, [name])])])];
    if (status !== null) {
      const { glyphs, words, health } = statusWords(status);
      if (glyphs.length > 0) {
        children.push(
          createElement('span', { class: `${PANEL_CLASS}__request-state ${PANEL_CLASS}__people-state`, ...(health === null ? {} : { 'data-health': health }), title: words }, [
            ...glyphs.map((glyph) => createElement('span', { class: `${PANEL_CLASS}__people-glyph`, 'aria-hidden': 'true' }, [icon(glyph)])),
            createElement('span', { class: `${PANEL_CLASS}__people-words` }, [words]),
          ]),
        );
      }
    }
    const label = createElement('label', { class: `${PANEL_CLASS}__request-item ${PANEL_CLASS}__people-item`, title, 'data-login': login }, children);
    label.addEventListener('click', (event) => event.stopPropagation());
    return label;
  };

  const standing = model.reviewerStatuses;
  for (const status of standing) {
    const { words } = statusWords(status);
    list.append(personLine(status.login, false, status.avatar.src, '', status, status.verdict !== null ? `Asks ${status.login} to review again · ${words}` : `${status.login} · ${words}`));
  }
  if (standing.length === 0) list.append(createElement('div', { class: `${PANEL_CLASS}__menu-hint ${PANEL_CLASS}__people-hint` }, ['Nobody has been asked yet.']));

  // Other reviewers: the search box and the list, filled from GitHub's candidates when first opened.
  const more = createElement('details', { class: `${PANEL_CLASS}__request-more ${PANEL_CLASS}__people-more` });
  const moreSummary = createElement('summary', { class: `${PANEL_CLASS}__request-more-summary` }, [icon(ICON_CHEVRON_RIGHT), 'Other reviewers']);
  moreSummary.addEventListener('click', (event) => event.stopPropagation());
  const listboxId = `geld-people-${Math.random().toString(36).slice(2, 8)}`;
  const search = createElement('input', { type: 'text', class: `${PANEL_CLASS}__people-search`, placeholder: 'Type or choose a user', 'aria-label': 'Type or choose a user', autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': listboxId, 'aria-autocomplete': 'list' });
  const options = createElement('div', { class: `${PANEL_CLASS}__people-options`, id: listboxId, role: 'listbox', 'aria-label': 'Other reviewers' });
  const hint = createElement('div', { class: `${PANEL_CLASS}__menu-hint ${PANEL_CLASS}__people-hint`, 'aria-live': 'polite' });
  more.append(moreSummary, createElement('div', { class: `${PANEL_CLASS}__people-filter` }, [search]), hint, options);
  list.append(more);

  let candidates: readonly ReviewerCandidate[] | null = null;
  let loading = false;
  /** GitHub's id for each ticked key, once its candidates have been read. */
  const ids = new Map<string, number>();
  const rows: HTMLElement[] = [];
  let active = -1;
  const visibleRows = (): HTMLElement[] => rows.filter((row) => !row.hidden);
  const setActive = (index: number): void => {
    const shown = visibleRows();
    active = shown.length === 0 ? -1 : Math.max(0, Math.min(index, shown.length - 1));
    for (const [position, row] of shown.entries()) {
      row.toggleAttribute('data-active', position === active);
      row.setAttribute('aria-selected', String(position === active));
    }
    const current = shown[active];
    if (current !== undefined) {
      search.setAttribute('aria-activedescendant', current.id);
      current.scrollIntoView({ block: 'nearest' });
    } else search.removeAttribute('aria-activedescendant');
  };
  const filter = (): void => {
    const needle = search.value.trim().toLowerCase();
    let shown = 0;
    for (const row of rows) {
      const haystack = row.getAttribute('data-search') ?? '';
      row.hidden = needle !== '' && !haystack.includes(needle);
      if (!row.hidden) shown += 1;
    }
    if (candidates !== null) hint.textContent = shown === 0 ? 'Nothing to show' : '';
    setActive(needle === '' ? -1 : 0);
  };
  const fill = (found: readonly ReviewerCandidate[]): void => {
    const standingKeys = new Set(standing.map((entry) => keyOf(entry.login, false)));
    for (const candidate of found) {
      const key = keyOf(candidate.login, candidate.team);
      ids.set(key, candidate.id);
      if (standingKeys.has(key)) {
        // Already listed above with their standing; the form still needs their id, which is now known.
        continue;
      }
      const row = personLine(candidate.login, candidate.team, candidate.avatar, candidate.name, null, candidate.team ? `${candidate.login} · team` : candidate.suggested ? `${candidate.login} · suggested` : candidate.login);
      row.id = `${listboxId}-${rows.length}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');
      row.setAttribute('data-search', `${candidate.login} ${candidate.name}`.toLowerCase());
      if (candidate.suggested) row.setAttribute('data-suggested', '');
      rows.push(row);
      options.append(row);
    }
    hint.textContent = rows.length === 0 ? 'Nobody else to ask.' : '';
    filter();
  };
  const load = (): void => {
    if (candidates !== null || loading) return;
    loading = true;
    hint.textContent = 'Loading…';
    void handlers.loadReviewerCandidates().then((found) => {
      loading = false;
      // A failed lookup is not an empty one: `candidates` stays null so opening the section again asks again.
      candidates = found;
      if (found === null) {
        hint.textContent = 'GitHub did not list anyone. Close and reopen to try again.';
        return;
      }
      fill(found);
    });
  };
  more.addEventListener('toggle', () => {
    if (!more.open) return;
    load();
    window.requestAnimationFrame(() => search.focus({ preventScroll: true }));
  });
  search.addEventListener('input', filter);
  search.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(active + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const current = visibleRows()[active];
      const input = current?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (input !== undefined && input !== null) {
        input.checked = !input.checked;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } else if (event.key === 'Escape') {
      if (search.value !== '') {
        event.preventDefault();
        event.stopPropagation();
        search.value = '';
        filter();
      }
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setActive(event.key === 'Home' ? 0 : rows.length);
    }
  });
  // Clicks in the box stay in the box: the row toggle above must not see them.
  search.addEventListener('click', (event) => event.stopPropagation());

  list.append(createElement('div', { class: `${PANEL_CLASS}__request-sep`, role: 'separator' }));
  const cancel = createElement('button', { type: 'button', class: `btn btn-sm ${PANEL_CLASS}__request-cancel` }, ['Cancel']);
  // Request keeps the menu open until GitHub has answered: a refusal is said here, with the ticks kept for another
  // try, and Cancel (or the menu closing any other way) while the ids are still loading means nothing is posted.
  let attempt = 0;
  request.addEventListener('click', (event) => {
    event.stopPropagation();
    const chosen = picked();
    if (chosen.length === 0 || busy) return;
    attempt += 1;
    const mine = attempt;
    const still = (): boolean => details.open && details.isConnected && attempt === mine;
    busy = true;
    problem.textContent = '';
    request.toggleAttribute('disabled', true);
    request.textContent = 'Requesting…';
    const settle = (message: string | null): void => {
      busy = false;
      if (message === null) {
        details.removeAttribute('open');
        return;
      }
      problem.textContent = message;
      syncRequest();
    };
    void (async () => {
      // Someone listed by their standing alone has no id yet: GitHub's list supplies it.
      if (!chosen.every((key) => ids.has(key))) {
        const found = await handlers.loadReviewerCandidates();
        if (!still()) return;
        for (const candidate of found ?? []) ids.set(keyOf(candidate.login, candidate.team), candidate.id);
      }
      const users: number[] = [];
      const teams: number[] = [];
      for (const key of chosen) {
        const id = ids.get(key);
        if (id !== undefined) (key.startsWith('t:') ? teams : users).push(id);
      }
      if (users.length + teams.length === 0) {
        settle('GitHub does not list them among the reviewers that can be asked here.');
        return;
      }
      const posted = await handlers.onRequestReviewers(users, teams).catch(() => false);
      if (!still()) return;
      settle(posted ? null : 'GitHub did not take the request. Try again.');
    })();
  });
  cancel.addEventListener('click', (event) => {
    event.stopPropagation();
    details.removeAttribute('open');
  });
  // Closing the menu by any means ends a request still waiting on ids; a menu rebuilt by the panel is a new one.
  details.addEventListener('toggle', () => {
    if (!details.open) {
      attempt += 1;
      busy = false;
      problem.textContent = '';
      syncRequest();
    }
  });
  list.append(createElement('div', { class: `${PANEL_CLASS}__request-footer` }, [request, cancel, problem]));
  syncRequest();
  details.append(summary, list);
  return details;
}

/** GitHub's own status ring: one arc per state, in its colours, drawn around a 16px circle. */
function checksRing(counts: CheckCounts): SVGElement {
  const total = checksTotal(counts);
  const r = 6;
  const circumference = 2 * Math.PI * r;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add(`${PANEL_CLASS}__ring`);
  let offset = 0;
  const segments: ReadonlyArray<readonly [keyof CheckCounts, number]> = [
    ['success', counts.success],
    ['failure', counts.failure],
    ['queued', counts.queued],
    ['pending', counts.pending],
    ['skipped', counts.skipped],
    ['neutral', counts.neutral],
  ];
  for (const [state, count] of segments) {
    if (count === 0 || total === 0) continue;
    const length = (count / total) * circumference;
    const arc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    arc.setAttribute('cx', '8');
    arc.setAttribute('cy', '8');
    arc.setAttribute('r', String(r));
    arc.setAttribute('fill', 'none');
    arc.setAttribute('stroke-width', '2.5');
    arc.setAttribute('stroke-dasharray', `${length} ${circumference - length}`);
    arc.setAttribute('stroke-dashoffset', String(-offset));
    arc.setAttribute('transform', 'rotate(-90 8 8)');
    arc.setAttribute('data-state', state);
    svg.append(arc);
    offset += length;
  }
  return svg;
}

/** A status row's label with the short form narrow layouts show instead ("Review bots" / "Bots"). */
function rowLabel(long: string, short: string): HTMLElement {
  return createElement('span', { class: `${PANEL_CLASS}__label` }, [createElement('span', { class: `${PANEL_CLASS}__label-long` }, [long]), createElement('span', { class: `${PANEL_CLASS}__label-short`, 'aria-hidden': 'true' }, [short])]);
}

function toneAttr(tone: Tone | null): Readonly<Record<string, string>> {
  return tone === null ? {} : { 'data-tone': tone };
}

/**
 * The status rows, in the order a reader triages a pull request: who has
 * reviewed (people), what the review bots said, what the reporters found,
 * whether CI passed, where the previews are and what was deployed.
 */
function statusRows(model: PanelModel, handlers: PanelHandlers): HTMLElement | null {
  const rows = createElement('ul', { class: `${PANEL_CLASS}__rows ${PANEL_CLASS}__rows--status`, role: 'list' });
  // The row stands wherever there is something to say about reviews — or someone to ask: on a pull request with no
  // review, no pending reviewer and no required count, GitHub still offers its reviewer form, and the Request a
  // review menu lives on this row, so without it the first reviewer could not be asked from Geld.
  if (model.reviews !== null || model.comments.length > 0 || model.reviewerGroups.length > 0 || model.ingesting || model.canRequestReviewers || model.hiddenPeople.some((person) => !person.bot)) {
    const health: Health = model.reviews === null ? 'pending' : reviewsHealth(model.reviews);
    const content: Node[] = [];
    // The words carry only what the reviewer groups cannot: how many approvals the repository asks for. Without
    // a stated requirement (merged and closed PRs never state one) the groups alone say who did what. Narrow
    // screens keep just the fraction.
    if (model.reviews !== null && model.reviews.required !== null) {
      const fraction = `${model.reviews.approvals}/${model.reviews.required}`;
      content.push(
        createElement('span', { class: `${PANEL_CLASS}__status-text` }, [
          createElement('span', { class: `${PANEL_CLASS}__label-long` }, [`${fraction} approvals`]),
          createElement('span', { class: `${PANEL_CLASS}__label-short`, 'aria-hidden': 'true' }, [fraction]),
        ]),
      );
    }
    // Every reviewer, one pill each in the bots' shape, by verdict and then those only awaited.
    const pills = model.reviewerStatuses
      .filter((status) => status.verdict !== null || status.awaiting)
      .sort((a, b) => reviewerRank(a) - reviewerRank(b))
      .map((status) => reviewerPill(status, model.comments.find((entry) => entry.anchor === status.anchor), handlers));
    content.push(...pills);
    const open = model.openKey === REVIEWS_KEY;
    if (content.length === 0) content.push(createElement('span', { class: `${PANEL_CLASS}__status-text` }, [model.ingesting ? 'Reading reviews…' : 'No reviews yet']));
    // The verdicts above are whole (the sidebar's); the comments are still arriving from the timeline.
    if (model.ingesting) content.push(ingestingMark('Still reading the timeline: review comments are on their way'));
    const main = createElement('button', { type: 'button', class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--status`, 'aria-expanded': String(open), [ATTR_FOCUS]: `main:${REVIEWS_KEY}` }, [
      createElement('span', { class: `${PANEL_CLASS}__status-content`, ...(pills.length > 0 ? { [ATTR_FIT]: '' } : {}) }, content),
    ]);
    mainClickToggles(main, () => handlers.onToggle(REVIEWS_KEY));
    const right: Node[] = [];
    const hiddenPeople = hiddenMenu(model, handlers, 'people');
    if (hiddenPeople !== null) right.push(hiddenPeople);
    if (model.reviews !== null) right.push(healthGlyph(health, reviewsLabel(model.reviews)));
    const people = reviewersMenu(model, handlers);
    if (people !== null) right.push(people);
    right.push(chevron(open, () => handlers.onToggle(REVIEWS_KEY)));
    const row = createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--status`, 'data-health': health }, [
      createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--muted`, 'aria-hidden': 'true' }, [icon(ICON_COMMENT_DISCUSSION)]),
      rowLabel('Reviews', 'Reviews'),
      main,
      createElement('span', { class: `${PANEL_CLASS}__right` }, right),
    ]);
    if (open) row.setAttribute('data-open', '');
    rowClickToggles(row, () => handlers.onToggle(REVIEWS_KEY));
    rows.append(row);
    if (open) rows.append(slotRow(REVIEWS_KEY, null, 'list'));
  }
  if (model.meta.bots.length > 0 || model.requestable.length > 0) {
    const worst: Health = model.meta.bots.map(botHealth).reduce<Health>((acc, health) => (HEALTH_RANK[health] > HEALTH_RANK[acc] ? health : acc), 'good');
    const health: Health = model.meta.bots.length === 0 ? 'pending' : worst;
    const chips = model.meta.bots.map((bot) => botChip(bot, model, handlers));
    const menu = requestMenu(model, handlers);
    const content: Node[] = chips.length === 0 ? [createElement('span', { class: `${PANEL_CLASS}__status-text` }, [model.ingesting ? 'Reading reviews…' : 'No reviews yet']), ...(model.ingesting ? [ingestingMark('Still reading the timeline: bot reviews are on their way')] : [])] : chips;
    // The row opens, as Reviews and Reports do, to a line per bot — its latest run summary, which opens in place
    // with the run's threads linked under it. With no bot line to show there is nothing to open.
    const opens = model.botLines.length > 0;
    const open = opens && model.openKey === BOTS_KEY;
    const toggle = (): void => handlers.onToggle(BOTS_KEY);
    const main = opens
      ? createElement('button', { type: 'button', class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--status`, 'aria-expanded': String(open), [ATTR_FOCUS]: `main:${BOTS_KEY}`, 'aria-label': plural(model.botLines.length, 'review bot') }, [createElement('span', { class: `${PANEL_CLASS}__status-content`, ...(chips.length > 0 ? { [ATTR_FIT]: '' } : {}) }, content)])
      : createElement('span', { class: `${PANEL_CLASS}__status-content`, ...(chips.length > 0 ? { [ATTR_FIT]: '' } : {}) }, content);
    if (opens) mainClickToggles(main, toggle);
    const hiddenBots = hiddenMenu(model, handlers, 'bots');
    const right: Node[] = [...(hiddenBots === null ? [] : [hiddenBots]), ...(menu === null ? [] : [menu])];
    if (opens) right.push(chevron(open, toggle));
    const row = createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--status`, 'data-health': health }, [
      createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--muted`, 'aria-hidden': 'true' }, [icon(HEALTH_ICON[health])]),
      rowLabel('Review bots', 'Bots'),
      main,
      createElement('span', { class: `${PANEL_CLASS}__right` }, right),
    ]);
    if (open) row.setAttribute('data-open', '');
    if (opens) rowClickToggles(row, toggle);
    rows.append(row);
    if (open) rows.append(slotRow(BOTS_KEY, null, 'list'));
  }
  if (model.agentNotes.length > 0) rows.append(...agentNotesRow(model, handlers));
  if (model.reports.latest.length > 0) rows.append(...reportsRow(model, handlers));
  // Workflows waiting on a maintainer's approval may be the only checks a contributor's pull request has.
  if (model.checks !== null || model.workflowApproval !== null) {
    const counts = model.checks ?? EMPTY_CHECKS;
    const health = checksHealth(counts);
    const open = model.openKey === CHECKS_KEY;
    // The breakdown is the information; the total and a second overall glyph on the right only repeated it.
    // With nothing but waiting workflows there are no counts to show or name the row by: GitHub's heading does both.
    const waitingOnly = model.checks === null ? model.workflowApproval : null;
    const main = createElement('button', { type: 'button', class: `${PANEL_CLASS}__main`, 'aria-expanded': String(open), [ATTR_FOCUS]: `main:${CHECKS_KEY}`, 'aria-label': waitingOnly ?? checksSummary(counts) }, [
      waitingOnly === null ? checksBreakdown(counts) : createElement('span', { class: `${PANEL_CLASS}__detail` }, [waitingOnly]),
    ]);
    mainClickToggles(main, () => handlers.onToggle(CHECKS_KEY));
    // The one status row that tints, and only red for a failing required check: an optional failure, a bot, a report
    // or a preview that failed says so in its glyph alone, since none of them holds the pull request back.
    const row = createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--status`, 'data-health': health, ...toneAttr(checksRowTone(counts, model.requiredFailing)) }, [
      createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--muted`, 'aria-hidden': 'true' }, [model.checksRing ?? checksRing(counts)]),
      rowLabel('CI checks', 'CI'),
      main,
      createElement('span', { class: `${PANEL_CLASS}__right` }, [
        ...(model.workflowApproval === null ? [] : [approveWorkflowsControl(model.workflowApproval, handlers.onApproveWorkflows)]),
        createElement('span', { class: `${PANEL_CLASS}__gear-slot`, [ATTR_GEAR_SLOT]: '' }),
        chevron(open, () => handlers.onToggle(CHECKS_KEY)),
      ]),
    ]);
    if (open) row.setAttribute('data-open', '');
    rowClickToggles(row, () => handlers.onToggle(CHECKS_KEY));
    rows.append(row);
    if (open) rows.append(slotRow(CHECKS_KEY, null, 'checks'));
  }
  if (model.previews.latest.length > 0) rows.append(...previewsRow(model, handlers));
  if (model.deployments.length > 0) rows.append(...deploymentsRow(model, handlers));
  return rows.childElementCount === 0 ? null : rows;
}

const PREVIEW_STATUS_LABEL: Readonly<Record<Preview['status'], string>> = {
  ready: 'Ready',
  building: 'Building',
  failed: 'Failed',
  skipped: 'Skipped',
  unknown: '',
};

function previewHealth(previews: readonly Preview[]): Health {
  if (previews.some((entry) => entry.status === 'failed')) return 'bad';
  if (previews.some((entry) => entry.status === 'building')) return 'pending';
  if (previews.some((entry) => entry.status === 'ready')) return 'good';
  return 'pending';
}

/** The glyph a preview's state wears, the same one the CI breakdown and the per-preview line use. */
const PREVIEW_GLYPH: Readonly<Record<Preview['status'], string>> = {
  ready: ICON_CHECK_CIRCLE_FILL,
  failed: ICON_X_CIRCLE_FILL,
  building: ICON_IN_PROGRESS,
  skipped: ICON_SKIP,
  unknown: ICON_CIRCLE,
};

function previewGlyph(status: Preview['status']): HTMLElement {
  return createElement('span', { class: `${PANEL_CLASS}__health`, 'data-preview-status': status, role: 'img', 'aria-label': PREVIEW_STATUS_LABEL[status] || 'Preview' }, [icon(PREVIEW_GLYPH[status])]);
}

/**
 * One preview as a pill: the host's mark, the project, its state glyph (as the bots' pills wear their light). It
 * opens the site as near as there is one: the preview, else the last good build while the latest failed, else the
 * host's page for the deployment, else the run (`previewLinks`).
 */
export function previewPill(entry: Preview, model: Pick<PanelModel, 'avatarForAnchor' | 'previewLinks'>): HTMLElement {
  const host = previewHostById(entry.host);
  const label = `${host?.title ?? 'Preview'} · ${entry.project}${PREVIEW_STATUS_LABEL[entry.status] === '' ? '' : ` · ${PREVIEW_STATUS_LABEL[entry.status]}`}${entry.reason === undefined ? '' : ` · ${entry.reason}`}`;
  const children: Node[] = [];
  const avatar = model.avatarForAnchor(entry.anchor);
  if (avatar !== null) children.push(markImg(avatar, false));
  children.push(createElement('span', { class: `${PANEL_CLASS}__bot-name ${PANEL_CLASS}__deploy-name` }, [entry.project]));
  children.push(previewGlyph(entry.status));
  const attrs = { class: `${PANEL_CLASS}__bot ${PANEL_CLASS}__deploy`, 'data-status': entry.status, 'aria-label': label, title: label };
  const { href } = model.previewLinks(entry);
  if (href === null) return createElement('span', attrs, children);
  return createElement('a', { ...attrs, href, ...linkTargetFor(href) }, children);
}

/** The key a preview's line opens under: one comment can hold several projects (Vercel's table), so the anchor alone is not enough. */
export function previewSubKey(entry: Preview): string {
  return `preview:${entry.host}:${entry.project}:${entry.anchor}`;
}

/**
 * The Previews row: a pill per current preview (they wrap), the row's
 * health from theirs; open, one line per preview — host, project, status,
 * Open and Logs links, when — then the superseded ones behind "Archived".
 * The overview fills the open slot (`renderPreviewsList`), since a line opens to its host's comment.
 */
function previewsRow(model: PanelModel, handlers: PanelHandlers): readonly HTMLElement[] {
  const open = model.openKey === PREVIEWS_KEY;
  const health = previewHealth(model.previews.latest);
  // The pills sit in the row like the bots' do (wrapping when there are many); open, the list has one line each.
  const main = createElement('button', { type: 'button', class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--status`, 'aria-expanded': String(open), [ATTR_FOCUS]: `main:${PREVIEWS_KEY}`, 'aria-label': plural(model.previews.latest.length, 'preview') }, [
    createElement('span', { class: `${PANEL_CLASS}__status-content ${PANEL_CLASS}__deploys` }, model.previews.latest.map((entry) => previewPill(entry, model))),
  ]);
  mainClickToggles(main, () => handlers.onToggle(PREVIEWS_KEY));
  const row = createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--status`, 'data-health': health }, [
    createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--muted`, 'aria-hidden': 'true' }, [icon(ICON_BROWSER)]),
    rowLabel('Previews', 'Previews'),
    main,
    createElement('span', { class: `${PANEL_CLASS}__right` }, [chevron(open, () => handlers.onToggle(PREVIEWS_KEY))]),
  ]);
  if (open) row.setAttribute('data-open', '');
  rowClickToggles(row, () => handlers.onToggle(PREVIEWS_KEY));
  if (!open) return [row];
  return [row, slotRow(PREVIEWS_KEY, null, 'list')];
}

/**
 * One preview as a line: state, the host's mark, project, host and state, the host's reason when there is nothing
 * to open, then Open and the host's page on the right with the time. With `handlers` the line opens to the host's
 * comment (`previewSubKey`); a round's lines (`null`) stay static.
 */
function previewLine(entry: Preview, model: PanelModel, handlers: PanelHandlers | null): { readonly row: HTMLElement; readonly open: boolean } {
  const host = previewHostById(entry.host);
  const avatar = model.avatarForAnchor(entry.anchor);
  const lead = createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--verdict`, 'data-preview-status': entry.status, role: 'img', 'aria-label': PREVIEW_STATUS_LABEL[entry.status] || 'Preview' }, [icon(PREVIEW_GLYPH[entry.status])]);
  const mainChildren: Node[] = [createElement('span', { class: `${PANEL_CLASS}__name` }, [entry.project])];
  mainChildren.push(createElement('span', { class: `${PANEL_CLASS}__deploy-host` }, [`${host?.title ?? 'Preview'}${PREVIEW_STATUS_LABEL[entry.status] === '' ? '' : ` · ${PREVIEW_STATUS_LABEL[entry.status].toLowerCase()}`}`]));
  // The host's own words for why there is nothing to open ("X is not a member of the team"), truncating before the links.
  if (entry.reason !== undefined) mainChildren.push(createElement('span', { class: `${PANEL_CLASS}__deploy-reason`, title: entry.reason }, [entry.reason]));
  const key = previewSubKey(entry);
  // A preview read from a check has no comment to open: its links are all it has, as a round's lines.
  const toggle = handlers === null || entry.host === CHECK_PREVIEW_HOST ? null : (): void => handlers.onToggleSub(key);
  const open = toggle !== null && model.openSubKey === key;
  const main =
    toggle === null
      ? createElement('span', { class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--entry ${PANEL_CLASS}__main--static` }, mainChildren)
      : createElement('button', { type: 'button', class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--entry`, 'aria-expanded': String(open), [ATTR_FOCUS]: `main:sub:${key}` }, mainChildren);
  if (toggle !== null) mainClickToggles(main, toggle);
  const right = createElement('span', { class: `${PANEL_CLASS}__right ${PANEL_CLASS}__right--links` });
  if (entry.url !== null) right.append(createElement('a', { class: `${PANEL_CLASS}__deploy-link`, href: entry.url, target: '_blank', rel: 'noreferrer' }, ['Open ', icon(ICON_LINK_EXTERNAL)]));
  // With a reason the link is the host's remedy (add the member, request access), not a build log.
  if (entry.inspectUrl !== null) right.append(createElement('a', { class: `${PANEL_CLASS}__deploy-link ${PANEL_CLASS}__deploy-link--muted`, href: entry.inspectUrl, target: '_blank', rel: 'noreferrer' }, [entry.status === 'failed' ? (entry.reason !== undefined ? 'Fix' : 'Logs') : 'Inspect']));
  const previewTime = timeCell(model, entry.anchor);
  if (previewTime !== null) right.append(previewTime);
  if (toggle !== null) right.append(chevron(open, toggle));
  const row = createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--sub ${PANEL_CLASS}__row--preview`, 'data-state': entry.status, ...(toggle === null ? {} : { 'data-opens': '' }) }, [
    lead,
    avatarStack(avatar === null ? [] : [{ src: avatar, bot: true, login: '' }], host?.title ?? '', true),
    main,
    right,
  ]);
  if (open) row.setAttribute('data-open', '');
  if (toggle !== null) rowClickToggles(row, toggle);
  return { row, open };
}

/* ---- Deployments: GitHub's deployment events, by environment -------------- */

const DEPLOYMENT_STATE_LABEL: Readonly<Record<DeploymentState, string>> = {
  active: 'Active',
  inactive: 'Inactive',
  failed: 'Failed',
  pending: 'Deploying',
};

/** The preview state whose colours a deployment's glyph shares; an inactive one did deploy, so it keeps the check, muted. */
const DEPLOYMENT_AS_PREVIEW: Readonly<Record<DeploymentState, Preview['status']>> = {
  active: 'ready',
  inactive: 'skipped',
  failed: 'failed',
  pending: 'building',
};

const DEPLOYMENT_GLYPH: Readonly<Record<DeploymentState, string>> = {
  active: ICON_CHECK_CIRCLE_FILL,
  inactive: ICON_CHECK_CIRCLE_FILL,
  failed: ICON_X_CIRCLE_FILL,
  pending: ICON_IN_PROGRESS,
};

function deploymentHealth(groups: readonly DeploymentEntry[]): Health {
  if (groups.some((group) => group.latest.state === 'failed')) return 'bad';
  if (groups.some((group) => group.latest.state === 'pending')) return 'pending';
  return 'good';
}

/** A link on github.com opens where the reader is, as GitHub's own links do (⌘ or Ctrl still opens a tab); anywhere else opens a tab, as a preview does. */
function linkTargetFor(href: string): Readonly<Record<string, string>> {
  try {
    if (new URL(href, location.href).origin === location.origin) return {};
  } catch {
    return {};
  }
  return { target: '_blank', rel: 'noreferrer' };
}

function deploymentLabel(deployment: Deployment): string {
  return `${deployment.environment} · ${DEPLOYMENT_STATE_LABEL[deployment.state]}`;
}

/** The key a deployment's line opens under, when the host commented on it. */
export function deploymentSubKey(entry: DeploymentEntry): string {
  return `deployment:${entry.latest.anchor}`;
}

/**
 * One environment as a pill: the mark of what deployed it, the environment's name and its state. It opens the
 * deployment's page as near as there is one: the host's (Vercel's), else the run that made it, else the deployment.
 */
export function deploymentPill(entry: DeploymentEntry): HTMLElement {
  const deployment = entry.latest;
  const children: Node[] = [];
  const mark = deploymentMark(deployment);
  if (mark !== null) children.push(markImg(mark, false));
  children.push(createElement('span', { class: `${PANEL_CLASS}__bot-name ${PANEL_CLASS}__deploy-name` }, [environmentLabel(deployment.environment)]));
  children.push(createElement('span', { class: `${PANEL_CLASS}__health`, 'data-preview-status': DEPLOYMENT_AS_PREVIEW[deployment.state], role: 'img', 'aria-label': DEPLOYMENT_STATE_LABEL[deployment.state] }, [icon(DEPLOYMENT_GLYPH[deployment.state])]));
  const label = deploymentLabel(deployment);
  const attrs = { class: `${PANEL_CLASS}__bot ${PANEL_CLASS}__deploy`, 'data-status': deployment.state, 'aria-label': label, title: label };
  const href = deploymentHref(entry);
  if (href === null) return createElement('span', attrs, children);
  return createElement('a', { ...attrs, href, ...linkTargetFor(href) }, children);
}

/** The Deployments row: a pill per environment GitHub deployed this pull request to; open, one line each, which the overview fills (`renderDeploymentsList`). */
function deploymentsRow(model: PanelModel, handlers: PanelHandlers): readonly HTMLElement[] {
  const open = model.openKey === DEPLOYMENTS_KEY;
  const toggle = (): void => handlers.onToggle(DEPLOYMENTS_KEY);
  const main = createElement('button', { type: 'button', class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--status`, 'aria-expanded': String(open), [ATTR_FOCUS]: `main:${DEPLOYMENTS_KEY}`, 'aria-label': plural(model.deployments.length, 'deployment') }, [
    createElement('span', { class: `${PANEL_CLASS}__status-content ${PANEL_CLASS}__deploys` }, model.deployments.map((entry) => deploymentPill(entry))),
  ]);
  mainClickToggles(main, toggle);
  const row = createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--status`, 'data-health': deploymentHealth(model.deployments) }, [
    createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--muted`, 'aria-hidden': 'true' }, [icon(ICON_ROCKET)]),
    rowLabel('Deployments', 'Deploys'),
    main,
    createElement('span', { class: `${PANEL_CLASS}__right` }, [chevron(open, toggle)]),
  ]);
  if (open) row.setAttribute('data-open', '');
  rowClickToggles(row, toggle);
  if (!open) return [row];
  return [row, slotRow(DEPLOYMENTS_KEY, null, 'list')];
}

/** The Deployments row's list: one line per environment; the open line's host comment renders in the returned slot. */
export function renderDeploymentsList(slot: HTMLElement, model: PanelModel, handlers: PanelHandlers): { readonly nested: HTMLElement | null; readonly open: DeploymentEntry | null } {
  const list = createElement('ul', { class: `${PANEL_CLASS}__rows ${PANEL_CLASS}__rows--sub`, role: 'list' });
  let nested: HTMLElement | null = null;
  let opened: DeploymentEntry | null = null;
  for (const entry of model.deployments) {
    const { row, open } = deploymentLine(entry, model, handlers);
    list.append(row);
    if (!open) continue;
    const sub = nestedSlot();
    list.append(sub.item);
    nested = sub.body;
    opened = entry;
  }
  slot.replaceChildren(list);
  return { nested, open: opened };
}

/**
 * One environment as a line, laid out like a preview's: its state, the mark of what deployed it, the name, then
 * the state in words, who deployed it when that is not the pull request's author, and how many times it was
 * deployed. On the right the run that made it, the run of the last successful deployment while the latest is not
 * one, and the time. A line the host commented on (Vercel's) opens to that comment, whose byline leads to the host's
 * page for the deployment; one without a run or a page offers the deployment itself.
 */
function deploymentLine(entry: DeploymentEntry, model: PanelModel, handlers: PanelHandlers): { readonly row: HTMLElement; readonly open: boolean } {
  const { latest } = entry;
  const mark = deploymentMark(latest);
  const lead = createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--verdict`, 'data-preview-status': DEPLOYMENT_AS_PREVIEW[latest.state], role: 'img', 'aria-label': DEPLOYMENT_STATE_LABEL[latest.state] }, [icon(DEPLOYMENT_GLYPH[latest.state])]);
  const details = [DEPLOYMENT_STATE_LABEL[latest.state]];
  const person = latest.actor !== '' && !/\[bot\]$/i.test(latest.actor) && latest.actor.toLowerCase() !== (model.prAuthor ?? '').toLowerCase();
  if (person) details.push(`by ${latest.actor}`);
  if (entry.count > 1) details.push(plural(entry.count, 'deployment'));
  const name = environmentLabel(latest.environment);
  const mainChildren = [createElement('span', { class: `${PANEL_CLASS}__name`, ...(name === latest.environment ? {} : { title: latest.environment }) }, [name]), createElement('span', { class: `${PANEL_CLASS}__deploy-host` }, [details.join(' · ')])];
  const key = deploymentSubKey(entry);
  const open = entry.comment !== null && model.openSubKey === key;
  const toggle = entry.comment === null ? null : (): void => handlers.onToggleSub(key);
  const main =
    toggle === null
      ? createElement('span', { class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--entry ${PANEL_CLASS}__main--static` }, mainChildren)
      : createElement('button', { type: 'button', class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--entry`, 'aria-expanded': String(open), [ATTR_FOCUS]: `main:sub:${key}` }, mainChildren);
  if (toggle !== null) mainClickToggles(main, toggle);
  const right = createElement('span', { class: `${PANEL_CLASS}__right ${PANEL_CLASS}__right--links` });
  const link = (label: string, href: string, muted: boolean): HTMLElement => {
    const target = linkTargetFor(href);
    return createElement('a', { class: `${PANEL_CLASS}__deploy-link${muted ? ` ${PANEL_CLASS}__deploy-link--muted` : ''}`, href, ...target }, target.target === undefined ? [label] : [`${label} `, icon(ICON_LINK_EXTERNAL)]);
  };
  if (latest.logUrl !== null) right.append(link('Run', latest.logUrl, false));
  else if (entry.page === null && latest.url !== null) right.append(link('Open', latest.url, false));
  if (entry.lastSuccessRun !== null) right.append(link('Last successful deployment', entry.lastSuccessRun, true));
  const time = timeCell(model, latest.anchor);
  if (time !== null) right.append(time);
  if (toggle !== null) right.append(chevron(open, toggle));
  const picture: Avatar[] = mark !== null ? [{ src: mark, bot: true, login: '' }] : latest.actorAvatar !== null ? [{ src: latest.actorAvatar, bot: false, login: latest.actor }] : [];
  const row = createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--sub ${PANEL_CLASS}__row--preview ${PANEL_CLASS}__row--deployment`, 'data-state': latest.state, ...(toggle === null ? {} : { 'data-opens': '' }) }, [lead, avatarStack(picture, name, picture[0]?.bot ?? true), main, right]);
  if (open) row.setAttribute('data-open', '');
  if (toggle !== null) rowClickToggles(row, toggle);
  return { row, open };
}

const RUN_PREVIEW_STATUS: Readonly<Record<CheckState, Preview['status']>> = { success: 'ready', failure: 'failed', queued: 'building', pending: 'building', skipped: 'skipped', neutral: 'unknown' };

/**
 * The head's checks as lines, where the page has no checks section to show (the Overview tab's merge status is a
 * card that opens a panel of its own): the state's glyph, the check's name leading to its Details, GitHub's words.
 */
export function renderCheckRunsList(slot: HTMLElement, runs: readonly RawCheckRun[]): void {
  const order: readonly CheckState[] = ['failure', 'pending', 'queued', 'neutral', 'success', 'skipped'];
  const sorted = [...runs].sort((a, b) => order.indexOf(checkStateOfRun(a)) - order.indexOf(checkStateOfRun(b)) || a.name.localeCompare(b.name));
  const list = createElement('ul', { class: `${PANEL_CLASS}__rows ${PANEL_CLASS}__rows--sub`, role: 'list', [ATTR_CHECK_RUNS]: '' });
  for (const run of sorted) {
    const status = RUN_PREVIEW_STATUS[checkStateOfRun(run)];
    const lead = createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--verdict`, 'data-preview-status': status, role: 'img', 'aria-label': checkStateOfRun(run) }, [icon(PREVIEW_GLYPH[status])]);
    // The partial writes a status's words after a dash ("— Canceled by Ignored Build Step"); the line has its own separator.
    const words = (run.description ?? '').replace(/^[\s—–-]+/, '');
    const main = createElement('span', { class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--entry ${PANEL_CLASS}__main--static` }, [
      createElement('span', { class: `${PANEL_CLASS}__name` }, [run.name]),
      ...(words === '' ? [] : [createElement('span', { class: `${PANEL_CLASS}__deploy-reason`, title: words }, [words])]),
    ]);
    const right = createElement('span', { class: `${PANEL_CLASS}__right ${PANEL_CLASS}__right--links` });
    if (run.detailsUrl !== undefined) right.append(createElement('a', { class: `${PANEL_CLASS}__deploy-link`, href: run.detailsUrl, target: '_blank', rel: 'noreferrer' }, ['Details ', icon(ICON_LINK_EXTERNAL)]));
    list.append(createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--sub ${PANEL_CLASS}__row--preview`, 'data-state': status }, [lead, main, right]));
  }
  if (sorted.length === 0) list.append(createElement('li', { class: `${PANEL_CLASS}__empty` }, ['No checks reported yet.']));
  slot.replaceChildren(list);
}

/* ---- Reports: reporter bots' latest reports ------------------------------- */

const REPORT_GLYPH: Readonly<Record<Report['state'], string>> = {
  failed: ICON_X_CIRCLE_FILL,
  passed: ICON_CHECK_CIRCLE_FILL,
  info: ICON_DOT_FILL,
};

const REPORT_STATE_LABEL: Readonly<Record<Report['state'], string>> = {
  failed: 'Failed',
  passed: 'Passed',
  info: 'Reported',
};

/**
 * A service's mark, framed in the shape of its picture: GitHub squares every
 * App's avatar, but a disc (Chromatic's) or a glyph on a transparent ground
 * (Codex's) showed that square frame around it, so the picture itself decides
 * (`shapeMark`), the page's own rounding (a person's) taken as read.
 */
function markImg(src: string, roundOnPage: boolean): HTMLElement {
  const img = createElement('img', { class: `${PANEL_CLASS}__bot-icon`, src, alt: '', width: '16', height: '16' });
  shapeMark(img, src, roundOnPage);
  return img;
}

/** The one word a report pill says when its words are only a verdict ("Quality Gate passed"): the state, as a bot chip says "clean". */
const REPORT_STATE_WORD: Readonly<Record<Report['state'], string>> = {
  failed: 'failed',
  passed: 'passed',
  info: 'reported',
};

/**
 * One report as a pill, shaped like a bot chip: the reporter's mark, its
 * name, then the project (when the report has one) and the numbers in its
 * own words ("Codecov patch 62.50%", "Chromatic mint 3 changes") or the
 * state word when the words are only a verdict ("Socket passed"), and the
 * state glyph. Clicking it opens the row to that report's line (the comment
 * opens under it), as a bot chip opens its line in the round. A report
 * posted as a check has no comment: its pill is a link to the service's
 * page for it, as a preview pill is to the deployment, and like that one it
 * only opens the link; the row opens from its chevron or its blank space.
 * Short of room the name goes first and the detail after it (`fitChips`),
 * so two Codecov pills still read "patch 62.50%" and "project 80.12%".
 */
function reportPill(entry: Report, model: PanelModel, handlers: PanelHandlers): HTMLElement {
  const subject = entry.project === undefined ? entry.title : `${entry.title} · ${entry.project}`;
  const label = `${subject} · ${entry.headline} · ${REPORT_STATE_LABEL[entry.state]}`;
  const children: Node[] = [];
  const avatar = reportAvatar(entry, model);
  if (avatar !== null) children.push(markImg(avatar.src, avatar.round));
  children.push(createElement('span', { class: `${PANEL_CLASS}__bot-name` }, [entry.title]));
  if (entry.project !== undefined) children.push(createElement('span', { class: `${PANEL_CLASS}__bot-detail ${PANEL_CLASS}__report-project` }, [entry.project]));
  // The pill says the numbers ("4 changes", "✗ 2 ✓ 41"), the line under it the service's sentence; with only a
  // verdict to say, the state's word says it beside the light.
  if (entry.short === undefined) children.push(createElement('span', { class: `${PANEL_CLASS}__bot-detail` }, [entry.headline]));
  else if (entry.short.length === 0) children.push(createElement('span', { class: `${PANEL_CLASS}__bot-detail` }, [REPORT_STATE_WORD[entry.state]]));
  else for (const part of entry.short) children.push(reportPart(part));
  children.push(createElement('span', { class: `${PANEL_CLASS}__health`, 'data-report-state': entry.state, role: 'img', 'aria-label': REPORT_STATE_LABEL[entry.state] }, [icon(REPORT_GLYPH[entry.state])]));
  // The pill's hover card (hovercard.ts, `ATTR_REPORT`) says who reported and what; a native title would open beside it.
  const attrs = { class: `${PANEL_CLASS}__bot ${PANEL_CLASS}__deploy ${PANEL_CLASS}__report`, 'data-state': entry.state, 'aria-label': label, [ATTR_REPORT]: entry.anchor };
  // A link pill is a link and nothing else, as a preview pill is: the click opens the service's page in its tab
  // and leaves the row as it was (`mainClickToggles` and `rowClickToggles` ignore clicks on links for the same reason).
  if (entry.url !== undefined) return createElement('a', { ...attrs, href: entry.url, target: '_blank', rel: 'noreferrer' }, children);
  const pill = createElement('button', { type: 'button', ...attrs }, children);
  pill.addEventListener('click', (event) => {
    event.stopPropagation();
    handlers.onOpenReport(entry.anchor);
  });
  return pill;
}

const PART_GLYPH: Readonly<Record<NonNullable<ReportPart['glyph']>, string>> = { x: ICON_X_CIRCLE_FILL, check: ICON_CHECK_CIRCLE_FILL, dot: ICON_DOT_FILL };

/** One piece of a pill's short form: its glyph in its tone, then the words. */
function reportPart(part: ReportPart): HTMLElement {
  const children: Node[] = [];
  if (part.glyph !== undefined) children.push(createElement('span', { class: `${PANEL_CLASS}__report-glyph`, 'data-tone': part.tone ?? 'muted', 'aria-hidden': 'true' }, [icon(PART_GLYPH[part.glyph])]));
  children.push(createElement('span', {}, [part.text]));
  return createElement('span', { class: `${PANEL_CLASS}__bot-detail ${PANEL_CLASS}__report-part`, ...(part.tone === undefined ? {} : { 'data-tone': part.tone }) }, children);
}

/**
 * The Reports row, shown only when a reporter has posted: a pill per
 * reporter's latest report, red while one reports failures; open, one line
 * per report that opens the comment in place, so the failing tests and
 * their logs are right there.
 */
function reportsRow(model: PanelModel, handlers: PanelHandlers): readonly HTMLElement[] {
  const open = model.openKey === REPORTS_KEY;
  const health: Health = reportsHealth(model.reports.latest);
  const main = createElement('button', { type: 'button', class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--status`, 'aria-expanded': String(open), [ATTR_FOCUS]: `main:${REPORTS_KEY}`, 'aria-label': plural(model.reports.latest.length, 'report') }, [
    createElement('span', { class: `${PANEL_CLASS}__status-content ${PANEL_CLASS}__deploys`, [ATTR_FIT]: '' }, model.reports.latest.map((entry) => reportPill(entry, model, handlers))),
  ]);
  mainClickToggles(main, () => handlers.onToggle(REPORTS_KEY));
  const row = createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--status`, 'data-health': health }, [
    createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--muted`, 'aria-hidden': 'true' }, [icon(ICON_REPORT)]),
    rowLabel(REPORTS_LABEL[0], REPORTS_LABEL[1]),
    main,
    createElement('span', { class: `${PANEL_CLASS}__right` }, [chevron(open, () => handlers.onToggle(REPORTS_KEY))]),
  ]);
  if (open) row.setAttribute('data-open', '');
  rowClickToggles(row, () => handlers.onToggle(REPORTS_KEY));
  if (!open) return [row];
  return [row, slotRow(REPORTS_KEY, null, 'list')];
}

/**
 * One report as a line: state glyph, the reporter's picture, its title and
 * headline, the time, the comment's own ⋯ and a chevron; open
 * (`openSubKey` is its anchor) the comment stands under it as a one-bubble
 * chat. A report posted as a check has no comment: its line names the
 * service and project, Open leads to the service's page for it (the check's
 * Details), as a preview line's Open leads to the deployment, and open it
 * shows the service's whole sentence, which the line cuts short.
 */
function reportLine(entry: Report, model: PanelModel, handlers: PanelHandlers): { readonly row: HTMLElement; readonly open: boolean } {
  const avatar = reportAvatar(entry, model);
  const lead = createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--verdict`, 'data-report-state': entry.state, role: 'img', 'aria-label': REPORT_STATE_LABEL[entry.state] }, [icon(REPORT_GLYPH[entry.state])]);
  const picture = avatarStack(avatar === null ? [] : [{ src: avatar.src, bot: !avatar.round, login: entry.author }], entry.title, true);
  const open = model.openSubKey === entry.anchor;
  const act = (): void => handlers.onToggleSub(entry.anchor);
  const main = createElement('button', { type: 'button', class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--entry`, 'aria-expanded': String(open), [ATTR_FOCUS]: `main:sub:${entry.anchor}` }, [
    createElement('span', { class: `${PANEL_CLASS}__name` }, [entry.title]),
    ...(entry.url !== undefined && entry.project !== undefined ? [createElement('span', { class: `${PANEL_CLASS}__deploy-host` }, [entry.project])] : []),
    createElement('span', { class: `${PANEL_CLASS}__preview` }, [entry.headline]),
  ]);
  mainClickToggles(main, act);
  const right = createElement('span', { class: `${PANEL_CLASS}__right` });
  if (entry.url !== undefined) right.append(createElement('a', { class: `${PANEL_CLASS}__deploy-link`, href: entry.url, target: '_blank', rel: 'noreferrer' }, ['Open ', icon(ICON_LINK_EXTERNAL)]));
  const time = timeCell(model, entry.anchor);
  if (time !== null) right.append(time);
  if (entry.url === undefined) right.append(controlSlot(entry.anchor, true));
  right.append(chevron(open, act));
  const row = createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--sub ${PANEL_CLASS}__row--report`, 'data-geld-sub': entry.anchor, 'data-state': entry.state }, [lead, picture, main, right]);
  if (open) row.setAttribute('data-open', '');
  if (model.viewingAnchor === entry.anchor) row.setAttribute('data-viewing', '');
  rowClickToggles(row, act);
  return { row, open };
}

/** A note's mark: the page's picture for its bot when it has one, else GitHub's for the bot's App. */
function noteMark(note: AgentNote, model: PanelModel): string | null {
  if (note.bot === null) return null;
  const bot = botById(note.bot);
  return model.botIconFor(note.bot) ?? (bot === null ? null : botAppAvatar(bot, 40));
}

/** A note's picture, dashed when the description no longer has the note (it is only in its history). */
function notePicture(note: AgentNote, model: PanelModel): HTMLElement {
  const src = noteMark(note, model);
  const picture = avatarStack(src === null ? [] : [{ src, bot: true, login: '' }], note.name, true);
  if (!note.present) for (const mark of picture.querySelectorAll(`.${PANEL_CLASS}__avatar`)) mark.setAttribute('data-past', '');
  return picture;
}

/**
 * One agent's note as a pill, as a bot's verdict or a report is one: its mark and name, opening the row to its line.
 * A note the description no longer has (only in its history) is dashed, as a pill with nothing of its own to show is.
 */
function notePill(note: AgentNote, model: PanelModel, handlers: PanelHandlers): HTMLElement {
  const src = noteMark(note, model);
  const children: Node[] = [];
  if (src !== null) children.push(markImg(src, false));
  children.push(createElement('span', { class: `${PANEL_CLASS}__bot-name` }, [note.name]));
  const label = note.present ? `${note.name}’s note` : `${note.name}’s note, not in the current description`;
  // Its hover card (hovercard.ts, `ATTR_NOTE`) previews the note, as the line's does; a native title would open beside it.
  const pill = createElement('button', { type: 'button', class: `${PANEL_CLASS}__bot ${PANEL_CLASS}__note-pill`, 'aria-label': label, [ATTR_NOTE]: note.id, ...(note.present ? {} : { 'data-past': '' }) }, children);
  pill.addEventListener('click', (event) => {
    event.stopPropagation();
    handlers.onOpenNote(note.id);
  });
  return pill;
}

/**
 * The Agent notes row, under Review bots: what agents and review bots wrote into the description (CodeRabbit's
 * summary, Cursor's badges, a Bugbot risk note), a pill per agent. It starts closed; open, one line per agent, each
 * opening to the note as the description has it, with its history a click away.
 */
function agentNotesRow(model: PanelModel, handlers: PanelHandlers): readonly HTMLElement[] {
  const open = model.openKey === AGENT_NOTES_KEY;
  const toggle = (): void => handlers.onToggle(AGENT_NOTES_KEY);
  const content: Node[] = model.agentNotes.map((note) => notePill(note, model, handlers));
  if (model.agentNotesReading) content.push(ingestingMark('Still reading the description’s edit history'));
  const main = createElement('button', { type: 'button', class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--status`, 'aria-expanded': String(open), [ATTR_FOCUS]: `main:${AGENT_NOTES_KEY}`, 'aria-label': plural(model.agentNotes.length, 'agent note') }, [
    createElement('span', { class: `${PANEL_CLASS}__status-content ${PANEL_CLASS}__deploys`, [ATTR_FIT]: '' }, content),
  ]);
  mainClickToggles(main, toggle);
  const row = createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--status` }, [
    createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--muted`, 'aria-hidden': 'true' }, [icon(ICON_NOTE)]),
    rowLabel('Agent notes', 'Notes'),
    main,
    createElement('span', { class: `${PANEL_CLASS}__right` }, [chevron(open, toggle)]),
  ]);
  if (open) row.setAttribute('data-open', '');
  rowClickToggles(row, toggle);
  if (!open) return [row];
  return [row, slotRow(AGENT_NOTES_KEY, null, 'list')];
}

/** The key a note's line opens under (`openSubKey`). */
export function noteSubKey(id: string): string {
  return `note:${id}`;
}

/**
 * One tool's note as a line, on a bot line's grid: what it says at a glance (a note's speech bubble, a warning's
 * triangle), its mark, its name and the note's first line, a clock for its history when it has read more than one
 * way (or is only in the past), and a chevron. A note the description no longer has wears a dashed mark.
 */
function noteLine(note: AgentNote, model: PanelModel, handlers: PanelHandlers): { readonly row: HTMLElement; readonly open: boolean } {
  const key = noteSubKey(note.id);
  const tone = noteTone(note);
  const lead = createElement(
    'span',
    { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--verdict`, ...(tone.kind === 'warning' ? { 'data-health': 'warn' } : {}), role: 'img', 'aria-label': tone.label, title: tone.label },
    [icon(tone.kind === 'warning' ? ICON_ALERT : ICON_COMMENT)],
  );
  const open = model.openSubKey === key;
  const act = (): void => handlers.onToggleSub(key);
  const main = createElement('button', { type: 'button', class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--entry`, 'aria-expanded': String(open), [ATTR_FOCUS]: `main:sub:${key}` }, [
    createElement('span', { class: `${PANEL_CLASS}__name` }, [note.name]),
    createElement('span', { class: `${PANEL_CLASS}__preview` }, note.present ? inlineText(note.preview) : ['Not in the current description']),
  ]);
  mainClickToggles(main, act);
  const right = createElement('span', { class: `${PANEL_CLASS}__right` });
  if (note.versions.length > 1 || !note.present) {
    const words = `${note.name}’s note history`;
    const history = createElement('button', { type: 'button', class: `${PANEL_CLASS}__chevron ${PANEL_CLASS}__note-history`, 'aria-label': words, title: words }, [icon(ICON_HISTORY)]);
    history.addEventListener('click', (event) => {
      event.stopPropagation();
      handlers.onNoteHistory(note.id);
    });
    right.append(history);
  } else {
    right.append(createElement('span', { class: `${PANEL_CLASS}__spacer`, 'aria-hidden': 'true' }));
  }
  right.append(chevron(open, act));
  const row = createElement('li', { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--sub ${PANEL_CLASS}__row--note`, 'data-geld-sub': key, ...(note.present ? {} : { 'data-past': '' }) }, [lead, notePicture(note, model), main, right]);
  if (open) row.setAttribute('data-open', '');
  rowClickToggles(row, act);
  return { row, open };
}

/**
 * The Agent notes row's list: one line per tool. The open line's note stands under it, as the description has it,
 * or for a note only in the past, a line leading to its history.
 */
export function renderAgentNotesList(slot: HTMLElement, model: PanelModel, handlers: PanelHandlers, copyOf: (note: AgentNote) => readonly Node[]): void {
  const list = createElement('ul', { class: `${PANEL_CLASS}__rows ${PANEL_CLASS}__rows--sub`, role: 'list' });
  for (const note of model.agentNotes) {
    const { row, open } = noteLine(note, model, handlers);
    list.append(row);
    if (!open) continue;
    const sub = nestedSlot();
    list.append(sub.item);
    if (note.present) {
      sub.body.append(createElement('div', { class: `markdown-body ${PANEL_CLASS}__note-body` }, copyOf(note)));
      continue;
    }
    const past = createElement('button', { type: 'button', class: `${PANEL_CLASS}__note-past` }, ['See past versions']);
    past.addEventListener('click', () => handlers.onNoteHistory(note.id));
    sub.body.append(createElement('p', { class: `${PANEL_CLASS}__note-gone` }, [`No ${note.name} note in the current description. `, past]));
  }
  slot.replaceChildren(list);
}

/** What a check's report says in full, under its line: the service's sentence (the line's Open is the way to its page). */
function reportDetail(entry: Report): HTMLElement {
  return createElement('p', { class: `${PANEL_CLASS}__report-detail` }, [entry.headline]);
}

/** The reporter's mark: the comment's avatar (a bot's, square) for a bot's report, the check's avatar in its shape for a check's. */
function reportAvatar(entry: Report, model: PanelModel): CheckAvatar | null {
  if (entry.url !== undefined) return model.checkAvatarFor(entry.reporter, entry.anchor.replace(/^check:/, ''));
  const src = model.avatarForAnchor(entry.anchor);
  return src === null ? null : { src, round: false };
}

/**
 * One bot as a line under the Review bots row: the verdict's light, the
 * bot's mark, its name and detail ("4/5 · 1 issue"), the summary's first
 * line and how many threads the run opened, the time, the comment's own ⋯
 * and a chevron; open (`openSubKey` is its anchor) the summary stands under
 * it as a one-bubble chat with the run's threads linked at its foot. A bot
 * without a summary but with threads points at its first thread, as a
 * wordless review does; one with neither is a line with nothing to open.
 */
function botLine(line: BotLine, model: PanelModel, handlers: PanelHandlers, reserveChevron: boolean): { readonly row: HTMLElement; readonly open: boolean } {
  const { bot } = line;
  const look = botLook(bot, model);
  const health = look.health;
  const current = isCurrent(bot, model.meta.headSha);
  const label = `${look.label}${current ? '' : ' (earlier commit)'}`;
  const lead = createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--verdict`, 'data-health': health, role: 'img', 'aria-label': label, title: label }, [icon(look.glyph)]);
  const iconSrc = model.botIconFor(bot.id) ?? line.avatarSrc;
  const picture = avatarStack(iconSrc === null ? [] : [{ src: iconSrc, bot: true, login: bot.login }], botTitle(bot.id, bot.login), true);
  const opens = line.anchor !== null;
  const firstThread = line.threads[0]?.anchor ?? null;
  const goes = !opens && firstThread !== null;
  const open = opens && model.openSubKey === line.anchor;
  const act = (): void => {
    if (opens && line.anchor !== null) handlers.onToggleSub(line.anchor);
    else if (firstThread !== null) handlers.onOpenAnchor(firstThread);
  };
  const mainChildren: Node[] = [
    createElement('span', { class: `${PANEL_CLASS}__name`, ...whoAttributes(bot.login, true) }, [botTitle(bot.id, bot.login)]),
    createElement('span', { class: `${PANEL_CLASS}__bot-detail ${PANEL_CLASS}__bot-line-detail` }, [look.detail]),
  ];
  if (line.preview !== '') mainChildren.push(createElement('span', { class: `${PANEL_CLASS}__preview` }, inlineText(line.preview)));
  if (line.threads.length > 0) mainChildren.push(createElement('span', { class: `${PANEL_CLASS}__pill` }, [plural(line.threads.length, 'thread')]));
  const focusKey = goes ? `main:ptr:bot:${bot.id}` : `main:sub:${line.anchor ?? `bot:${bot.id}`}`;
  const main =
    opens || goes
      ? createElement('button', { type: 'button', class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--entry`, ...(opens ? { 'aria-expanded': String(open) } : {}), [ATTR_FOCUS]: focusKey }, mainChildren)
      : createElement('span', { class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--entry ${PANEL_CLASS}__main--static`, [ATTR_FOCUS]: focusKey }, mainChildren);
  if (opens || goes) mainClickToggles(main, act);
  const right = createElement('span', { class: `${PANEL_CLASS}__right` });
  const lineTime = line.anchor === null ? null : commentTime(model, line.anchor, line.time);
  if (lineTime !== null) right.append(lineTime);
  const spacer = (): HTMLElement => createElement('span', { class: `${PANEL_CLASS}__spacer`, 'aria-hidden': 'true' });
  if (opens && line.anchor !== null) right.append(controlSlot(line.anchor, true), chevron(open, act));
  else if (goes) {
    if (reserveChevron) right.append(spacer());
    right.append(pointerChevron(act));
  } else if (reserveChevron) right.append(spacer(), spacer());
  const row = createElement(
    'li',
    { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--sub ${PANEL_CLASS}__row--bot-line`, 'data-geld-sub': line.anchor ?? `bot:${bot.id}`, 'data-health': health, ...(current ? {} : { 'data-current': 'false' }), ...(goes ? { 'data-pointer': '' } : {}) },
    [lead, picture, main, right],
  );
  if (open) row.setAttribute('data-open', '');
  if (line.anchor !== null && model.viewingAnchor === line.anchor) row.setAttribute('data-viewing', '');
  if (opens || goes) rowClickToggles(row, act);
  return { row, open };
}

/**
 * The Review bots row's list: one line per bot, in the chips' order. The
 * open line's summary renders in the returned slot (`openComment` names it;
 * `openLine` is its line, for the threads to link).
 */
export function renderBotsList(slot: HTMLElement, model: PanelModel, handlers: PanelHandlers): { readonly nested: HTMLElement | null; readonly openLine: BotLine | null } {
  const list = createElement('ul', { class: `${PANEL_CLASS}__rows ${PANEL_CLASS}__rows--sub`, role: 'list' });
  let nested: HTMLElement | null = null;
  let openLine: BotLine | null = null;
  const reserve = model.botLines.some((line) => line.anchor !== null);
  for (const line of model.botLines) {
    const { row, open } = botLine(line, model, handlers, reserve);
    list.append(row);
    if (!open) continue;
    const sub = nestedSlot();
    list.append(sub.item);
    nested = sub.body;
    openLine = line;
  }
  slot.replaceChildren(list);
  return { nested, openLine };
}

/**
 * The Reports row's list: one line per latest report. An open check report
 * shows its detail here; an open comment report's comment renders in the
 * returned slot (`openComment` names it; null when the open line is a check's).
 */
export function renderReportsList(slot: HTMLElement, model: PanelModel, handlers: PanelHandlers): { readonly nested: HTMLElement | null; readonly openComment: string | null } {
  const list = createElement('ul', { class: `${PANEL_CLASS}__rows ${PANEL_CLASS}__rows--sub`, role: 'list' });
  let nested: HTMLElement | null = null;
  let openComment: string | null = null;
  for (const entry of model.reports.latest) {
    const { row, open } = reportLine(entry, model, handlers);
    list.append(row);
    if (!open) continue;
    const sub = nestedSlot();
    list.append(sub.item);
    if (entry.url !== undefined) {
      sub.body.append(reportDetail(entry));
    } else {
      nested = sub.body;
      openComment = entry.anchor;
    }
  }
  slot.replaceChildren(list);
  return { nested, openComment };
}

/**
 * The Previews row's list: one line per current preview, then the earlier pushes' behind a heading. The open line's
 * host comment renders in the returned slot (`open` names its preview).
 */
export function renderPreviewsList(slot: HTMLElement, model: PanelModel, handlers: PanelHandlers): { readonly nested: HTMLElement | null; readonly open: Preview | null } {
  const list = createElement('ul', { class: `${PANEL_CLASS}__rows ${PANEL_CLASS}__rows--sub`, role: 'list' });
  let nested: HTMLElement | null = null;
  let opened: Preview | null = null;
  const add = (entry: Preview): void => {
    const { row, open } = previewLine(entry, model, handlers);
    list.append(row);
    if (!open) return;
    const sub = nestedSlot();
    list.append(sub.item);
    nested = sub.body;
    opened = entry;
  };
  for (const entry of model.previews.latest) add(entry);
  if (model.previews.archived.length > 0) {
    const open = model.archivedPreviewsOpen;
    const button = createElement('button', { type: 'button', class: `${PANEL_CLASS}__notes-btn ${PANEL_CLASS}__notes-btn--commits`, 'aria-expanded': String(open), [ATTR_FOCUS]: 'notes:previews' }, [
      icon(ICON_HISTORY),
      createElement('span', {}, [`${plural(model.previews.archived.length, 'archived preview')} from earlier pushes`]),
      icon(ICON_CHEVRON_DOWN),
    ]);
    button.addEventListener('click', () => handlers.onToggleArchivedPreviews());
    list.append(createElement('li', { class: `${PANEL_CLASS}__subhead ${PANEL_CLASS}__notes`, 'data-open': String(open) }, [button]));
    if (open) for (const entry of model.previews.archived) add(entry);
  }
  slot.replaceChildren(list);
  return { nested, open: opened };
}

const ENTRY_GLYPH: Readonly<Record<Exclude<ReviewEntryState, 'thread'>, string>> = {
  approved: ICON_CHECK_CIRCLE_FILL,
  changes_requested: ICON_X_CIRCLE_FILL,
  commented: ICON_COMMENT,
  dismissed: ICON_COMMENT,
  comment: ICON_COMMENT,
  awaiting: ICON_DOT_FILL,
};

/** "2 approved", "1 requested changes" — GitHub's own words; nothing is "rejected". */
const REVIEWER_GROUP_WORD: Readonly<Record<ReviewerGroupState, string>> = {
  approved: 'approved',
  changes_requested: 'requested changes',
  commented: 'commented',
  awaiting: 'awaiting',
};

const ENTRY_LABEL: Readonly<Record<ReviewEntryState, string>> = {
  approved: 'Approved',
  changes_requested: 'Requested changes',
  commented: 'Reviewed',
  dismissed: 'Review dismissed',
  comment: 'Commented',
  thread: 'Review thread',
  awaiting: 'Awaiting review',
};


/**
 * The Reviews row's list is an index of people's reviews: one line per
 * verdict, remark or pending request (state glyph, avatar, name, the first
 * line, how many threads it came with, the time) pointing at the round where
 * it opens. Threads are not listed here: each is a row in its round, counted
 * on its review's line. Nothing opens in this list, so it never repeats a
 * conversation the rounds already hold.
 */
export function renderCommentsList(slot: HTMLElement, model: PanelModel, handlers: PanelHandlers): void {
  const list = createElement('ul', { class: `${PANEL_CLASS}__rows ${PANEL_CLASS}__rows--sub`, role: 'list' });
  const entries = orderEntries(model.comments.filter((entry) => entry.state !== 'thread'));
  if (entries.length === 0) list.append(createElement('li', { class: `${PANEL_CLASS}__empty` }, [model.ingesting ? 'Reading reviews…' : 'No reviews yet.']));
  for (const entry of entries) list.append(entryRow(entry, model, handlers, true, 'pointer').row);
  // Lines are still arriving from the timeline (the verdicts above are whole: the sidebar's).
  if (model.ingesting && entries.length > 0) list.append(createElement('li', { class: `${PANEL_CLASS}__empty ${PANEL_CLASS}__empty--ingesting` }, [ingestingMark('Still reading the timeline'), 'Reading the rest of the timeline…']));
  slot.replaceChildren(list);
}

/**
 * One line for a review verdict, a person's remark or a bot's run summary:
 * state glyph, avatar, name, the first line, then the time, GitHub's own ⋯
 * (worn from the comment) and a chevron. In a round the line opens to its
 * one-bubble chat (`openSubKey` is its anchor); as a `pointer` (the Reviews
 * index) it takes the reader to that round instead. `reserveChevron`: some
 * sibling line has a chevron, so a line without one leaves that square blank
 * and its ⋯ and time stay in the column.
 */
function entryRow(entry: ReviewEntry, model: PanelModel, handlers: PanelHandlers, reserveChevron = false, mode: 'open' | 'pointer' = 'open'): { readonly row: HTMLElement; readonly open: boolean } {
  const pointer = mode === 'pointer';
  const threadCount = entry.threads?.length ?? 0;
  // A verdict without words but with threads is a way to them: in its round the line points at its first thread
  // (the others stand right beside it), so a review is never a dead line. A pending request is a fact, not a
  // conversation: nothing to open, nowhere to go.
  const opens = !pointer && entryOpens(entry);
  // A line the sidebar alone vouches for (the review's row is not on the page yet) has nowhere to go either.
  const goes = entry.state !== 'awaiting' && !isProvisional(entry) && (pointer || (!opens && isVerdict(entry) && threadCount > 0));
  const open = opens && model.openSubKey === entry.anchor;
  const bot = /\[bot\]$/i.test(entry.author);
  const lead =
    entry.state === 'thread'
      ? (() => {
          const status = createElement(
            'button',
            { type: 'button', class: `${PANEL_CLASS}__status`, 'aria-label': entry.done ? 'Unresolve' : 'Resolve', title: entry.done ? 'Unresolve conversation' : 'Resolve conversation', 'aria-pressed': String(entry.done), [ATTR_FOCUS]: `status:sub:${entry.anchor}` },
            [icon(entry.done ? ICON_CHECK_CIRCLE_FILL : ICON_CIRCLE)],
          );
          status.addEventListener('click', (event) => {
            event.stopPropagation();
            handlers.onResolveAnchor(entry.anchor, !entry.done);
          });
          return status;
        })()
      : entry.lane === 'finding'
        ? createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--verdict`, 'data-verdict': 'finding', title: 'A finding to act on', role: 'img', 'aria-label': 'A finding to act on' }, [icon(ICON_ALERT)])
        : createElement('span', { class: `${PANEL_CLASS}__status ${PANEL_CLASS}__status--verdict`, 'data-verdict': entry.state, title: ENTRY_LABEL[entry.state], role: 'img', 'aria-label': ENTRY_LABEL[entry.state] }, [icon(ENTRY_GLYPH[entry.state])]);
  const firstThread = entry.threads?.[0]?.anchor ?? null;
  const act = (): void => {
    if (pointer) handlers.onOpenAnchor(entry.anchor);
    else if (goes && firstThread !== null) handlers.onOpenAnchor(firstThread);
    else handlers.onToggleSub(entry.anchor);
  };
  const mainChildren: Node[] = [createElement('span', { class: `${PANEL_CLASS}__name`, ...whoAttributes(entry.author, bot) }, [bot ? botTitle(resolveBotId(entry.author) ?? `custom:${entry.author}`, entry.author) : entry.author])];
  // A verdict without words shows only the name: the glyph already says approved / requested changes.
  if (entry.preview !== '') mainChildren.push(createElement('span', { class: `${PANEL_CLASS}__preview` }, inlineText(entry.preview)));
  else if (entry.state === 'awaiting') mainChildren.push(createElement('span', { class: `${PANEL_CLASS}__preview ${PANEL_CLASS}__preview--verdict` }, ['awaiting review']));
  if (entry.replies > 0) mainChildren.push(createElement('span', { class: `${PANEL_CLASS}__pill` }, [plural(entry.replies, 'reply', 'replies')]));
  // How many threads the review (or a bot's run summary) came with: they are rows of their own in its round, this is the count.
  if ((isVerdict(entry) || entry.state === 'comment') && threadCount > 0) mainChildren.push(createElement('span', { class: `${PANEL_CLASS}__pill` }, [plural(threadCount, 'thread')]));
  const focusKey = goes ? `main:ptr:${entry.anchor}` : `main:sub:${entry.anchor}`;
  const main =
    opens || goes
      ? createElement('button', { type: 'button', class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--entry`, ...(opens ? { 'aria-expanded': String(open) } : {}), [ATTR_FOCUS]: focusKey }, mainChildren)
      : createElement('span', { class: `${PANEL_CLASS}__main ${PANEL_CLASS}__main--entry ${PANEL_CLASS}__main--static`, [ATTR_FOCUS]: focusKey }, mainChildren);
  if (opens || goes) mainClickToggles(main, act);
  const right = createElement('span', { class: `${PANEL_CLASS}__right` });
  const entryTime = commentTime(model, entry.anchor, entry.time);
  if (entryTime !== null) right.append(entryTime);
  // The times read as one column: a line with fewer squares after its time than a sibling leaves the missing
  // ones blank. In a round an opening line has a ⋯ and a chevron (two squares); in the Reviews index every line
  // that goes somewhere has one chevron and nothing else.
  const spacer = (): HTMLElement => createElement('span', { class: `${PANEL_CLASS}__spacer`, 'aria-hidden': 'true' });
  // In the Reviews index a person's verdict wears a ⋯ (dismiss, ask again, show in timeline, copy link), so every
  // line there has two squares: the ⋯ or its blank, then the chevron or its blank.
  const reviewMenu = pointer && !bot && isVerdict(entry) && !isProvisional(entry) ? reviewActions(entry, model, handlers) : null;
  const siblingSquares = reserveChevron ? 2 : 0;
  if (pointer) {
    right.append(reviewMenu ?? spacer());
    if (goes) right.append(pointerChevron(act));
    else if (siblingSquares === 2) right.append(spacer());
  } else if (goes) {
    // A verdict with threads beside reviews with comments: the ⋯ square stays blank, the chevron lines up.
    if (siblingSquares === 2) right.append(spacer());
    right.append(pointerChevron(act));
  } else if (entry.hasBody) {
    right.append(controlSlot(entry.anchor, true), chevron(open, act));
  } else {
    for (let square = 0; square < siblingSquares; square += 1) right.append(spacer());
  }
  const row = createElement(
    'li',
    { class: `${PANEL_CLASS}__row ${PANEL_CLASS}__row--sub`, 'data-geld-sub': entry.anchor, 'data-state': entry.state === 'thread' ? (entry.done ? 'done' : 'open') : entry.state, ...(goes ? { 'data-pointer': '' } : {}) },
    [lead, avatarStack(entry.avatarSrc === null ? [] : [{ src: entry.avatarSrc, bot, login: entry.author }], entry.author, bot), main, right],
  );
  if (open) row.setAttribute('data-open', '');
  // The line holding the comment the URL points at wears the target ring with its slot, as the item rows do.
  if (!pointer && model.viewingAnchor === entry.anchor) row.setAttribute('data-viewing', '');
  if (opens || goes) rowClickToggles(row, act);
  return { row, open };
}

/**
 * The ⋯ on a person's verdict in the Reviews index: what GitHub lets the
 * reader do with it (dismiss it — GitHub asks the reason in its own dialog —
 * or ask the reviewer again) and the two ways to it (the timeline, a link).
 */
function reviewActions(entry: ReviewEntry, model: PanelModel, handlers: PanelHandlers): HTMLElement {
  const entries: MenuEntry[] = [];
  // GitHub acts on a person's current verdict; an earlier one of theirs in the list (approved, then changes
  // requested) is history and offers neither action, or the dismissal would land on the newer review.
  const current = model.reviewerStatuses.find((status) => status.login.toLowerCase() === entry.author.toLowerCase())?.anchor === entry.anchor;
  if (current && model.canDismissReviews && (entry.state === 'approved' || entry.state === 'changes_requested')) entries.push({ label: 'Dismiss review', onSelect: () => handlers.onDismissReview(entry.author) });
  if (current && model.canRequestReviewers) entries.push({ label: 'Re-request review', onSelect: () => handlers.onReRequestReview(entry.author) });
  entries.push({ label: 'Show in timeline', onSelect: () => handlers.onShowInTimeline(entry.anchor) });
  entries.push({ label: 'Copy link', onSelect: () => handlers.onCopyLink(entry.anchor) });
  return menu(entries, `review:${entry.anchor}`);
}

/** Lines with something to open (or to go to) first, then bare verdicts and pending requests; each run keeps its timeline order. */
function orderEntries(entries: readonly ReviewEntry[]): readonly ReviewEntry[] {
  const holds = (entry: ReviewEntry): boolean => entry.hasBody || (entry.threads?.length ?? 0) > 0;
  return [...entries.filter(holds), ...entries.filter((entry) => !holds(entry))];
}

function signatureOf(model: PanelModel): string {
  return JSON.stringify({
    freshness: model.freshness,
    truncated: model.truncated,
    openKey: model.openKey,
    openFolded: openRowFolded(model),
    fullTimeline: model.fullTimeline,
    compacting: model.compacting,
    nudge: model.nudge,
    viewingAnchor: model.viewingAnchor,
    generatedAt: model.meta.generatedAt,
    headSha: model.meta.headSha,
    items: model.meta.items.map(
      (item) =>
        `${item.id}:${item.status}:${item.title}:${item.path ?? ''}:${item.context ?? ''}:${model.fixFor(item)?.text ?? ''}:${model.avatarsFor(item).map((entry) => entry.src).join(',')}:${model.resolvable(item) ? 'r' : ''}:${item.rewritten ? 'ai' : ''}:${item.sources[0] === undefined ? '' : `${model.timeFor(item.sources[0].anchor)}:${model.myReactionFor(item.sources[0].anchor) ?? ''}`}`,
    ),
    hiddenCount: model.hiddenCount,
    sinceLastVisit: model.sinceLastVisit === null ? '' : `${model.sinceLastVisit.href}:${model.sinceLastVisit.commits}`,
    pending: [...model.aiPending].sort(),
    ai: model.ai,
    tldr: model.meta.summary?.tldr ?? '',
    triage: model.triage,
    bots: model.meta.bots.map((bot) => `${bot.id}:${bot.verdict}:${bot.count ?? ''}:${bot.score ?? ''}:${bot.severity ?? ''}:${bot.reviewedSha}:${bot.sourceId ?? ''}`),
    botRequests: [...model.botRequests].map(([id, state]) => `${id}:${state.kind === 'starting' ? 'starting' : state.reason}`),
    reviewers: model.meta.reviewers.map((reviewer) => `${reviewer.login}:${reviewer.state}`),
    folds: model.folds.map((fold) => `${fold.key}:${fold.label}:${(fold.refs ?? []).join(' ')}:${fold.section}:${fold.count}:${fold.avatarSrc ?? ''}:${fold.time}:${fold.at ?? ''}:${fold.closure?.preview ?? ''}:${fold.headline === undefined ? '' : `${fold.headline.kind}${fold.headline.actor}${fold.headline.target ?? ''}${fold.headline.avatarSrc ?? ''}`}`),
    batches: model.batches.map((batch) => `${batch.key}:${batch.items.map((item) => `${item.id}${item.status}`).join(',')}:${batch.comments.map((entry) => `${entry.anchor}${entry.preview}${entry.time}${(entry.threads ?? []).map((thread) => `${thread.anchor}${thread.done ? 'd' : 'o'}`).join('')}`).join(',')}:${batch.reviews.map((entry) => `${entry.anchor}${entry.state}${(entry.threads ?? []).map((thread) => `${thread.anchor}${thread.done ? 'd' : 'o'}`).join('')}`).join(',')}:${batch.commits.length}/${batch.commitCount}/${batch.forcePushes}:${batch.ciGlyph ?? ''}:${batch.previews.map((entry) => `${entry.anchor}${entry.status}${entry.url ?? ''}`).join(',')}:${batch.time}:${batch.avatars.map((a) => a.src).join(',')}`),
    grouping: model.grouping,
    view: model.view,
    intro: model.intro,
    openCommits: [...model.openCommits].sort(),
    openPreviews: [...model.openPreviews].sort(),
    reports: model.reports.latest.map((entry) => `${entry.anchor}${entry.state}${entry.headline}${entry.project ?? ''}${(entry.short ?? []).map((part) => part.text).join('|')}`),
    requestable: model.requestable.map((bot) => `${bot.id}:${bot.presence}:${bot.trigger}:${model.botIconFor(bot.id) ?? ''}`),
    botLines: model.botLines.map((line) => `${line.bot.id}:${line.anchor ?? ''}:${line.preview}:${line.time}:${line.avatarSrc ?? ''}:${line.threads.map((thread) => `${thread.anchor}${thread.done ? 'd' : 'o'}`).join('|')}`),
    agentNotes: model.agentNotes.map((note) => `${note.id}:${note.present ? 'now' : 'past'}:${note.preview}:${note.versions.length}:${noteMark(note, model) ?? ''}`),
    agentNotesReading: model.agentNotesReading,
    checks: model.checks,
    requiredFailing: model.requiredFailing,
    workflowApproval: model.workflowApproval,
    previews: [...model.previews.latest, ...model.previews.archived].map((entry) => `${entry.anchor}:${entry.host}:${entry.project}:${entry.status}:${entry.url ?? ''}:${entry.inspectUrl ?? ''}:${model.avatarForAnchor(entry.anchor) ?? ''}`),
    archivedPreviewsOpen: model.archivedPreviewsOpen,
    deployments: model.deployments.map((entry) => `${entry.latest.anchor}:${entry.latest.environment}:${entry.latest.state}:${entry.latest.url ?? ''}:${entry.latest.logUrl ?? ''}:${entry.latest.actor}:${deploymentMark(entry.latest) ?? ''}:${entry.count}:${entry.page ?? ''}:${entry.comment ?? ''}:${entry.lastSuccessRun ?? ''}`),
    previewLinks: [...model.previews.latest, ...model.previews.archived].map((entry) => {
      const links = model.previewLinks(entry);
      return `${links.href ?? ''}:${links.lastSuccess ?? ''}`;
    }),
    prAuthor: model.prAuthor,
    ring: model.checksRing?.outerHTML.length ?? 0,
    reviews: model.reviews,
    comments: model.comments.map((entry) => `${entry.anchor}:${entry.state}:${entry.done ? 'd' : 'o'}:${entry.preview}:${entry.time}:${entry.replies}:${entry.myReaction ?? ''}:${entry.avatarSrc ?? ''}:${entry.parent ?? ''}:${(entry.threads ?? []).map((thread) => `${thread.anchor}${thread.done ? 'd' : 'o'}`).join('|')}`),
    reviewerGroups: model.reviewerGroups.map((group) => `${group.state}:${group.reviewers.map((reviewer) => `${reviewer.login}${reviewer.src}`).join(',')}`),
    reviewerStatuses: model.reviewerStatuses.map((status) => `${status.login}:${status.verdict ?? ''}:${status.awaiting ? 'a' : ''}:${status.anchor ?? ''}`),
    blocked: model.blockedKey,
    hiddenPeople: model.hiddenPeople.map((person) => `${person.login}:${person.peeking ? 'p' : ''}:${person.verdict ?? ''}:${person.github === null ? '' : `${person.github.reason}:${person.github.unhide ? 'u' : ''}`}:${person.rule ?? ''}:${person.blocked.org ? 'o' : ''}${person.blocked.personal ? 'y' : ''}:${person.avatarSrc ?? ''}`),
    canRequestReviewers: model.canRequestReviewers,
    canDismissReviews: model.canDismissReviews,
    ingesting: model.ingesting,
    openSubKey: model.openSubKey,
    openSources: [...model.openSources].sort(),
    chatFixes: model.chatFixes,
    refs: model.refsVersion,
    edits: model.editsVersion,
    running: model.running,
    icons: model.meta.bots.map((bot) => model.botIconFor(bot.id) ?? ''),
  });
}

/**
 * The description's bordered card. The panel is inserted right after it,
 * inside the same column, so the two read as one box.
 */
export function descriptionCard(): HTMLElement | null {
  const overview = overviewDescription();
  if (overview !== null) return overview;
  const classic =
    document.querySelector<HTMLElement>('.js-discussion > .js-timeline-item .timeline-comment') ??
    document.querySelector<HTMLElement>('#discussion_bucket .js-comment-container .timeline-comment');
  if (classic !== null) return classic;
  const react = document.querySelector<HTMLElement>('[data-testid="issue-body"]');
  if (react !== null) return react.closest<HTMLElement>('[data-testid="issue-body-viewer"], [class*="IssueBody"]') ?? react;
  return document.querySelector<HTMLElement>('.timeline-comment');
}

export interface MountedPanel {
  readonly root: HTMLElement;
  /** Body of the open row's slot, or null when nothing is open. */
  readonly slot: HTMLElement | null;
}

/**
 * Put `node` where `target` is, keeping what a plain move loses: a scroll
 * box's position and running animations (`Element.moveBefore`, Chrome 133+;
 * elsewhere a plain move, which is what happened before anyway).
 */
function movePreservingState(node: HTMLElement, target: HTMLElement): void {
  const parent = target.parentElement;
  if (parent === null) return;
  const mover: unknown = Reflect.get(parent, 'moveBefore');
  if (typeof mover === 'function') {
    try {
      Reflect.apply(mover, parent, [node, target]);
      target.remove();
      return;
    } catch {
      // Fall through to a plain move.
    }
  }
  target.replaceWith(node);
}

/** On the panel root: what was open when it was built, so a held rebuild can tell a click from late content. */
const ATTR_OPEN = 'data-geld-review-open';

interface CardGeometry {
  /** The gap the Overview's column leaves between its boxes, which the panel takes back; null on the conversation. */
  readonly columnGap: string | null;
  /** The description card may hang past the timeline rail (`ml-n3`); the panel shares its horizontal geometry. */
  readonly cardMargins: { readonly left: string; readonly right: string };
}

let cardGeometries = new WeakMap<Element, CardGeometry>();
let forgettingGeometry = false;

/**
 * The description card's geometry, read once per card until the window resizes or the page's stylesheets have all
 * loaded (the first panel is built while they may still be arriving). The panel is rebuilt many times while a page
 * loads, and each read forced a whole-page layout while GitHub was still rendering it.
 */
function cardGeometry(card: HTMLElement): CardGeometry {
  const known = cardGeometries.get(card);
  if (known !== undefined) return known;
  if (!forgettingGeometry) {
    forgettingGeometry = true;
    const forget = (): void => {
      cardGeometries = new WeakMap();
    };
    window.addEventListener('resize', forget);
    if (document.readyState !== 'complete') window.addEventListener('load', forget, { once: true });
  }
  const columnGap = overviewColumnGap(card);
  const style = getComputedStyle(card);
  const geometry = { columnGap, cardMargins: { left: style.marginLeft, right: style.marginRight } };
  cardGeometries.set(card, geometry);
  return geometry;
}

export interface MountOptions {
  /**
   * Content is still landing in bursts (deferred threads, four fetches at a
   * time): keep the panel that stands while the open row is the same, and
   * rebuild once the burst has settled. A rebuild per landing sent the open
   * chat home and back every few hundred milliseconds.
   */
  readonly holdRebuild?: boolean;
  /**
   * Takes the open thread chat out of the panel being rebuilt, its loans kept, for the new panel to take back
   * (chat.ts `parkChats`); returns the parked chat, or null when there is none.
   */
  readonly parkChats?: (panel: Element) => HTMLElement | null;
}

/** A press that began inside the panel and has not been released yet. */
let pressing = false;
/** A rebuild held back by that press, asked for again once it is released. */
let afterPress: (() => void) | null = null;
/** The document listeners `watchPresses` adds, aborted with the panel so a retired copy leaves none behind. */
let pressWatch: AbortController | null = null;

/**
 * A press inside the panel is not finished: whatever would move its nodes (a rebuild, a slot redraw sending loans
 * home) waits, and `onRelease` is asked for once it is.
 */
export function pressHeld(onRelease: () => void): boolean {
  if (!pressing) return false;
  afterPress = onRelease;
  return true;
}

function livePanel(): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.${PANEL_CLASS}[${ATTR_PANEL}]`);
}

/**
 * GitHub's tooltips are top-layer popovers placed once, when they open: inside the panel (a check's "More actions",
 * shown when Escape hands focus back to its ⋯) a scroll left one standing over another control.
 */
function closeTooltipsIn(panel: HTMLElement): void {
  try {
    for (const tip of panel.querySelectorAll<HTMLElement>('[data-component="Tooltip"][popover]:popover-open')) tip.hidePopover();
  } catch {
    // A browser without `:popover-open` has no top-layer tooltips to leave behind.
  }
}

function stopWatchingPresses(): void {
  pressWatch?.abort();
  pressWatch = null;
  pressing = false;
  afterPress = null;
}

function watchPresses(): void {
  if (pressWatch !== null) return;
  pressWatch = new AbortController();
  const { signal } = pressWatch;
  document.addEventListener('pointerdown', (event) => {
    pressing = event.target instanceof Node && livePanel()?.contains(event.target) === true;
  }, { capture: true, signal });
  const release = (): void => {
    if (!pressing) return;
    pressing = false;
    const held = afterPress;
    afterPress = null;
    held?.();
  };
  document.addEventListener('pointerup', release, { capture: true, signal });
  document.addEventListener('pointercancel', release, { capture: true, signal });
  // A release outside the window or in a hidden tab never reaches the document: the press ends with the focus.
  window.addEventListener('blur', release, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) release();
  }, { signal });
  // GitHub's checks list keeps focus on its rows: once focus is anywhere in the list (Escape hands it back to a ⋯),
  // a press that focuses another ⋯ has the list move focus to that ⋯'s row and scroll to it, the button slides
  // from under the pointer and no menu opens (GitHub's own page does the same). Pressed without taking focus, the
  // button's click opens its menu, which takes focus itself.
  document.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    const button = event.target.closest('button');
    if (button !== null && button.closest(`[${ATTR_SLOT}="${CHECKS_KEY}"] li`) !== null) event.preventDefault();
  }, { capture: true, signal });
  document.addEventListener('scroll', () => {
    const panel = livePanel();
    if (panel !== null) closeTooltipsIn(panel);
  }, { capture: true, passive: true, signal });
}

export function mountPanel(model: PanelModel, handlers: PanelHandlers, options: MountOptions = {}): MountedPanel | null {
  watchPresses();
  blockedOf = model.blockedBy;
  // A rebuild (the reading ending changes the signature) must not drop the bar mid-way: the new panel takes it.
  const bar = document.querySelector<HTMLElement>(`.${PANEL_CLASS}[${ATTR_PANEL}] > .${PANEL_CLASS}__reading`);
  const mounted = buildPanel(model, handlers, options);
  if (mounted === null) return null;
  if (bar !== null && !mounted.root.contains(bar) && mounted.root.querySelector(`:scope > .${PANEL_CLASS}__reading`) === null) mounted.root.prepend(bar);
  syncProgress(mounted.root, model.progress);
  return mounted;
}

/** The last width the progress bar showed: a rebuilt panel's new bar starts there, so it never jumps back to empty. */
let shownProgress = 0;

/**
 * A thin accent bar along the digest's top edge while Geld reads the timeline (`PanelModel.progress`), kept in place
 * across passes rather than in the signature, so it moves without rebuilding the panel. When the reading ends it fills
 * and fades out.
 */
function syncProgress(root: HTMLElement, progress: number | null): void {
  let bar = root.querySelector<HTMLElement>(`:scope > .${PANEL_CLASS}__reading`);
  if (progress === null) {
    if (bar === null || bar.hasAttribute('data-done')) return;
    bar.setAttribute('data-done', '');
    bar.setAttribute('aria-valuenow', '100');
    bar.style.setProperty('--geld-progress', '1');
    const leaving = bar;
    window.setTimeout(() => leaving.remove(), 600);
    shownProgress = 0;
    return;
  }
  const percent = String(Math.round(progress * 100));
  if (bar === null || bar.hasAttribute('data-done')) {
    bar?.remove();
    bar = createElement('div', { class: `${PANEL_CLASS}__reading`, [OWN_UI_ATTRIBUTE]: '', role: 'progressbar', 'aria-label': 'Reading the timeline', 'aria-valuemin': '0', 'aria-valuemax': '100' }, [createElement('div', { class: `${PANEL_CLASS}__reading-fill` })]);
    // Never ahead of this visit's own reading: a value above it is a previous pull request's.
    bar.style.setProperty('--geld-progress', String(Math.min(shownProgress, progress)));
    root.prepend(bar);
    const fresh = bar;
    requestAnimationFrame(() => fresh.style.setProperty('--geld-progress', String(progress)));
  } else {
    bar.style.setProperty('--geld-progress', String(progress));
  }
  bar.setAttribute('aria-valuenow', percent);
  shownProgress = progress;
}

/**
 * The panel's own menus (row ⋯, the triage's Apply and agent menus, grouping, View, Request a review) and edit
 * histories. Not the hidden-people menu: its Show and Hide redraw the digest with it open, and it reopens itself.
 */
const HELD_MENUS = `details.${PANEL_CLASS}__menu:not(.${PANEL_CLASS}__hidden), details.${PANEL_CLASS}__edited-wrap`;

/** Whether one of the panel's own menus is open, which a rebuild would close under the reader: the panel waits for it. */
export function menuHoldsRebuild(root: ParentNode): boolean {
  return [...root.querySelectorAll<HTMLDetailsElement>(HELD_MENUS)].some((details) => details.open);
}

function buildPanel(model: PanelModel, handlers: PanelHandlers, options: MountOptions): MountedPanel | null {
  const existing = document.querySelector<HTMLElement>(`.${PANEL_CLASS}[${ATTR_PANEL}]`);
  const signature = signatureOf(model);
  // What the reader opened, as a held rebuild compares it: folding the group around the open row counts too.
  const openNow = `${model.openKey ?? ''}|${model.openSubKey ?? ''}|${openRowFolded(model) ? 'folded' : ''}`;
  if (existing !== null && existing.isConnected) {
    const slot = existing.querySelector<HTMLElement>(`[${ATTR_SLOT}] > .${PANEL_CLASS}__slot-body`);
    // Folded groups are not in the signature: whatever panel stays, it shows the groups as the model has them.
    syncGroups(existing, model.collapsedGroups);
    if (existing.getAttribute(ATTR_SIG) === signature) {
      seatOverviewPanel(existing);
      return { root: existing, slot };
    }
    if (options.holdRebuild === true && existing.getAttribute(ATTR_OPEN) === openNow) return { root: existing, slot };
    // Someone is typing in GitHub's reply box inside the slot: a rebuild would move it and drop focus. Wait.
    const active = document.activeElement;
    if (slot !== null && active instanceof Element && slot.contains(active) && active.matches('textarea, input, [contenteditable]')) return { root: existing, slot };
    // A menu of the panel's own or an edit history is open: a rebuild would close it under the reader (and lose the
    // Request a review menu's picks). Wait, and draw once it closes.
    if (menuHoldsRebuild(existing)) return { root: existing, slot };
    // A press inside the panel not yet released: a rebuild between its pointerdown and its click moves or replaces
    // what was pressed (the worn gear, a check's ⋯), and the click is lost. Wait for the release.
    if (pressHeld(handlers.onRequestMenuClosed)) return { root: existing, slot };
  }
  const card = descriptionCard();
  // On the Overview the panel stands among React's nodes: not before React has hydrated them (`react-hydration.ts`).
  if (card === null || !reactSettled(card)) return null;
  const focusKey = focusKeyOf(existing);
  // The open CI checks slot holds GitHub's own live section: a scroll box with spinners in it, always current on
  // its own. Sending it home and taking it back on every rebuild (the counts tick every few seconds on a busy
  // PR) reset its scroll position and restarted every spinner at the same frame, so they looked frozen and the
  // list jumped to its top. It is carried into the new panel instead, with a move that keeps its state.
  const carried = existing !== null && model.openKey === CHECKS_KEY ? existing.querySelector<HTMLElement>(`[${ATTR_SLOT}="${CHECKS_KEY}"] > .${PANEL_CLASS}__slot-body`) : null;
  pinPanelHost(existing);
  // An open thread chat is parked rather than sent home, and taken back if the new panel shows the same threads.
  const chats = existing !== null && carried === null ? (options.parkChats?.(existing) ?? null) : null;
  // Quick-viewed nodes live inside the old panel; send them home before it goes.
  if (carried !== null) restoreAll((node) => carried.contains(node));
  else if (chats !== null) {
    const parkedLoans = new Set(teleportedNodes().filter((node) => chats.contains(node)));
    restoreAll((node) => parkedLoans.has(node), (owner) => owner === chats);
  }
  else restoreAll();
  if (existing !== null) reclaimOrphans(existing, carried ?? undefined);
  for (const stale of document.querySelectorAll(`[${ATTR_ATTACHED}]`)) {
    if (stale !== card) stale.removeAttribute(ATTR_ATTACHED);
  }
  card.setAttribute(ATTR_ATTACHED, '');
  // Read before anything moves: this forces a layout, and a layout with the old panel gone and the new one not
  // yet in makes the browser's scroll anchoring shift the page up by the panel's height — and it does not shift
  // it back when the new panel lands. The old panel is replaced in one mutation below, never removed first.
  const { columnGap, cardMargins } = cardGeometry(card);
  // The stylesheet joins the top card's status row to the description by taking back this same gap.
  if (columnGap !== null && document.documentElement.style.getPropertyValue('--geld-overview-gap') !== columnGap) document.documentElement.style.setProperty('--geld-overview-gap', columnGap);

  const { open, done } = splitItems(model.meta.items);
  const threads = threadCounts(model.meta.items);
  const total = threads.total;
  const doneCount = threads.total - threads.open;
  const waiting = model.meta.items.filter((item) => item.status === 'needs-reply').length;

  /* Summary strip, on the status rows' columns: the emblem as the glyph, "Geld" as the label, then the meter once there are threads to measure. */
  const summary = createElement('div', { class: `${PANEL_CLASS}__summary` }, [brandMark(`${PANEL_CLASS}__brand`, { fitted: true }), createElement('span', { class: `${PANEL_CLASS}__label ${PANEL_CLASS}__brand-name` }, ['Geld'])]);
  if (total > 0) summary.append(progressMeter(doneCount, total, 'thread'));
  if (waiting > 0) summary.append(createElement('span', { class: `${PANEL_CLASS}__chip`, 'data-tone': 'attention' }, [`${waiting} need${waiting === 1 ? 's' : ''} a reply`]));
  // GitHub's revision marker, said here instead of as a timeline row: a button to that diff (the marker's own
  // "View changes" URL), the same small button the timeline's Compare and Details are; the count is its tooltip.
  if (model.sinceLastVisit !== null) {
    const title = model.sinceLastVisit.commits > 0 ? `${plural(model.sinceLastVisit.commits, 'new commit')} since you last viewed this pull request` : 'New changes since you last viewed this pull request';
    summary.append(createElement('a', { class: `btn btn-sm ${PANEL_CLASS}__since-visit`, href: model.sinceLastVisit.href, title, 'aria-label': title, [ATTR_FOCUS]: 'since-last-visit' }, [icon(ICON_FILE_DIFF), createElement('span', { class: `${PANEL_CLASS}__since-visit-label` }, ['New changes'])]));
  }
  if (model.freshness === 'stale' || model.freshness === 'partial') summary.append(createElement('span', { class: `${PANEL_CLASS}__fresh` }, ['Updating…']));
  const tools = createElement('div', { class: `${PANEL_CLASS}__tools` });
  const aiControl = aiButton(model.ai, handlers);
  if (aiControl !== null) tools.append(aiControl);
  const chat = createElement('button', { type: 'button', class: `${PANEL_CLASS}__icon ${PANEL_CLASS}__chat-btn`, 'aria-label': 'Chat about this pull request', 'aria-pressed': String(document.documentElement.hasAttribute('data-geld-chat-open')), title: 'Chat about this pull request, or with the agent that wrote it', [ATTR_FOCUS]: 'chat' }, [
    icon(ICON_COMMENT_DISCUSSION),
    createElement('span', { class: `${PANEL_CLASS}__chat-label` }, ['Chat']),
  ]);
  chat.addEventListener('click', () => handlers.onChat(chat));
  chat.addEventListener('pointerenter', () => handlers.onChatIntent(), { once: true });
  chat.addEventListener('focus', () => handlers.onChatIntent(), { once: true });
  if (CHAT_BUTTON_SHOWN) tools.append(chat);
  const flow = createElement('button', { type: 'button', class: `${PANEL_CLASS}__icon ${PANEL_CLASS}__flow-btn`, 'aria-label': 'Flow: how the changed files connect', title: 'How the changed files connect', [ATTR_FOCUS]: 'flow' }, [
    icon(ICON_WORKFLOW),
    createElement('span', { class: `${PANEL_CLASS}__flow-label` }, ['Flow']),
  ]);
  flow.addEventListener('click', () => handlers.onFlow());
  tools.append(flow);
  tools.append(groupingMenu(model, handlers));
  tools.append(viewMenu(model, handlers));
  const copy = iconButton(ICON_COPY, 'Copy digest as Markdown', { [ATTR_FOCUS]: 'copy' });
  copy.addEventListener('click', () => handlers.onCopy());
  tools.append(copy);
  const settings = iconButton(ICON_GEAR, 'Geld Settings', { [ATTR_FOCUS]: 'settings' });
  settings.addEventListener('click', () => handlers.onSettings());
  tools.append(settings);
  const head = createElement('div', { class: `${PANEL_CLASS}__head`, [ATTR_FIT_TOOLS]: '' }, [summary, tools]);
  const aiNote = aiNotice(model.ai, handlers);
  const intro = introNotice(model, handlers);
  const status = statusRows(model, handlers);
  const triage = triageCard(model, handlers);

  /* Groups */
  const rows = createElement('ul', { class: `${PANEL_CLASS}__rows`, role: 'list' });
  // A folded group's rows are built too, hidden, so folding and unfolding it is an attribute flip with no rebuild.
  // Only the open row's slot is left out while its group is folded: a slot borrows GitHub's nodes, and none of them
  // should sit away from home where nobody can see them.
  const inGroup = (id: GroupId, add: (slots: boolean) => void): void => {
    const folded = model.collapsedGroups.has(id);
    const from = rows.children.length;
    add(!folded);
    for (const child of [...rows.children].slice(from)) {
      child.setAttribute(ATTR_IN_GROUP, id);
      if (folded) child.setAttribute('hidden', '');
    }
  };
  const appendBatches = (batches: readonly Batch[], slots: boolean): void => {
    for (const batch of batches) {
      rows.append(batchRow(batch, model, handlers));
      if (slots && model.openKey === batch.key) rows.append(slotRow(batch.key, null, 'list'));
    }
  };
  if (model.grouping === 'batch') {
    // By push: the open threads first, wherever they landed, then every round newest first.
    const openItems = model.meta.items.filter((item) => isOpenStatus(item.status));
    if (openItems.length > 0) {
      rows.append(groupHeading('open', `Needs attention · ${plural(threadCounts(openItems).open, 'open thread')}`, model, handlers));
      inGroup('open', (slots) => {
        for (const item of openItems) {
          rows.append(itemRow(item, model, handlers));
          if (slots && model.openKey === itemKey(item.id)) rows.append(slotRow(model.openKey));
        }
      });
    }
    rows.append(groupHeading('pushes', plural(model.batches.length, 'push', 'pushes'), model, handlers));
    inGroup('pushes', (slots) => appendBatches([...model.batches].reverse(), slots));
  }
  const { current, attention, settled } = roundGroups(model);
  if (attention.length > 0) {
    const toReview = attention.filter((batch) => batch !== current).length;
    rows.append(groupHeading('open', toReview === 0 ? 'Current round' : `${plural(toReview, 'round')} to review · ${plural(threadCounts(open).open, 'open thread')}`, model, handlers));
    inGroup('open', (slots) => appendBatches(attention, slots));
  }
  if (settled.length > 0) {
    rows.append(groupHeading('done', done.length > 0 ? plural(threadCounts(done).total, 'resolved thread') : plural(settled.length, 'settled round'), model, handlers));
    inGroup('done', (slots) => appendBatches(settled, slots));
  }
  if (!model.fullTimeline && model.grouping !== 'batch') {
    // Comments that need nothing from the reader (bot run summaries, review requests), then the timeline's activity.
    const other = model.folds.filter((fold) => fold.section === 'comments');
    const activity = inTimeOrder(model.folds.filter((fold) => fold.section === 'activity'));
    const appendFolds = (folds: readonly FoldRow[], slots: boolean): void => {
      for (const fold of folds) {
        rows.append(foldRowEl(fold, model, handlers));
        // One comment under its row (a closure's too: its event is the row): the row is the header, the slot the body.
        if (slots && model.openKey === foldKey(fold.key)) rows.append(slotRow(model.openKey, null, fold.count === 1 || fold.closure !== undefined ? 'solo' : null));
      }
    };
    if (other.length > 0) {
      rows.append(groupHeading('hidden', plural(other.reduce((sum, fold) => sum + fold.count, 0), 'other item'), model, handlers));
      inGroup('hidden', (slots) => appendFolds(other, slots));
    }
    if (activity.length > 0) {
      rows.append(groupHeading('activity', 'Other activity', model, handlers));
      inGroup('activity', (slots) => appendFolds(activity, slots));
    }
  }

  const panel = createElement('section', { class: PANEL_CLASS, [OWN_UI_ATTRIBUTE]: '', [ATTR_PANEL]: '', [ATTR_SIG]: signature, [ATTR_OPEN]: openNow, 'aria-label': 'Geld review digest', ...(columnGap === null ? {} : { [ATTR_OVERVIEW]: '' }) }, [
    head,
    ...(intro === null ? [] : [intro]),
    ...(aiNote === null ? [] : [aiNote]),
    ...(triage === null ? [] : [triage]),
    ...(status === null ? [] : [status]),
    rows,
  ]);

  /* Footer */
  if (model.truncated) {
    panel.append(createElement('div', { class: `${PANEL_CLASS}__foot` }, [createElement('p', { class: `${PANEL_CLASS}__note` }, ['The summary was truncated. The rest of the discussion is still in the timeline.'])]));
  }
  if (model.compacting && (model.hiddenCount > 0 || model.fullTimeline)) {
    // The one control for the timeline itself, shaped like GitHub's own "N hidden items · Load more" bar.
    const toggle = createElement('button', { type: 'button', class: `${PANEL_CLASS}__timeline-btn`, 'aria-pressed': String(model.fullTimeline), [ATTR_FOCUS]: 'timeline' }, [
      model.fullTimeline ? 'Compact timeline' : `Show ${plural(model.hiddenCount, 'hidden item')} in the timeline`,
    ]);
    toggle.addEventListener('click', () => handlers.onFullTimeline());
    panel.append(createElement('div', { class: `${PANEL_CLASS}__timeline` }, [toggle]));
  }

  // `toggle` does not bubble, so one capturing listener hears every edit history in the rows and the slot close.
  panel.addEventListener(
    'toggle',
    (event) => {
      if (event.target instanceof HTMLDetailsElement && !event.target.open && event.target.matches(HELD_MENUS)) handlers.onRequestMenuClosed();
    },
    true,
  );
  panel.style.marginLeft = cardMargins.left;
  panel.style.marginRight = cardMargins.right;
  if (columnGap !== null) panel.style.marginTop = `calc(-1px - ${columnGap})`;
  const freshBody = carried === null ? null : panel.querySelector<HTMLElement>(`[${ATTR_SLOT}="${CHECKS_KEY}"] > .${PANEL_CLASS}__slot-body`);
  if (existing !== null && existing.parentNode !== null) {
    if (carried !== null && freshBody !== null) {
      // Both panels in the document for the move, so the carried body never leaves it; the old panel goes after.
      existing.before(panel);
      movePreservingState(carried, freshBody);
      existing.remove();
    } else {
      existing.replaceWith(panel);
    }
  } else {
    card.insertAdjacentElement('afterend', panel);
  }
  seatOverviewPanel(panel);
  syncSpinners(panel);
  watchBrandSelection();
  watchBrandScale();
  syncNewBrandMarks();
  // A card open over the old panel points at a host that just left the document.
  rehostHoverCard();
  // Below the box, not in it: a quiet, persistent pointer to the Action while this repository lacks it.
  const oldNudge = document.querySelector(`.${NUDGE_CLASS}`);
  if (model.nudge) {
    const nudge = createElement('p', { class: NUDGE_CLASS, [OWN_UI_ATTRIBUTE]: '' }, ['Built from this page. Add the Geld Action to this repository and the digest is ready before the page opens. ']);
    nudge.append(createElement('a', { class: `${NUDGE_CLASS}__link`, href: 'https://www.geld.sh/how-it-works#summary', target: '_blank', rel: 'noreferrer' }, ['See how']), document.createTextNode('.'));
    // The card hangs over the timeline rail (ml-n3) and covers it; plain text cannot, so start it past the rail.
    nudge.style.marginRight = cardMargins.right;
    // The Overview has no rail: the line stands close under the digest's edge, at its end, across the column's gap.
    if (columnGap !== null) nudge.style.marginTop = `calc(8px - ${columnGap})`;
    if (oldNudge !== null) {
      // Same reason as the panel: swapped in place, and its indent carried over so no layout is forced here.
      nudge.style.paddingLeft = oldNudge instanceof HTMLElement ? oldNudge.style.paddingLeft : '';
      oldNudge.replaceWith(nudge);
      if (nudge.style.paddingLeft === '') nudge.style.paddingLeft = `${railIndent(nudge)}px`;
    } else {
      panel.insertAdjacentElement('afterend', nudge);
      nudge.style.paddingLeft = `${railIndent(nudge)}px`;
    }
  } else {
    oldNudge?.remove();
  }
  seated = { panel, nudge: model.nudge ? document.querySelector<HTMLElement>(`.${NUDGE_CLASS}`) : null, path: window.location.pathname };
  // A view choice rebuilt everything around the control the reader used: focus lands on View in the new panel.
  restoreFocus(panel, focusKey ?? (takeViewFocus('panel') ? 'view' : null));
  return { root: panel, slot: panel.querySelector<HTMLElement>(`[${ATTR_SLOT}] > .${PANEL_CLASS}__slot-body`) };
}

/**
 * Keep the Overview's digest right under the description, its nudge under it: the boxes around them are React's,
 * which puts a node it renders anew before the next node it owns, between the description and the digest.
 */
function seatOverviewPanel(panel: HTMLElement): void {
  if (!panel.hasAttribute(ATTR_OVERVIEW)) return;
  const card = overviewDescription();
  if (card === null || card.nextElementSibling === panel) return;
  const nudge = panel.nextElementSibling?.classList.contains(NUDGE_CLASS) === true ? panel.nextElementSibling : null;
  card.after(panel);
  if (nudge !== null) panel.after(nudge);
}

/** Pixels from the nudge's left edge to just past the timeline rail (GitHub draws it at a TimelineItem's left edge). */
function railIndent(nudge: HTMLElement): number {
  if (nudge.previousElementSibling?.hasAttribute(ATTR_OVERVIEW) === true) return 0;
  const item = document.querySelector('.js-discussion .TimelineItem, .js-timeline-item .TimelineItem, .TimelineItem, [class*="TimelineItem"]');
  if (!(item instanceof HTMLElement)) return 24;
  const rail = item.getBoundingClientRect().left + 2;
  return Math.max(0, Math.round(rail - nudge.getBoundingClientRect().left) + 14);
}

/** The panel's container held at its height while the open slot's loans are away, and the inline value it had. */
let pinned: { readonly host: HTMLElement; readonly previous: string } | null = null;

/**
 * Hold the panel's container at its current height before the open slot's
 * loans go home for a rebuild or a re-render. Every layout from then until
 * the slot is filled again (the card's margins read in `buildPanel`, each
 * measure while the chat is rebuilt) saw a page shorter by the whole chat,
 * and a reader scrolled near the bottom was clamped up by that much, which
 * the refilled page never gave back: on a busy pull request every live
 * update to the open chat pulled the reader up again. Read before anything
 * moves; `releasePanelPin` lets go once the pass has filled the slot.
 */
export function pinPanelHost(inside: Element | null): void {
  if (pinned !== null) return;
  const panel = inside?.closest<HTMLElement>(`.${PANEL_CLASS}[${ATTR_PANEL}]`) ?? null;
  const host = panel?.parentElement ?? null;
  if (panel === null || host === null || panel.querySelector(`[${ATTR_TELEPORTED}]`) === null) return;
  pinned = { host, previous: host.style.minHeight };
  host.style.minHeight = `${host.getBoundingClientRect().height}px`;
}

export function releasePanelPin(): void {
  if (pinned === null) return;
  pinned.host.style.minHeight = pinned.previous;
  pinned = null;
}

export function unmountPanel(): void {
  stopWatchingPresses();
  releasePanelPin();
  shownProgress = 0;
  restoreAll();
  const panel = document.querySelector(`.${PANEL_CLASS}[${ATTR_PANEL}]`);
  if (panel !== null) reclaimOrphans(panel);
  panel?.remove();
  document.querySelector(`.${NUDGE_CLASS}`)?.remove();
  for (const card of document.querySelectorAll(`[${ATTR_ATTACHED}]`)) card.removeAttribute(ATTR_ATTACHED);
  seated = null;
}

/** The digest as last mounted, its nudge and its page: React's re-render of the Overview's column removes them with the old column. */
let seated: { readonly panel: HTMLElement; readonly nudge: HTMLElement | null; readonly path: string } | null = null;

/**
 * Put the Overview's digest back after the description React has just rendered anew, before the frame paints: GitHub
 * replaces the column's server-rendered boxes once its scripts load, and the digest went with them until the next pass.
 */
export function reseatPanelNow(): void {
  // A soft navigation to another pull request renders its description before the pass that builds its own digest.
  if (seated === null || seated.panel.isConnected || !seated.panel.hasAttribute(ATTR_OVERVIEW) || seated.path !== window.location.pathname) return;
  const card = overviewDescription();
  if (card === null) return;
  card.setAttribute(ATTR_ATTACHED, '');
  card.after(seated.panel);
  if (seated.nudge !== null) seated.panel.after(seated.nudge);
}

