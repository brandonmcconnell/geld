import { applyTrackerLinks,removeTrackerLinks } from './tracker-links';
import { applyAttachmentLightbox, removeAttachmentLightbox } from './attachment-lightbox';
import { applyRelatedLinks, reassertRelatedLinks, relatedLinksDrawn, removeRelatedLinks } from './related-links';
import type { Catalog, HiddenCategory } from '@geld/core';
import { BUNDLED_CATALOG, CATEGORY_IDS, hidCounterFor, isAutoViewed, testSyntaxesFrom } from '@geld/core';
import type { TestSyntax } from '@geld/core';
import type { ChangeTotals } from '@geld/core';
import { subtractTotals } from '@geld/core';
import type { PathMatcher } from '@geld/core';
import { createMatcher } from '@geld/core';
import type { RepoConfigDecision, TabRepoConfig, TabState } from '../lib/messages';
import { REVEAL_HASH_PREFIX } from '../lib/messages';
import type { RepoRule } from '@geld/core';
import { applyRepoConfigs, compileAuthorRules, compileRepoRules, decideRepo, declaredCustomBots, declaredReviewBots, repoResolvesOnFix, describeRepoConfig, repoFromPathname } from '@geld/core';
import { geldRunCommand } from '@geld/review';
import type { AuthorRules } from '@geld/core';
import { extensionAlive, persist } from '../lib/context';
import { guard } from '../lib/error-capture';
import { cancelIdle, whenIdle } from '../lib/idle';
import { count as perfCount, mark, phase } from '../lib/perf';
import type { RepoConfigChoices } from '../lib/local-state';
import { debugScopesItem, repoConfigChoicesItem, whitespaceOptOutsItem } from '../lib/local-state';
import type { FileStats, GeldSettings } from '@geld/core';
import type { Classified, HiddenBreakdown } from './breakdown';
import { breakdownFromFiles, buildBreakdown, EMPTY_BREAKDOWN, filesCountedLike, foldedLinesFor, withoutWhitespace } from './breakdown';
import { DiffSource, retriesLater, type DiffFetchState } from './diff-source';
import type { ResolvedRepoConfig } from './repo-config-source';
import { RepoConfigSource, validConfigs } from './repo-config-source';
import { createElement, isOwnElement, OWN_UI_ATTRIBUTE, queryAll, restoreManagedText, svgFromString, writeAttribute } from './dom';
import { conversationHeadSha, detectHeadSha, documentNavigatedSinceLoad, fetchHeadSha, forgetAskedHead, rememberAskedHead, shaFromCommitUrl, watchFilesRefresh } from './head-sha';
import { applyQuickReview, quickReviewStandBusy, reassertStatusPills, rememberReviewGroup, removeQuickReview } from './quick-review';
import { animateBarGroup, ghostBarDepartures } from './ui/bar-motion';
import type { HeaderStatGroup } from './header-stats';
import { applyHeaderStats, branchGroupTotals, findHeaderStatGroups, holdsHeaderStats, isCountsStandIn, isSrOnlyText, removeCountsStandIn, restoreHeaderStats, syncCountsStandIn } from './header-stats';
import { rememberTabCounts, setTabCounts } from './tab-counts';
import type { StandIn } from './header-stats';
import { headerDiffstat } from './header-diffstat';
import type { DiffEntry, DiffView, TreeFileNode } from './model';
import type { LineStats } from './dom';
import type { PageInfo } from './page';
import { describePage, isSignInInterstitial, narrowedHead } from './page';
import type { Region } from './regions';
import { regionsOf, scopeWithin } from './regions';
import { applyCommitHover, removeCommitHover } from './commit-hover';
import { applyDiffstatSurfaces } from './diffstat-surfaces';
import type { ListSurface } from './list-surfaces';
import { applySurfaceStyles, removeSurfaceStyles, surfacesOf } from './list-surfaces';
import { applyAuthorHiding, removeAuthorHiding } from './pr-authors';
import { reassertDescriptionMenu } from './description-menu';
import { applyPeoplePresence, removePeoplePresence } from './people-presence';
import { applyCreatePullRetry, removeCreatePullRetry } from './create-pull-retry';
import { applyBlockedListHiding, removeBlockedListHiding } from './blocked-lists';
import { blockedFor } from './blocked-users';
import { applyPrListStats, PR_STAT_CLASS, removePrListStats } from './pr-list';
import { expireHeadChecks } from './review/check-source';
import { markCrawlDirty, resetCrawlCache } from './review/crawler';
import type { RepoBotsHint } from './review/panel-model';
import { LIVE_CATCH_UP_EVENT, liveCatchUpDue } from './review/live-regions';
import { REACT_HYDRATED_EVENT } from './react-hydration';
import { catchUpTimeline } from './review/timeline-catchup';
import { panelSignature } from './review/panel';
import { applyReviewOverview, dressOverviewNow, foldDescriptionNow, onReviewBeforeMatch, onReviewHashChange, refreshReviewTimes, reviewSignature, takeReviewDeferred, teardownReviewOverview } from './review/overview';
import { setFlowSource } from './review/flow';
import { clearCommentRows } from './ui/comment-rows';
import { applyFoldedRows, renderedImportLines } from './ui/folded-rows';
import { applyTestFolds, clearTestFolds, forgetLinkedFold, hasHiddenLines } from './ui/test-folds';
import { wholeFile } from './whole-file';
import { removeHiddenSection, renderHiddenSection } from './ui/hidden-section';
import { applyVirtualHiddenStyles, ATTR_VIRTUAL, removeVirtualHiddenStyles } from './ui/virtual-hidden';
import { detachBreakdownTooltip, removeTooltipElement } from './ui/tooltip';
import { categoryIconFor } from './ui/icons';
import { expandLargeDiffs } from './large-diffs';
import { applyDiffSyntax, removeDiffSyntax } from './diff-syntax';
import type { TreeSectionFile } from './ui/tree-section';
import { fileFilterQuery, panelForSearch } from './ui/tree-search';
import {
  applySidebarLayout,
  CHANGES_SECTION_ID,
  pinSidebarHeaders,
  removeSidebarLayout,
  removeTreeSection,
  renderChangesHeader,
  renderTreeSection,
} from './ui/tree-section';
import { legacyAdapter } from './views/legacy';
import { activateTreeItem, ATTR_WRAP, isSelectedTreeItem, liveEntryRoot, reactAdapter } from './views/react';
import { activateControl, findViewedControls, rewriteFilesLinksForWhitespace, WhitespaceRedirector } from './whitespace-viewed';
import { countUsage } from '../lib/usage-count';

/** Away at least this long and the tab is brought up to date on return (checks read again, the timeline caught up). */
const CATCH_UP_AFTER_MS = 15_000;
/** The longest a pull request reached in-document keeps GitHub's header counts while GitHub is asked for its head. */
const HEAD_HOLD_MS = 2000;
const ATTR_CONTAINER = 'data-geld-container';
const ATTR_EXPANDED = 'data-geld-expanded';
const ATTR_ENTRY = 'data-geld';
const ATTR_TREE = 'data-geld-tree';
/** On the tree root: `grouped` (accordion) or `inline` (files stay, faded, with category icons). */
const ATTR_TREE_MODE = 'data-geld-tree-mode';
const INLINE_ICON_CLASS = 'geld-tree-inline-icon';
const ATTR_SWAPPED_ICON = 'data-geld-swapped-icon';
const ATTR_TOC = 'data-geld-toc-hidden';
const ATTR_FLASH = 'data-geld-flash';
/** On `<html>` while Geld dresses this page, for styles of GitHub's own UI outside Geld's (its portaled reaction picker). */
const ATTR_DRESSED = 'data-geld-on';

const APPLY_DEBOUNCE_MS = 60;
/**
 * While GitHub is still rendering a page (its first `LOADING_MS`, after a load or a move within the app), passes wait
 * longer for its changes to settle once the digest stands (`passMayWait`): at 60 ms a pass, and often a rebuild of the
 * digest, ran between nearly every two of GitHub's renders, and GitHub's own header counts drew about a second late.
 * Pre-paint work does not wait, nor does the digest's first appearance.
 */
const LOADING_DEBOUNCE_MS = 250;
const LOADING_MS = 4000;
/** How many progressive-load rounds we nudge before giving up on a reveal. */
const MAX_REVEAL_ATTEMPTS = 40;

interface PendingReveal {
  readonly path: string;
  readonly stateKey: string;
  attempts: number;
  /** Binary-search bounds over the page's scroll position while hunting a virtualised entry, and the last position we set. */
  seek: { lo: number; hi: number; last: number | null } | null;
  /** Virtualised view: the attempt at which GitHub's own tree item was last asked to go there (the row mounts on its own). */
  navigatedAt: number | null;
  /** Virtualised view: the target was already the selected file, so a neighbour was selected first (see `seekEntry`). */
  detoured: boolean;
}

/** Virtualised view: passes to wait for GitHub's navigation to mount the row before asking again. */
const VIRTUAL_NAVIGATION_PASSES = 4;
/** How long a revealed file is held aligned at the top while diffs above it load: a plain list, and a virtualised one. */
const ALIGN_MS = 1500;
const VIRTUAL_ALIGN_MS = 8000;
/** A file picked in GitHub's tree: how long to wait for GitHub's scroll to begin, and the still frames that end it. */
const TREE_SCROLL_START_MS = 600;
const TREE_SCROLL_STILL_FRAMES = 6;

interface ClassifiedEntry extends Classified {
  readonly entry: DiffEntry;
}

/** A file of the tree with its category; the tree is the whole diff even where the page is not. */
interface ClassifiedTreeFile extends Classified {
  readonly file: TreeFileNode;
}

/**
 * What the virtualised view's "N files hidden" row needs once the header's
 * breakdown — the whole diff, not the mounted rows — is known later in the pass.
 */
interface VirtualSection {
  /** The list element around the container; the row leads it. */
  readonly host: HTMLElement;
  readonly everythingHidden: boolean;
}

export interface ControllerHooks {
  /** Receives the tab state after every pass (used for the toolbar badge). */
  readonly onTabState: (state: TabState) => void;
}

/** Did this batch insert a header stat group (or something holding one), or write the text of one? */
function headerNodesAdded(records: readonly MutationRecord[]): boolean {
  for (const record of records) {
    if (record.type === 'characterData') {
      if (isSrOnlyText(record.target)) return true;
      continue;
    }
    if (record.type !== 'childList') continue;
    for (const node of record.addedNodes) {
      if (node instanceof Element && holdsHeaderStats(node)) return true;
    }
  }
  return false;
}

/**
 * Geld's own review panel, folds and description toggle are stamped
 * `data-geld-ui`. Inserting them must not schedule another apply, or the
 * conversation tab would remount the panel on every pass.
 */
function isIgnorableMutation(records: readonly MutationRecord[]): boolean {
  return records.every((record) => {
    if (isOwnElement(record.target)) return true;
    if (record.type !== 'childList') return false;
    const nodes = [...record.addedNodes, ...record.removedNodes];
    return nodes.length > 0 && nodes.every((node) => isOwnElement(node));
  });
}

const CLOCK_ELEMENTS = 'relative-time, time-ago, time';

/**
 * Is this batch only clocks ticking? A time element rewriting its words
 * ("4 minutes ago" → "5 minutes ago") changes nothing Geld classifies, so it
 * refreshes the panel's time cells and nothing else. Current github.com
 * ticks inside `relative-time`'s shadow root, which this observer does not
 * see at all; `time-ago` and older markup tick in the light DOM, as text
 * replaced under the element or rewritten in place.
 */
function isClockTick(records: readonly MutationRecord[]): boolean {
  return records.every((record) => {
    if (record.type === 'attributes') return false;
    if (record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].some((node) => node.nodeType !== Node.TEXT_NODE)) return false;
    const target = record.target instanceof Element ? record.target : record.target.parentElement;
    return target !== null && target.closest(CLOCK_ELEMENTS) !== null;
  });
}

/**
 * Did this batch take one of Geld's PR-row chips off the page? GitHub's React
 * lists re-render their rows wholesale (the merge box's stacked-PR list does
 * so on every status poll, replacing each row's content), and a chip that
 * disappears with the old row would otherwise be missing until the debounced
 * pass — a visible blink, several times a minute.
 */
function chipRemoved(records: readonly MutationRecord[]): boolean {
  for (const record of records) {
    if (record.type !== 'childList') continue;
    for (const node of record.removedNodes) {
      if (!(node instanceof Element)) continue;
      if (node.matches(`.${PR_STAT_CLASS}`) || node.querySelector(`.${PR_STAT_CLASS}`) !== null) return true;
    }
  }
  return false;
}

/**
 * Directories whose every file is hidden count as hidden too (collapsed away
 * in grouped mode, faded in inline mode). Deepest first, so nested directories
 * are evaluated before their parents.
 */
function markHiddenDirectories(treeDirectories: readonly HTMLElement[]): void {
  const directories = [...treeDirectories].sort(
    (a, b) => Number(b.getAttribute('aria-level') ?? 0) - Number(a.getAttribute('aria-level') ?? 0),
  );
  for (const directory of directories) {
    const hasVisible = directory.querySelector(`[${ATTR_TREE}="visible"]`) !== null;
    const hasHidden = directory.querySelector(`[${ATTR_TREE}="hidden"]`) !== null;
    writeAttribute(directory, ATTR_TREE, !hasVisible && hasHidden ? 'hidden' : 'visible');
  }
}

/** GitHub's file icon in a tree row (both views draw an `octicon-file` leading visual). */
function treeRowIcon(row: HTMLElement): Element | null {
  for (const svg of row.querySelectorAll('svg')) {
    if (svg.closest(`[${OWN_UI_ATTRIBUTE}]`) !== null) continue;
    if (/\bocticon-file\b/.test(svg.getAttribute('class') ?? '')) return svg;
  }
  return null;
}

/** Inline mode: show the category's icon in place of GitHub's file icon (or restore it). */
function setInlineIcon(row: HTMLElement, category: HiddenCategory | null): void {
  const existing = Array.from(row.querySelectorAll<HTMLElement>(`.${INLINE_ICON_CLASS}`)).find(
    (element) => element.closest('li') === row,
  );
  if (category === null) {
    existing?.remove();
    const swapped = row.querySelector(`[${ATTR_SWAPPED_ICON}]`);
    if (swapped !== null && swapped.closest('li') === row) swapped.removeAttribute(ATTR_SWAPPED_ICON);
    return;
  }
  if (existing !== undefined && existing.dataset.category === category.id) return;
  existing?.remove();
  const original = treeRowIcon(row);
  if (original === null) return;
  original.setAttribute(ATTR_SWAPPED_ICON, '');
  const icon = createElement('span', { class: INLINE_ICON_CLASS, [OWN_UI_ATTRIBUTE]: '', 'data-category': category.id, title: category.title }, [
    svgFromString(categoryIconFor(category)),
  ]);
  original.insertAdjacentElement('beforebegin', icon);
}

/** A tab Geld has nothing to say about yet (or any more): what the popup gets before the first pass and from a retired copy. */
export const IDLE_STATE: TabState = {
  repo: null,
  repoConfig: null,
  allowed: true,
  rule: null,
  hasDiff: false,
  hiddenCount: 0,
  all: null,
  visible: null,
  categories: [],
  expanded: false,
  diffPageUrl: null,
  onDiffPage: false,
};

/** The page that renders this page's diffs: PR → its files tab; commit/compare → itself. */
function diffPageUrlFor(page: PageInfo, url: URL): string | null {
  if (page.kind.startsWith('pull')) return `${url.origin}${page.stateKey}/files`;
  if (page.kind === 'commit' || page.kind === 'compare') return `${url.origin}${page.stateKey}`;
  return null;
}

/**
 * Owns the lifecycle of Geld on a GitHub tab: watches the DOM, classifies
 * diff entries, hides the ones that match an enabled category and keeps the
 * header counts and side panels in sync. Every operation is idempotent so it
 * can run after any DOM mutation without accumulating state in the page.
 */
/** Presses of a hidden file's Viewed control `autoMarkViewed` makes before leaving it to the reader. */
const AUTO_VIEWED_TRIES = 3;
/** How long a press may take to show before it counts as ignored and is made again. */
const AUTO_VIEWED_RETRY_MS = 1500;

export class GeldController {
  private settings: GeldSettings;
  /** The active pattern catalog (bundled, or a newer fetched one); see `lib/catalog.ts`. */
  private catalog: Catalog;
  private repoRules: readonly RepoRule[];
  private authorRules: AuthorRules;
  private readonly matchers = new Map<string, PathMatcher>();
  private observer: MutationObserver | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly diffExpanded = new Map<string, boolean>();
  /**
   * The page the usage statistics last saw and what they counted on this visit to it: a pass on another page ends
   * the visit (the Files tab and the conversation share a state key, so the path tells them apart), and coming back
   * counts again, while the many passes of one visit count once.
   */
  private usageVisit: { readonly path: string; readonly counted: Set<string>; diffCounted: boolean } | null = null;
  /** The sidebar accordion panel the reader chose per page ("changes" or a category id). */
  private readonly activePanel = new Map<string, string>();
  /** The panel actually shown per page: the chosen one, or the one a search in GitHub's file filter opened instead. */
  private readonly shownPanel = new Map<string, string>();
  /** A panel the file filter opened over the reader's choice, kept as theirs once they click a file or a diff in it. */
  private searchPanel: { readonly stateKey: string; readonly panel: string } | null = null;
  /** Inline mode: hidden files the user has opened/closed by hand per page; we stop touching those. */
  private readonly inlineTouched = new Map<string, Set<string>>();
  private readonly diffSource = new DiffSource(() => {
    // A diff (or the on-disk cache) just became available: settle the header
    // right away rather than after the debounce, then do the rest.
    this.applyHeaderNow();
    this.schedule();
  });
  private readonly whitespace = new WhitespaceRedirector({}, (optOuts) => persist(whitespaceOptOutsItem.setValue(optOuts)));
  /** Repository-provided configs (`.github/geld.yml`, org defaults, `.gitattributes`); see `repo-config-source.ts`. */
  private readonly repoConfigs: RepoConfigSource;
  /** Per-repository answers when `repoConfigs` is `ask` (device-local). */
  private repoChoices: RepoConfigChoices = {};
  /**
   * The current page's raw diff by path, when the Trivial changes category is
   * on and the diff has arrived: renames, binaries, whitespace-only edits and
   * the like are only visible there, not in GitHub's file headers.
   */
  private diffFacts: ReadonlyMap<string, FileStats> | null = null;
  private linkedImportFile = '';
  private readonly shownLineRuns = new Set<string>();
  /** Test folds the reader opened on this page (`anchor:fold id`). */
  private readonly openedTestFolds = new Set<string>();
  /** Per repository: a matcher that knows only the Tests category, on, to tell test files apart whatever is hidden. */
  private readonly testFileMatchers = new Map<string, PathMatcher>();
  private testSyntaxCache: { readonly lines: readonly string[]; readonly syntaxes: readonly TestSyntax[] } | null = null;
  private currentView: DiffView | null = null;
  private currentPage: PageInfo | null = null;
  private pendingReveal: PendingReveal | null = null;
  /** Set by the pass's `applyVirtualView` for the "N files hidden" row rendered after the header totals. */
  private virtualSection: VirtualSection | null = null;
  /** Stops the previous reveal's re-align loop so two of them never fight over the scroll position. */
  private cancelAlign: (() => void) | null = null;
  private lastState: TabState = IDLE_STATE;
  private lastStateJson = '';
  private stopped = false;
  /** The last header numbers we settled on, re-applied synchronously if GitHub re-renders the header. */
  private settledHeader: {
    readonly stateKey: string;
    /** The diff the numbers came from: one pull request's Files tab narrowed to a commit or a range reads another. */
    readonly diffUrl: string | null;
    readonly sha: string | null;
    readonly hidden: HiddenBreakdown;
    readonly categories: readonly HiddenCategory[];
    /** How many files the diff has (the header itself gives only lines), for the tooltip's Essential and Total rows. */
    readonly files: number;
  } | null = null;
  private headerGroups: Array<{ readonly group: HeaderStatGroup; readonly additionsText: string | null }> = [];
  /**
   * The header stat groups found by the last page-wide scan, reused while every
   * one of them is still in the document and no batch has inserted a new one.
   * The scan reads every screen-reader span on the page — thousands on a large
   * diff — and used to run on every pass.
   */
  private headerScan: { readonly stateKey: string; readonly groups: readonly HeaderStatGroup[] } | null = null;
  private headerDirty = true;
  /** The last pass's word on Geld's stand-in counts: what the pre-paint path keeps when GitHub's counts come or go. */
  private countsStandInWanted: StandIn | null = null;
  /**
   * Something changed while the tab was hidden. A background tab does no
   * work at all (GitHub keeps mutating it: relative-time ticks, live socket
   * updates, status polls), and the first `visibilitychange` back runs one
   * full pass synchronously, before the browser paints the tab.
   */
  private hiddenDirty = false;
  /** A `reapply` (settings or catalog change) arrived while hidden: the catch-up pass starts from a bare page. */
  private hiddenTeardown = false;
  /** When the tab was last hidden: back after `CATCH_UP_AFTER_MS`, the page is brought up to date before the pass. */
  private hiddenAt: number | null = null;
  /**
   * The regions the batches since the last pass touched (`regions.ts`). The
   * debounced pass redoes only the subsystems that read them; `unknown` (or
   * any caller asking for a pass outright) means the whole page.
   */
  private readonly pendingScope = new Set<Region>();
  /** The page state the last pass ran for: a different one is always a full pass. */
  private lastPassKey: string | null = null;
  /** What the last files-view pass found, reused by a pass that skips the files view. */
  private lastFiles: { readonly view: DiffView | null; readonly breakdown: HiddenBreakdown | null; readonly expanded: boolean; readonly renderedEntryCount: number } = {
    view: null,
    breakdown: null,
    expanded: false,
    renderedEntryCount: 0,
  };
  private debugScopes = false;
  /** The head SHA read from the page, per page state; the read parses GitHub's embedded JSON payload. */
  private headShaCache: { readonly stateKey: string; readonly sha: string | null } | null = null;
  /** `stateKey|path` of every file `autoMarkViewed` has pressed or found viewed. */
  private readonly autoViewedFiles = new Map<string, { head: string; tries: number; at: number; took: boolean }>();
  /** Stops watching for the files view's in-place refresh (head-sha.ts `watchFilesRefresh`). */
  private unwatchFilesRefresh: (() => void) | null = null;
  /** The ask for the head (`askHead`) that is current, so an answer to an earlier one is not taken for the latest. */
  private headAsks = 0;
  /** The page state the head and the settled header were read for: another one starts them afresh. */
  private enteredKey: string | null = null;
  /**
   * Whether this document has moved to another page without a load since it began. GitHub's router keeps the first
   * page's embedded payload, head included, so a head read from the page after such a move may be from before a push.
   */
  private navigatedInDocument = documentNavigatedSinceLoad();
  /** The page state whose head is still to be asked of GitHub (`askHeadOnArrival`). */
  private headAskFor: string | null = null;
  /** Header counts wait for GitHub to name the head of a pull request reached in-document, at most until `until`. */
  private headHold: { readonly stateKey: string; readonly until: number } | null = null;

  constructor(
    settings: GeldSettings,
    private readonly hooks: ControllerHooks,
    catalog: Catalog = BUNDLED_CATALOG,
  ) {
    this.settings = settings;
    this.catalog = catalog;
    this.repoRules = compileRepoRules(settings.repoRules);
    this.authorRules = compileAuthorRules(settings.hiddenAuthors);
    this.repoConfigs = new RepoConfigSource(() => this.onRepoConfigChange(), catalog);
    // A read rejects only in a copy whose extension was reloaded meanwhile (`chrome.storage` gone); it has nothing to apply.
    void whitespaceOptOutsItem.getValue().then((optOuts) => this.whitespace.setOptOuts(optOuts), () => undefined);
    void repoConfigChoicesItem.getValue().then((choices) => this.updateRepoChoices(choices), () => undefined);
    void debugScopesItem.getValue().then(
      (on) => {
        this.debugScopes = on;
      },
      () => undefined,
    );
  }

  start(): void {
    this.stopped = false;
    this.observer = new MutationObserver((records) => guard('content:observer', () => this.onMutations(records)));
    this.observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      // "Viewed" toggles flip these without adding or removing nodes; GitHub's
      // file filter toggles `hidden`; collapsing or expanding the file tree
      // pane flips Primer's `data-is-hidden` on the pane wrapper (the sidebar
      // is measured for its layout, so it has to be looked at again once shown).
      attributes: true,
      // `data-resolved`: a review thread resolved through the digest panel (its control lives in the folded timeline).
      attributeFilter: ['aria-pressed', 'aria-checked', 'aria-label', 'data-file-user-viewed', 'hidden', 'data-is-hidden', 'data-resolved'],
    });
    // The files view reloading its data in place ("new changes" refresh): the head read at load is stale then.
    this.unwatchFilesRefresh = watchFilesRefresh(() => this.onFilesRefresh());
    // Legacy checkboxes change without any attribute mutation.
    document.addEventListener('change', this.onChangeEvent, true);
    // GitHub hides the header diffstat by container width; the mirror beside
    // the state label (header-stats.ts) is toggled on apply, so resizing re-applies.
    window.addEventListener('resize', this.onResize, { passive: true });
    // Inline layout: a real click on a hidden file hands control of it to the
    // user. Listen on mousedown, not click: GitHub's React tree acts on
    // mousedown and re-renders the row before mouseup, so no click ever fires.
    document.addEventListener('mousedown', this.onUserClick, true);
    document.addEventListener('keydown', this.onUserKey, true);
    window.addEventListener('hashchange', this.onHashChange);
    // Find-in-page reaching into a folded timeline item (`hidden="until-found"`).
    document.addEventListener('beforematch', this.onBeforeMatch, true);
    // What waited for React to hydrate the page (the header's controls, the Overview's digest) goes in now.
    document.addEventListener(REACT_HYDRATED_EVENT, this.onPageReady);
    // A copy that starts on a page already open a while (an update or reload of the extension retired the one before,
    // and this one was injected) cannot know what GitHub's quiet socket missed meanwhile, so the page's age counts as
    // time away: caught up now when the tab is in view, on the first return when it is not.
    const age = performance.now();
    if (document.hidden) this.hiddenAt = Date.now() - age;
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.apply();
    if (!document.hidden) this.catchUp(age);
  }

  private onMutations(records: MutationRecord[]): void {
    // First, since a batch that only took Geld's sidebar sections away is otherwise ignored: they are back before paint.
    if (!document.hidden && relatedLinksDrawn() && this.settings.relatedLinks && this.mayDressPage()) guard('content:related-links-now', reassertRelatedLinks);
    if (isIgnorableMutation(records)) return;
    perfCount('batches');
    // Nobody is looking: no DOM reads either; the catch-up pass on return reads everything once.
    if (document.hidden) {
      this.hiddenDirty = true;
      perfCount('hidden-deferred');
      // No look at the records either: the catch-up pass reads every comment afresh.
      resetCrawlCache();
      return;
    }
    if (isClockTick(records)) {
      perfCount('clock-ticks');
      phase('clocks', refreshReviewTimes);
      return;
    }
    const regions = regionsOf(records);
    // The document head, the global navigation, the footer, a tooltip: nothing Geld reads.
    if (scopeWithin(regions, ['chrome'])) {
      perfCount('chrome-skipped');
      return;
    }
    for (const region of regions) this.pendingScope.add(region);
    markCrawlDirty(records);
    // Before the stand-in below, which stands in the tab row only while GitHub's own counts are hidden.
    this.syncTabCounts();
    // Header first, synchronously: this callback runs before the browser
    // paints, so a (re-)rendered header never shows GitHub's number when the
    // filtered one is already known or cached.
    const headerAdded = headerNodesAdded(records);
    if (headerAdded) this.headerDirty = true;
    // GitHub's own counts arriving (a push brought line changes), or its header remounted without them: the stand-in
    // steps aside, or comes back, in the same frame.
    if ((headerAdded || this.countsStandInWanted !== null) && syncCountsStandIn(this.countsStandInWanted)) {
      this.onCountsStandInChanged();
      // The stand-in changed before paint (GitHub's skeleton gone, or its counts arrived): the header is rewritten now.
      this.applyHeaderNow();
    }
    if (this.settledHeader === null) {
      if (this.headerDirty) this.applyHeaderNow();
    } else {
      this.reassertHeader();
    }
    // Likewise before paint: chips whose row GitHub just re-rendered come
    // straight back from the in-memory diff states, so no frame lacks them.
    if (chipRemoved(records)) this.applyListChips();
    // GitHub's parts its bar just dropped (the tabs back in view) stay as ghosts to be carried out rather than vanish.
    if (this.mayDressPage()) ghostBarDepartures(records);
    // The status pill too: a header GitHub (re)rendered shows Geld's pill in its first frame.
    if (this.settings.quickReview && this.mayDressPage()) reassertStatusPills();
    // With the parts and the pill in place, the bar's left side slides as one block to where it now stands.
    if (this.mayDressPage()) animateBarGroup();
    // The description GitHub just rendered (a switch back to the conversation tab, a saved edit) is folded in its first frame.
    if (this.mayDressPage()) foldDescriptionNow(this.settings, records);
    // The Overview's top card, which GitHub draws and re-renders between passes, dressed in its first frame, and the
    // digest back after a re-render of the column took it.
    dressOverviewNow(this.settings, this.mayDressPage());
    if (this.mayDressPage()) reassertDescriptionMenu();
    // GitHub's skeleton back in the counts wrapper the group stands in by its fallback: out before this frame paints.
    if (this.settings.quickReview && this.currentPage !== null && quickReviewStandBusy()) this.placeQuickReview(this.currentPage, new URL(window.location.href));
    this.schedule(false);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    document.removeEventListener('change', this.onChangeEvent, true);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.unwatchFilesRefresh?.();
    this.unwatchFilesRefresh = null;
    document.removeEventListener('mousedown', this.onUserClick, true);
    document.removeEventListener('keydown', this.onUserKey, true);
    window.removeEventListener('hashchange', this.onHashChange);
    document.removeEventListener('beforematch', this.onBeforeMatch, true);
    document.removeEventListener(REACT_HYDRATED_EVENT, this.onPageReady);
    document.removeEventListener('DOMContentLoaded', this.onPageReady);
    this.observer?.disconnect();
    this.observer = null;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    cancelIdle('commit-hover');
    cancelIdle('diffstat');
    this.teardown();
  }

  updateSettings(settings: GeldSettings): void {
    if (!settings.enabled || !settings.hideImportLines) this.diffSource.cancelImportContext();
    this.settings = settings;
    this.repoRules = compileRepoRules(settings.repoRules);
    this.authorRules = compileAuthorRules(settings.hiddenAuthors);
    this.reapply();
  }

  /** A newer catalog arrived (or the cache was dropped): reclassify everything with it. */
  updateCatalog(catalog: Catalog): void {
    if (catalog === this.catalog) return;
    this.catalog = catalog;
    this.repoConfigs.setCatalog(catalog);
    this.reapply();
  }

  /** The user answered a repository's "use this config?" (or changed an earlier answer). */
  updateRepoChoices(choices: RepoConfigChoices): void {
    if (JSON.stringify(choices) === JSON.stringify(this.repoChoices)) return;
    this.repoChoices = choices;
    this.onRepoConfigChange();
  }

  /**
   * A config file arrived (or a choice changed): matchers embed the config,
   * so they are rebuilt and the header is settled again with the new numbers.
   * Per-page toggles survive; this is not a settings change.
   */
  private onRepoConfigChange(): void {
    this.matchers.clear();
    this.testFileMatchers.clear();
    this.settledHeader = null;
    this.applyHeaderNow();
    this.schedule();
  }

  /** `always` uses it, `never` never looks, `ask` needs an answer per repository. */
  private repoDecision(repo: string): RepoConfigDecision {
    switch (this.settings.repoConfigs) {
      case 'always':
        return 'use';
      case 'never':
        return 'ignore';
      case 'ask':
        return this.repoChoices[repo] ?? 'undecided';
    }
  }

  /** What `repo` provides, or `null` when configs are off (no lookup happens then). */
  private resolvedConfig(repo: string | null): ResolvedRepoConfig | null {
    if (repo === null || this.settings.repoConfigs === 'never') return null;
    return this.repoConfigs.resolve(window.location.origin, repo);
  }

  /** The settings in force on `repo`: the user's, plus whatever the repository provides when allowed. */
  private effectiveSettings(repo: string | null): GeldSettings {
    const resolved = this.resolvedConfig(repo);
    if (resolved === null || repo === null || this.repoDecision(repo) !== 'use') return this.settings;
    const configs = validConfigs(resolved);
    return configs.length === 0 ? this.settings : applyRepoConfigs(this.settings, configs);
  }

  /** Whether the header should wait: a config lookup for `repo` is still in flight, so the numbers may still change. */
  private configPending(repo: string | null): boolean {
    const resolved = this.resolvedConfig(repo);
    return resolved !== null && resolved.loading && repo !== null && this.repoDecision(repo) === 'use';
  }

  private tabRepoConfig(repo: string | null): TabRepoConfig | null {
    const resolved = this.resolvedConfig(repo);
    if (resolved === null || repo === null) return null;
    return {
      repo,
      mode: this.settings.repoConfigs,
      decision: this.repoDecision(repo),
      loading: resolved.loading,
      files: resolved.files.map((file) => ({
        kind: file.kind,
        repo: file.repo,
        path: file.path,
        url: file.url,
        summary: file.parse.ok ? describeRepoConfig(file.parse.config) : '',
        issues: file.parse.ok ? [] : file.parse.issues,
      })),
    };
  }

  /** Settings or patterns changed under us: forget every derived state and start over. */
  private reapply(): void {
    this.matchers.clear();
    this.settledHeader = null;
    // Per-page toggles were made against the old defaults; start fresh.
    this.diffExpanded.clear();
    this.inlineTouched.clear();
    this.linkedImportFile = '';
    this.shownLineRuns.clear();
    this.openedTestFolds.clear();
    forgetLinkedFold();
    this.testFileMatchers.clear();
    this.pendingReveal = null;
    // A settings change reaches every tab; the hidden ones tear down and rebuild when they are next shown.
    if (this.deferWhileHidden()) {
      this.hiddenTeardown = true;
      return;
    }
    this.teardown(true);
    this.apply();
  }

  private readonly onUserClick = (event: MouseEvent): void => {
    if (event.button !== 0) return;
    this.onUserActivate(event);
  };

  /** Keyboard users activate tree rows with Enter/Space. */
  private readonly onUserKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    this.onUserActivate(event);
  };

  private onUserActivate(event: Event): void {
    if (!event.isTrusted || this.currentPage === null) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target === null) return;
    if (this.searchPanel !== null) this.keepSearchPanel(target, this.currentPage.stateKey);
    this.followTreePick(target);
    if (this.settings.groupHidden) return;
    // Read the page afresh: React re-renders tree rows, so a view captured on
    // the last pass may hold stale elements that no longer match the click.
    const view = legacyAdapter.read() ?? reactAdapter.read();
    if (view === null) return;
    const key = this.currentPage.stateKey;

    // A click inside a hidden diff: the file is the user's from now on.
    const root = target.closest<HTMLElement>(`[${ATTR_ENTRY}="hidden"]`);
    if (root !== null) {
      const entry = view.entries.find((candidate) => candidate.root === root);
      if (entry !== undefined) this.markTouched(key, entry.path);
      return;
    }
    // A click on a greyed-out row in GitHub's tree.
    const row = target.closest('li');
    const file = row === null ? undefined : view.treeFiles.find((candidate) => candidate.element === row);
    if (file === undefined || this.classify(this.matcherFor(repoFromPathname(window.location.pathname)), file.path, null) === null) return;
    // GitHub does not scroll to a collapsed file from its tree, so treat this
    // like a click in one of Geld's own panels: expand, scroll to it, flash.
    this.markTouched(key, file.path);
    this.reveal(file.path, key);
  }

  /** A click on a file (in a Geld panel or GitHub's tree) or inside a diff makes the panel a search opened the reader's. */
  private keepSearchPanel(target: Element, stateKey: string): void {
    const opened = this.searchPanel;
    if (opened === null || opened.stateKey !== stateKey) return;
    let onFile = target.closest('.geld-tree__row[data-path]') !== null;
    if (!onFile) {
      // Read the page afresh: a tree row React re-rendered or a diff mounted since the last pass is not in the last view.
      const view = legacyAdapter.read() ?? reactAdapter.read();
      if (view === null) return;
      onFile = view.treeFiles.some((file) => file.element.contains(target));
      if (!onFile && (isOwnElement(target) || !view.entries.some((entry) => entry.root.contains(target)))) return;
    }
    this.activePanel.set(stateKey, opened.panel);
    this.searchPanel = null;
  }

  /**
   * GitHub's React files view scrolls to a file picked in its tree by where the file stands at the click, but the
   * files above it are `content-visibility: auto` boxes at estimated heights until they render, which they do during
   * that smooth scroll: it ends hundreds or thousands of pixels short. Once it ends, the file is put back at the
   * offset GitHub aimed for and held there while the files around it settle.
   */
  private followTreePick(target: Element): void {
    if (!this.mayDressPage()) return;
    const row = target.closest('li[role="treeitem"]');
    if (row === null) return;
    const view = legacyAdapter.read() ?? reactAdapter.read();
    if (view === null || view.kind !== 'react' || view.virtualized) return;
    const anchor = view.treeFiles.find((file) => file.element === row)?.anchor ?? null;
    if (anchor === null) return;
    const live = (): HTMLElement | null => document.getElementById(anchor);
    const picked = live();
    if (picked === null) return;
    const from = picked.getBoundingClientRect().top + window.scrollY;
    this.cancelAlign?.();
    this.cancelAlign = null;
    this.afterTreeScroll((landed) => this.keepAligned(live, ALIGN_MS, true, from - landed));
  }

  /** Calls `onLanded` with the scroll position once GitHub's scroll has run and stopped; never when it does not begin or the reader takes over. */
  private afterTreeScroll(onLanded: (landed: number) => void): void {
    const began = performance.now();
    let last = window.scrollY;
    let moved = false;
    let still = 0;
    let stopped = false;
    const stop = (): void => {
      stopped = true;
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('keydown', stop);
      if (this.cancelAlign === stop) this.cancelAlign = null;
    };
    this.cancelAlign = stop;
    const options: AddEventListenerOptions = { passive: true, once: true };
    const frame = (): void => {
      if (stopped) return;
      const y = window.scrollY;
      if (y !== last) {
        moved = true;
        still = 0;
        last = y;
      } else still += 1;
      if (!moved && performance.now() - began > TREE_SCROLL_START_MS) return stop();
      if (moved && still >= TREE_SCROLL_STILL_FRAMES) {
        stop();
        onLanded(y);
        return;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(() => {
      if (stopped) return;
      // Listened for from the next frame: the keydown that picked the file is still being dispatched.
      window.addEventListener('wheel', stop, options);
      window.addEventListener('touchstart', stop, options);
      window.addEventListener('keydown', stop, options);
      frame();
    });
  }

  private markTouched(stateKey: string, path: string): void {
    const touched = this.inlineTouched.get(stateKey) ?? new Set<string>();
    touched.add(path);
    this.inlineTouched.set(stateKey, touched);
  }

  private readonly onResize = (): void => {
    this.schedule();
  };

  /**
   * Back in view: everything deferred while hidden happens in one pass, here,
   * before the tab's first paint, so the page is already current when it
   * shows (no header flicker, no chips arriving late). A pass pending from
   * just before the tab went hidden is folded into it.
   */
  private readonly onVisibilityChange = (): void => {
    if (this.stopped) return;
    if (document.hidden) {
      this.hiddenAt = Date.now();
      return;
    }
    const away = this.hiddenAt === null ? 0 : Date.now() - this.hiddenAt;
    this.hiddenAt = null;
    const catchUp = this.catchUp(away);
    const deferred = takeReviewDeferred();
    if (!this.hiddenDirty && !deferred && !catchUp) {
      // Nothing to redo, but the clocks moved on while the tab was away.
      refreshReviewTimes();
      return;
    }
    this.hiddenDirty = false;
    // The mutation batches skipped while hidden may have (re)mounted a header stat group.
    this.headerDirty = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (this.hiddenTeardown) {
      this.hiddenTeardown = false;
      this.teardown(true);
    }
    this.apply();
  };

  /**
   * GitHub's socket goes quiet for a hidden tab and its status timers run late: bots that finished meanwhile still read
   * as running. After `away` of that, the checks are read again and the timeline caught up (`catchUpTimeline`); what it
   * puts in the page makes passes of its own. True when it ran.
   */
  private catchUp(away: number): boolean {
    if (away < CATCH_UP_AFTER_MS || !this.mayDressPage()) return false;
    expireHeadChecks();
    void catchUpTimeline();
    // Longer away, GitHub stopped listening: the replies in threads it missed come only by refetching their regions.
    if (liveCatchUpDue(away)) document.dispatchEvent(new Event(LIVE_CATCH_UP_EVENT));
    return true;
  }

  /** While hidden, work is noted rather than done; `onVisibilityChange` picks it up. */
  private deferWhileHidden(): boolean {
    if (!document.hidden) return false;
    this.hiddenDirty = true;
    perfCount('hidden-deferred');
    return true;
  }

  private readonly onChangeEvent = (event: Event): void => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'checkbox' && !isOwnElement(event.target)) this.schedule();
  };

  /**
   * Turn on every "Viewed" control of the hidden files, looking them up right
   * now: GitHub's React view re-renders and virtualises file headers, so any
   * element found earlier may no longer be in the page.
   */
  private markHiddenViewed(): void {
    const view = legacyAdapter.read() ?? reactAdapter.read();
    if (view === null) return;
    const matcher = this.matcherFor(repoFromPathname(window.location.pathname));
    for (const entry of view.entries) {
      if (this.classify(matcher, entry.path, entry.stats) === null) continue;
      for (const control of findViewedControls(entry.root).unviewed) activateControl(control);
    }
    this.schedule();
  }

  /**
   * Hidden files of the categories the reader chose (`autoViewed`) marked as viewed through GitHub's own control,
   * once per file per page and head commit: a file the reader marks unviewed again stays so until the next push,
   * when GitHub resets what changed and those files are marked again. A press GitHub ignored (its React headers
   * take clicks only once hydrated, after Geld's first passes) is pressed again a moment later, a few times at most;
   * one GitHub took (the file read as viewed since) is never repeated. Headers without their control yet wait.
   */
  private autoMarkViewed(view: DiffView, stateKey: string, matcher: PathMatcher): void {
    if (!Object.values(this.settings.autoViewed).some((on) => on === true)) return;
    const head = this.headShaCache?.stateKey === stateKey ? (this.headShaCache.sha ?? '') : '';
    const now = Date.now();
    for (const entry of view.entries) {
      if (view.filteredPaths.has(entry.path)) continue;
      const key = `${stateKey}|${entry.path}`;
      let press = this.autoViewedFiles.get(key);
      // The head is often read after the first pass: that first reading fills it in, it is not a push.
      if (press !== undefined && press.head === '' && head !== '') press.head = head;
      // A new push re-arms the file.
      if (press !== undefined && head !== '' && press.head !== head) press = undefined;
      if (press?.took === true) continue;
      if (press !== undefined && (press.tries >= AUTO_VIEWED_TRIES || now - press.at < AUTO_VIEWED_RETRY_MS)) {
        // Taken only when GitHub shows the file viewed: a header it has unmounted for a moment shows neither control.
        const shown = findViewedControls(entry.root);
        if (shown.unviewed.length === 0 && shown.viewed.length > 0) press.took = true;
        continue;
      }
      const category = this.classify(matcher, entry.path, entry.stats);
      if (category === null || !isAutoViewed(this.settings, category.id)) continue;
      const { unviewed, viewed } = findViewedControls(entry.root);
      if (unviewed.length === 0 && viewed.length === 0) continue;
      if (unviewed.length === 0) {
        this.autoViewedFiles.set(key, { head: head || (press?.head ?? ''), tries: press?.tries ?? 0, at: now, took: true });
        continue;
      }
      this.autoViewedFiles.set(key, { head: head || (press?.head ?? ''), tries: (press?.tries ?? 0) + 1, at: now, took: false });
      for (const control of unviewed) activateControl(control);
      // The check that the press was taken needs a pass after the retry wait even on a page that has gone quiet.
      window.setTimeout(() => this.schedule(), AUTO_VIEWED_RETRY_MS + 50);
    }
  }

  /** Re-evaluate the page soon (debounced). Safe to call from anywhere. */
  requestRefresh(): void {
    this.schedule();
  }

  /** Keyboard shortcut: show/hide the hidden files on this page for this session. */
  toggleHidden(): void {
    if (!this.settings.shortcutEnabled || this.currentPage === null || this.currentView === null) return;
    const key = this.currentPage.stateKey;
    this.setDiffExpanded(key, !this.isDiffExpanded(key, false));
  }

  getTabState(): TabState {
    return this.lastState;
  }

  /** Popup's "go to file": expand the hidden files and scroll to `path` (works while diffs still load). */
  revealPath(path: string): void {
    if (this.currentPage === null) return;
    this.reveal(path, this.currentPage.stateKey);
  }

  /**
   * Which category a file on the page belongs to. Path first; when the
   * Trivial changes category is on, what the diff says about the file too
   * (falling back to the line counts GitHub shows, enough for "very large").
   */
  private classify(matcher: PathMatcher, path: string, stats: LineStats | null): HiddenCategory | null {
    if (!matcher.usesChangeKinds) return matcher.categorize(path);
    const file = this.diffFacts?.get(path);
    return matcher.categorizeFile(file ?? { path, additions: stats?.additions ?? null, deletions: stats?.deletions ?? null });
  }

  /** Test files are the Tests category's files with the reader's and the repository's patterns, whether hidden or not. */
  private testFileMatcher(repo: string | null): PathMatcher {
    const key = repo ?? '';
    const cached = this.testFileMatchers.get(key);
    if (cached !== undefined) return cached;
    const settings = this.effectiveSettings(repo);
    const categories = Object.fromEntries(CATEGORY_IDS.map((id) => [id, id === 'tests']));
    const matcher = createMatcher({ ...settings, categories, customCategories: [], hideLargeDiffs: false }, repo, this.catalog);
    this.testFileMatchers.set(key, matcher);
    return matcher;
  }

  /** The whole file at the diff's commit, for a test file the page shows only part of (null until it is read, or when it is all there). */
  private wholeFileFor(root: HTMLElement, path: string): readonly string[] | null {
    if (!hasHiddenLines(root) || this.currentPage === null) return null;
    const url = new URL(window.location.href);
    const sha = this.diffShaFor(this.currentPage, url);
    const repo = repoFromPathname(url.pathname);
    if (sha === null || repo === null) return null;
    return wholeFile(url.origin, repo, sha, path, () => this.schedule());
  }

  private testSyntaxes(): readonly TestSyntax[] {
    if (this.testSyntaxCache?.lines !== this.settings.testSyntaxes) this.testSyntaxCache = { lines: this.settings.testSyntaxes, syntaxes: testSyntaxesFrom(this.settings.testSyntaxes) };
    return this.testSyntaxCache.syntaxes;
  }

  /** Classify each rendered file and apply its line folds. */
  private classifyEntries(view: DiffView, matcher: PathMatcher): ClassifiedEntry[] {
    const repo = repoFromPathname(window.location.pathname);
    const folding = this.settings;
    const hiddenFileFolding = { hideImportLines: folding.hideImportLines, hideCommentLines: false };
    const items: ClassifiedEntry[] = view.entries.map((entry) => {
      const facts = this.diffFacts?.get(entry.path);
      // GitHub's own filter took the file off the page: leave it be, count it apart.
      if (view.filteredPaths.has(entry.path)) return { entry, path: entry.path, category: null, stats: entry.stats ?? facts ?? null, filtered: true };
      const category = this.classify(matcher, entry.path, entry.stats);
      const ignore = facts?.ignoringWhitespace;
      const visibleFacts = facts && ignore && entry.stats?.additions === ignore.additions && entry.stats.deletions === ignore.deletions ? withoutWhitespace(facts) : facts;
      let foldedLines = foldedLinesFor(visibleFacts, category === null ? folding : hiddenFileFolding);
      if (folding.hideImportLines && entry.anchor && (!facts || facts.summaryOnly)) {
        const imports = renderedImportLines(entry.root, entry.anchor, entry.path, facts?.status === 'modified' || facts?.status === 'deleted');
        if (imports) foldedLines = { ...foldedLines, imports };
      }
      return {
        entry,
        path: entry.path,
        category,
        // GitHub shows no counts for renames and binaries; the diff knows them (0/0).
        stats: entry.stats ?? facts ?? null,
        foldedLines,
      };
    });
    const tests = this.settings.testOutline ? this.testFileMatcher(repo) : null;
    for (const item of items) {
      if (item.foldedLines !== undefined && item.entry.anchor !== null) applyFoldedRows(item.entry.root, item.entry.anchor, item.foldedLines, this.shownLineRuns);
      else clearCommentRows(item.entry.root);
      if (tests !== null && item.entry.anchor !== null && !item.filtered && tests.categorize(item.path)?.id === 'tests') applyTestFolds(item.entry.root, item.entry.anchor, this.testSyntaxes(), this.openedTestFolds, this.wholeFileFor(item.entry.root, item.path));
      else clearTestFolds(item.entry.root);
    }
    return items;
  }

  /**
   * Every file path in this pull request's diff, once the diff is here (the
   * source re-runs apply when it lands). The conversation tab shows review
   * threads under paths GitHub has ellipsized ("...dashboard/…/Format.ts"),
   * and this is where the whole path is.
   */
  private pageDiffPaths(): readonly string[] | null {
    const url = new URL(window.location.href);
    const page = describePage(url);
    if (page.kind !== 'pull-conversation' || page.diffUrl === null || !this.settings.prOverview) return null;
    const state = this.requestPageDiff(page, this.diffShaFor(page, url));
    return state.status === 'ready' ? state.files.map((file) => file.path) : null;
  }

  /** Hand the digest's Flow diagram the changed files (each with the hidden category the reader's settings give it), or why the diff is not here. */
  private updateFlowSource(page: PageInfo, url: URL, matcher: PathMatcher): void {
    if (page.kind !== 'pull-conversation' || page.diffUrl === null || !this.settings.prOverview) return setFlowSource(null);
    const pull = /^\/([^/]+\/[^/]+)\/pull\/\d+/.exec(url.pathname);
    if (pull?.[1] === undefined) return setFlowSource(null);
    const sha = this.diffShaFor(page, url);
    const state = this.requestPageDiff(page, sha);
    if (state.status === 'failed') return setFlowSource(null, { origin: url.origin, pullPath: pull[0], reason: state.reason, retrying: retriesLater(state) });
    if (state.status !== 'ready') return setFlowSource(null);
    // Summaries know no removed lines. Kept as `ready` from disk, they stand for a diff that was too large to fetch.
    const failed = state.provisional === true ? this.diffSource.diffFailure(page.diffUrl, sha) : { reason: 'too-large', attempts: 0 };
    const removed = !state.files.some((file) => file.summaryOnly === true) ? 'known' : failed === null || retriesLater(failed) ? 'pending' : failed.reason === 'too-large' ? 'too-large' : 'unavailable';
    setFlowSource({
      origin: url.origin,
      repo: pull[1],
      pullPath: pull[0],
      headSha: sha,
      removed,
      files: state.files.map((file) => ({ path: file.path, status: file.status ?? 'modified', additions: file.additions, deletions: file.deletions, hiddenAs: matcher.categorizeFile(file)?.title ?? null, removedImports: file.removedImports ?? [] })),
    });
  }

  /**
   * What the repository says about its review bots, for the Request a review
   * menu on the conversation tab: the ids its config declares (only once the
   * config applies, so `null` while it loads or when the reader has not
   * allowed configs here), the bots of its own it declares (`customBots`), and the bots whose own config file it holds (read
   * whatever the setting says: that is a look at the repository, not a
   * change applied from it). Both lookups start here and re-run the pass
   * when they land.
   */
  private repoBotsHint(page: PageInfo, repo: string | null): RepoBotsHint | undefined {
    if (page.kind !== 'pull-conversation' || repo === null || !this.settings.prOverview) return undefined;
    const resolved = this.resolvedConfig(repo);
    const declared = resolved !== null && !resolved.loading && this.repoDecision(repo) === 'use' ? declaredReviewBots(validConfigs(resolved)) : null;
    const inUse = resolved !== null && this.repoDecision(repo) === 'use';
    const resolveOnFix = !inUse ? null : resolved.loading ? 'loading' : repoResolvesOnFix(validConfigs(resolved));
    // The repository's own bots wait for the reader's yes, as its other declarations do: a declared trigger folds a
    // matching comment out of the digest, a declared check speaks for the bot, and Run posts the trigger as the reader.
    const customBots = inUse && !resolved.loading ? declaredCustomBots(validConfigs(resolved)) : [];
    return { declared, configured: this.repoConfigs.botConfigs(window.location.origin, repo).found, apiTriggers: this.apiTriggers(repo), resolveOnFix, customBots };
  }

  /**
   * The bots this repository's Geld workflow can start by API (it names the
   * secret holding the bot's key), each with its `/geld run` command: the
   * repository decides, so it can differ from one repository to the next.
   */
  private apiTriggers(repo: string): ReadonlyMap<string, string> {
    const workflow = this.repoConfigs.workflowTriggers(window.location.origin, repo);
    return new Map([...workflow.bots].map((id) => [id, geldRunCommand([id])]));
  }

  private requestPageDiff(page: PageInfo, sha: string | null): DiffFetchState {
    if (page.diffUrl === null) return { status: 'idle' };
    const head = page.compareHead ?? sha;
    // The streamed document may still be missing the PR head or the comparison's pinned permalink.
    if (document.readyState === 'loading' && (page.kind === 'compare' ? !page.comparePinned : this.settings.hideImportLines && !head)) {
      document.addEventListener('DOMContentLoaded', this.onPageReady, { once: true });
      return { status: 'loading' };
    }
    return this.diffSource.request(page.diffUrl, sha, 'page', this.settings.hideImportLines && !!head);
  }

  /** Refresh {@link diffFacts} for this page (requesting the diff if it is not here yet; the source re-runs apply when it lands). */
  private loadDiffFacts(page: PageInfo, url: URL, matcher: PathMatcher): void {
    this.diffFacts = null;
    if (page.diffUrl === null) return;
    const folding = this.settings;
    if (!matcher.usesChangeKinds && !folding.hideCommentLines && !folding.hideImportLines) return;
    const sha = this.diffShaFor(page, url);
    const head = page.compareHead ?? sha;
    const state = this.requestPageDiff(page, sha);
    if (state.status === 'ready') {
      this.diffFacts = new Map(state.files.map((file) => [file.path, file] as const));
      const repo = repoFromPathname(url.pathname);
      if (folding.hideImportLines && repo && head && !state.provisional) {
        this.diffSource.checkImportContext(page.diffUrl, repo, head, state.files);
        return;
      }
    }
    this.diffSource.cancelImportContext();
  }

  /** Matchers are cached per repository because custom patterns can be repo-scoped. */
  private matcherFor(repo: string | null): PathMatcher {
    const key = repo ?? '';
    let matcher = this.matchers.get(key);
    if (matcher === undefined) {
      matcher = createMatcher(this.effectiveSettings(repo), repo, this.catalog);
      this.matchers.set(key, matcher);
    }
    return matcher;
  }

  /** A pass after the debounce. Every caller but the observer asks for the whole page; the observer has said which regions changed. */
  private schedule(full = true): void {
    if (full) this.pendingScope.add('unknown');
    if (this.stopped || this.deferWhileHidden()) return;
    const wait = this.passMayWait();
    if (this.timer !== null) {
      // The digest gone while a pass waited (a move to Files changed): the pass is due at the short debounce.
      if (!this.timerWaits || wait) return;
      clearTimeout(this.timer);
    }
    this.timerWaits = wait;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.applyScoped();
      },
      wait ? LOADING_DEBOUNCE_MS : APPLY_DEBOUNCE_MS,
    );
  }

  /** Whether the pending pass was set to `LOADING_DEBOUNCE_MS`. */
  private timerWaits = false;

  /**
   * Whether the pending pass may wait for a loading page to settle: only once the digest stands. Until it does, every
   * pass is at 60 ms, so the digest appears as soon as it can; a page without one (Files changed, a list) never waits,
   * since its passes are what dress GitHub's UI. Once it stands, new timeline items stay out of sight until a pass
   * reads them, and the header, the description and the status pill are dressed before paint.
   */
  private passMayWait(): boolean {
    return this.pageLoading() && panelSignature() !== '';
  }

  /** The page (path and query; a hash is no new page) the last scheduled pass was asked on, and since when, for `pageLoading`. */
  private loadingPath = location.pathname + location.search;
  private loadingSince = 0;

  /** Whether GitHub is still rendering the page: the document's first seconds, or those after a move within the app. */
  private pageLoading(): boolean {
    const now = performance.now();
    const path = location.pathname + location.search;
    if (path !== this.loadingPath) {
      this.diffSource.cancelImportContext();
      this.loadingPath = path;
      this.loadingSince = now;
    }
    return now - this.loadingSince < LOADING_MS;
  }

  /** The debounced pass: scoped to the regions the batches touched, the whole page when any was unknown. */
  private applyScoped(): void {
    if (this.stopped || this.deferWhileHidden()) return;
    const scope = new Set(this.pendingScope);
    this.pendingScope.clear();
    if (scope.has('unknown') || scope.size === 0) {
      phase('pass', () => this.runPass(null));
      return;
    }
    perfCount('scoped-passes');
    phase('pass', () => this.runPass(scope));
    if (this.debugScopes) this.checkScope(scope);
  }

  /** Harness only: the full pass must agree with the scoped one that just ran. */
  private checkScope(scope: ReadonlySet<Region>): void {
    const before = `${this.lastStateJson}|${reviewSignature()}`;
    this.runPass(null);
    const after = `${this.lastStateJson}|${reviewSignature()}`;
    if (before !== after) console.warn('[geld] scope disagreement', [...scope].join('+'), { before, after });
  }

  private isDiffExpanded(key: string, everythingHidden: boolean): boolean {
    // When every file on the page is hidden there is nothing left to review,
    // so start expanded unless the user has toggled this page themselves.
    return this.diffExpanded.get(key) ?? (everythingHidden || this.settings.expandedByDefault);
  }

  private setDiffExpanded(key: string, expanded: boolean): void {
    if (expanded && this.diffExpanded.get(key) !== true) countUsage('hidden_files_shown');
    this.diffExpanded.set(key, expanded);
    // A deliberate show/hide-all overrides files the user toggled one by one.
    this.inlineTouched.delete(key);
    this.apply();
  }

  /** The whole page, now. */
  private apply(): void {
    if (this.stopped || this.deferWhileHidden()) return;
    this.pendingScope.clear();
    phase('pass', () => this.runPass(null));
  }

  private runPass(scope: ReadonlySet<Region> | null): void {
    guard('content:pass', () => this.pass(scope));
  }

  private pass(scope: ReadonlySet<Region> | null): void {
    // The extension was reloaded, updated or removed while this tab was open:
    // this copy is orphaned (a newer one takes over, or nothing should run).
    if (!extensionAlive()) {
      this.stop();
      return;
    }
    if (!this.settings.enabled) {
      rememberReviewGroup(repoFromPathname(window.location.pathname), false);
      rememberTabCounts(repoFromPathname(window.location.pathname), false);
      this.teardown();
      this.publish({ ...IDLE_STATE, allowed: false });
      return;
    }

    const url = new URL(window.location.href);
    const page = describePage(url);
    this.enterPage(page);
    this.currentPage = page;
    const repo = repoFromPathname(url.pathname);
    // A sign-in page at a repository URL (an organisation's SSO prompt, a 2FA check): nothing here is the
    // repository's, and every request for its data would answer 401 in the console. Stand down until it is.
    if (isSignInInterstitial()) {
      mark('sign-in-page');
      this.teardown();
      this.publish({ ...IDLE_STATE, repo });
      return;
    }
    const decision = repo === null ? { allowed: true, rule: null } : decideRepo(this.repoRules, repo);

    if (!decision.allowed) {
      // A repository left out: GitHub's review button and counts show there from the next load's first frame too.
      rememberReviewGroup(repo, false);
      rememberTabCounts(repo, false);
      this.teardown();
      this.publish({ ...IDLE_STATE, repo, allowed: false, rule: decision.rule?.raw ?? null });
      return;
    }
    this.askHeadOnArrival(page);

    if (!document.documentElement.hasAttribute(ATTR_DRESSED)) document.documentElement.setAttribute(ATTR_DRESSED, '');
    this.syncTabCounts();
    applyAttachmentLightbox(this.settings.attachmentLightbox);
    guard('content:create-pull-retry', () => applyCreatePullRetry());

    // Another page state (a navigation) is always the whole page, whatever the batches said.
    const full = scope === null || this.lastPassKey !== page.stateKey;
    this.lastPassKey = page.stateKey;
    const within = (regions: readonly Region[]): boolean => !full && scopeWithin(scope, regions);
    const skipFiles = within(['conversation']);
    const skipReview = within(['files']);
    const skipChips = within(['files', 'header']);
    if (skipFiles) perfCount('skipped:files');
    if (skipReview) perfCount('skipped:review');
    if (skipChips) perfCount('skipped:chips');

    const matcher = this.matcherFor(repo);
    this.virtualSection = null;
    if (!skipFiles) {
      this.loadDiffFacts(page, url, matcher);
      const view = phase('read', () => legacyAdapter.read() ?? reactAdapter.read());
      this.currentView = view;
      if (view !== null) {
        applyDiffSyntax(view.entries);
        const result = phase('files', () => this.applyView(view, page.stateKey, matcher));
        this.autoMarkViewed(view, page.stateKey, matcher);
        this.lastFiles = { view, breakdown: result.breakdown, expanded: result.expanded, renderedEntryCount: view.entries.length };
        this.consumeRevealHash(page.stateKey);
        this.continuePendingReveal(view, page.stateKey);
      } else {
        this.teardownView();
        this.lastFiles = { view: null, breakdown: null, expanded: false, renderedEntryCount: 0 };
      }
    }
    const { view, breakdown: hidden, expanded, renderedEntryCount } = this.lastFiles;

    const header = phase('header', () => this.applyHeaderTotals(page, url, matcher, view, renderedEntryCount, hidden));
    this.placeQuickReview(page, url);
    const headerHidden = header.hidden;
    const allTotals = header.all;
    if (this.virtualSection !== null) this.renderVirtualSection(page.stateKey, matcher, this.virtualSection, headerHidden ?? hidden ?? EMPTY_BREAKDOWN, expanded);

    if (!skipFiles) {
      this.applyWhitespace(page, view, url);
      if (view !== null && this.settings.expandLargeDiffs) {
        expandLargeDiffs(view.entries, (entry) => entry.root.getAttribute(ATTR_ENTRY) === 'hidden');
      }
    }

    if (!skipChips) {
      applySurfaceStyles(this.catalog);
      const surfaces = surfacesOf(this.catalog);
      phase('chips', () => {
        this.applyListChips(surfaces);
        applyAuthorHiding(this.authorRules, surfaces);
        guard('content:blocked-lists', () => {
          const viewer = document.querySelector('meta[name="user-login"]')?.getAttribute('content') ?? '';
          applyBlockedListHiding((owner) => blockedFor(owner, viewer, () => this.schedule()), surfaces);
        });
      });
      // Nothing on screen waits for these: the commit tooltip re-arms on the next hover, and a hovercard's
      // diffstat is rewritten before anyone reads it. A newer pass replaces a request still waiting.
      whenIdle('commit-hover', () => {
        if (!this.stopped) phase('commit-hover', () => this.applyCommitTooltips());
      });
      whenIdle('diffstat', () => {
        if (!this.stopped) phase('diffstat', () => this.applyDiffstatSurfacesNow());
      });
    }
    const trackerConfig=repo!==null&&this.repoDecision(repo)==='use'?this.resolvedConfig(repo):null;
    applyTrackerLinks(this.settings,trackerConfig?validConfigs(trackerConfig):[]);
    if (!skipReview) {
      // Its own step, so a sidebar GitHub changed under it can cost the section but never the digest.
      guard('content:related-links', () => applyRelatedLinks(this.settings.relatedLinks && page.kind === 'pull-conversation', () => this.schedule()));
      this.updateFlowSource(page, url, matcher);
      applyReviewOverview(this.settings, this.pageDiffPaths(), this.repoBotsHint(page, repo));
      const conversation = page.kind === 'pull-conversation' ? 'pull' : /^\/[^/]+\/[^/]+\/(issues|discussions)\/\d+\/?$/.exec(location.pathname)?.[1];
      const noun = conversation === 'issues' ? 'issue' : conversation === 'discussions' ? 'discussion' : 'pull request';
      guard('content:people', () => applyPeoplePresence({ enabled: conversation !== undefined, noun, hiddenAuthors: this.settings.hiddenAuthors, schedule: () => this.schedule() }));
    }

    const effectiveHidden = headerHidden ?? hidden;
    this.countDiffPage(view !== null, (effectiveHidden?.categories ?? []).filter((entry) => entry.totals.files > 0).map((entry) => entry.category.id));
    this.publish({
      repo,
      repoConfig: this.tabRepoConfig(repo),
      allowed: true,
      rule: null,
      hasDiff: view !== null || (page.diffUrl !== null && header.hasGroups),
      hiddenCount: effectiveHidden?.totals.files ?? 0,
      all: allTotals,
      visible: allTotals !== null && effectiveHidden !== null ? subtractTotals(allTotals, effectiveHidden.totals) : null,
      categories: (effectiveHidden?.categories ?? []).map((entry) => ({
        id: entry.category.id,
        title: entry.category.title,
        shortNoun: entry.category.shortNoun,
        shortNounPlural: entry.category.shortNounPlural,
        count: entry.totals.files,
        paths: entry.paths,
      })),
      expanded,
      diffPageUrl: diffPageUrlFor(page, url),
      onDiffPage: view !== null,
    });

    this.observer?.takeRecords();
  }

  /** Once per visit to a diff page: that it was read, and once per category that hid files on it (the diff streams in, so a category can join later). */
  private countDiffPage(onDiff: boolean, hiding: readonly string[]): void {
    const path = location.pathname;
    if (this.usageVisit?.path !== path) this.usageVisit = { path, counted: new Set(), diffCounted: false };
    if (!onDiff) return;
    const visit = this.usageVisit;
    if (!visit.diffCounted) {
      visit.diffCounted = true;
      countUsage('diff_pages');
    }
    for (const id of hiding) {
      const counter = hidCounterFor(id);
      if (visit.counted.has(counter)) continue;
      if (visit.counted.size === 0) countUsage('diff_pages_hiding');
      visit.counted.add(counter);
      countUsage(counter);
    }
  }

  /** `+N −M` chips on every PR row of the page (lists, stack popover, merge-box stack list). */
  private applyListChips(surfaces: readonly ListSurface[] = surfacesOf(this.catalog)): void {
    if (this.stopped || !this.settings.enabled) return;
    if (!this.settings.showListStats) {
      removePrListStats();
      return;
    }
    applyPrListStats({
      matcherFor: (rowRepo) => this.matcherFor(rowRepo),
      surfaces,
      foldSettings: this.settings,
      repoRules: this.repoRules,
      diffSource: this.diffSource,
      onRowVisible: () => this.schedule(),
    });
  }

  private applyDiffstatSurfacesNow(): void {
    if (!this.settings.enabled) return;
    applyDiffstatSurfaces({
      catalog: this.catalog,
      matcherFor: (repo) => this.matcherFor(repo),
      repoRules: this.repoRules,
      diffSource: this.diffSource,
      foldSettings: this.settings,
    });
  }

  /** The breakdown tooltip on commit links (timeline, Commits tab), fetched on hover intent only. */
  private applyCommitTooltips(): void {
    if (this.stopped || !this.settings.enabled || !this.settings.showListStats) {
      removeCommitHover();
      return;
    }
    applyCommitHover({
      matcherFor: (repo) => this.matcherFor(repo),
      repoRules: this.repoRules,
      diffSource: this.diffSource,
      foldSettings: this.settings,
    });
  }

  /** Arriving via `#geld-reveal=<path>` (from the popup on another tab of the PR): reveal, then drop the hash. */
  private consumeRevealHash(stateKey: string): void {
    const { hash } = window.location;
    if (!hash.startsWith(REVEAL_HASH_PREFIX)) return;
    let path: string;
    try {
      path = decodeURIComponent(hash.slice(REVEAL_HASH_PREFIX.length));
    } catch {
      return;
    }
    history.replaceState(history.state, '', `${window.location.pathname}${window.location.search}`);
    this.reveal(path, stateKey);
  }

  private applyView(
    view: DiffView,
    stateKey: string,
    matcher: PathMatcher,
  ): { readonly breakdown: HiddenBreakdown; readonly expanded: boolean } {
    const linkedAnchor = this.settings.hideImportLines && /^#(diff-[\da-f]+)[LR]\d+(?:-[LR]?\d+)?$/i.exec(location.hash)?.[1];
    const link = stateKey + location.hash;
    if (!linkedAnchor) this.linkedImportFile = '';
    else if (this.linkedImportFile !== link) {
      const entry = view.entries.find(item => item.anchor === linkedAnchor);
      const path = entry?.path ?? view.treeFiles.find(item => item.anchor === linkedAnchor)?.path;
      if (path && this.diffFacts?.get(path)?.importChange && this.classify(matcher, path, null)?.id === 'trivial') {
        if (this.settings.groupHidden) this.diffExpanded.set(stateKey, true);
        else if (entry) {
          this.markTouched(stateKey, path);
          view.expandEntry(entry);
        }
        if (entry || this.settings.groupHidden) this.linkedImportFile = link;
      }
    }
    if (!this.settings.groupHidden) return this.applyInlineView(view, stateKey, matcher);
    if (view.virtualized) return this.applyVirtualView(view, stateKey, matcher);
    this.clearVirtualChrome(view);
    const classified = this.classifyEntries(view, matcher);
    const hiddenEntries = classified.filter((item) => item.category !== null);
    const hiddenAnchors = new Set<string>();
    for (const item of classified) {
      item.entry.root.setAttribute(ATTR_ENTRY, item.category === null ? 'visible' : 'hidden');
      if (item.category !== null && item.entry.anchor !== null) hiddenAnchors.add(item.entry.anchor);
    }

    const everythingHidden = hiddenEntries.length > 0 && hiddenEntries.length === classified.length;
    const expanded = this.isDiffExpanded(stateKey, everythingHidden);
    const breakdown = buildBreakdown(classified);

    if (hiddenEntries.length === 0) {
      // Nothing to hide: leave GitHub's layout completely untouched.
      view.container.removeAttribute(ATTR_CONTAINER);
      view.container.removeAttribute(ATTR_EXPANDED);
      for (const item of classified) item.entry.root.removeAttribute(ATTR_ENTRY);
      removeHiddenSection(view.container);
    } else {
      view.container.setAttribute(ATTR_CONTAINER, view.kind);
      view.container.toggleAttribute(ATTR_EXPANDED, expanded);
      let unviewedCount = 0;
      let viewedCount = 0;
      for (const item of hiddenEntries) {
        const controls = findViewedControls(item.entry.root);
        unviewedCount += controls.unviewed.length;
        viewedCount += controls.viewed.length;
      }
      renderHiddenSection(
        view.container,
        { breakdown, activeCategories: matcher.activeCategories, expanded, unviewedCount, viewedCount },
        {
          onToggle: () => this.setDiffExpanded(stateKey, !this.isDiffExpanded(stateKey, everythingHidden)),
          onMarkViewed: () => this.markHiddenViewed(),
        },
      );
    }

    for (const [anchor, item] of view.tocItems) item.toggleAttribute(ATTR_TOC, hiddenAnchors.has(anchor));

    this.applyTree(view, stateKey, matcher);
    return { breakdown, expanded };
  }

  /**
   * Grouped layout in the virtualised files view (see `DiffView.virtualized`).
   * Rows cannot be gathered at the bottom, so hidden files vanish where they
   * are and the rows below close up over them. What is hidden is decided from
   * the tree, which lists the whole diff, and declared in a stylesheet keyed
   * on each hidden file's anchor (`ui/virtual-hidden.ts`), so a row mounting
   * between two passes is never painted first. The "N files hidden" row leads
   * the list instead of closing it — nothing is gathered below it — and is
   * rendered later in the pass, once the header's breakdown (the whole diff,
   * with line counts) is known; the mounted rows alone would count wrong.
   */
  private applyVirtualView(
    view: DiffView,
    stateKey: string,
    matcher: PathMatcher,
  ): { readonly breakdown: HiddenBreakdown; readonly expanded: boolean } {
    const classified = this.classifyEntries(view, matcher);
    for (const item of classified) item.entry.root.setAttribute(ATTR_ENTRY, item.category === null ? 'visible' : 'hidden');
    for (const item of view.tocItems.values()) item.removeAttribute(ATTR_TOC);
    // The container's own children are never the section's host here.
    removeHiddenSection(view.container);

    const tree = this.classifyTree(view, matcher);
    const hiddenFiles = tree.filter((item) => item.category !== null);
    const host = view.container.parentElement ?? view.container;
    if (hiddenFiles.length === 0) {
      view.container.removeAttribute(ATTR_CONTAINER);
      view.container.removeAttribute(ATTR_EXPANDED);
      view.container.removeAttribute(ATTR_VIRTUAL);
      removeVirtualHiddenStyles();
      removeHiddenSection(host);
      for (const item of classified) item.entry.root.removeAttribute(ATTR_ENTRY);
      this.applyTree(view, stateKey, matcher, tree);
      return { breakdown: buildBreakdown(classified), expanded: false };
    }

    const everythingHidden = hiddenFiles.length === tree.filter((item) => item.filtered !== true).length;
    const expanded = this.isDiffExpanded(stateKey, everythingHidden);
    view.container.setAttribute(ATTR_CONTAINER, view.kind);
    view.container.setAttribute(ATTR_VIRTUAL, '');
    view.container.toggleAttribute(ATTR_EXPANDED, expanded);
    applyVirtualHiddenStyles(hiddenFiles.flatMap((item) => (item.file.anchor === null ? [] : [item.file.anchor])));
    this.virtualSection = { host, everythingHidden };

    this.applyTree(view, stateKey, matcher, tree);
    // The tree's breakdown stands in for the header's until the diff is here: every file, counts where the diff knows them.
    return { breakdown: buildBreakdown(tree), expanded };
  }

  /** The virtualised view's "N files hidden" row, from the pass's final breakdown. */
  private renderVirtualSection(stateKey: string, matcher: PathMatcher, section: VirtualSection, breakdown: HiddenBreakdown, expanded: boolean): void {
    renderHiddenSection(
      section.host,
      // "Viewed" can only be pressed on mounted rows, so the shortcut is not offered here.
      { breakdown, activeCategories: matcher.activeCategories, expanded, unviewedCount: 0, viewedCount: 0, placement: 'lead' },
      {
        onToggle: () => this.setDiffExpanded(stateKey, !this.isDiffExpanded(stateKey, section.everythingHidden)),
        onMarkViewed: () => this.markHiddenViewed(),
      },
    );
  }

  /** Undo the virtualised view's chrome when another layout takes over (a setting flip on the same page). */
  private clearVirtualChrome(view: DiffView): void {
    if (!view.container.hasAttribute(ATTR_VIRTUAL)) return;
    view.container.removeAttribute(ATTR_VIRTUAL);
    removeVirtualHiddenStyles();
    for (const element of view.container.parentElement?.querySelectorAll('.geld-hidden-section[data-placement="lead"]') ?? []) element.remove();
  }

  /**
   * Inline layout: nothing moves. Hidden diffs stay in place but start
   * collapsed (using GitHub's own control, so the user can open them); the
   * file tree keeps GitHub's list and only fades the hidden files, swapping
   * their file icon for the category's. Header counts are adjusted as usual.
   */
  private applyInlineView(
    view: DiffView,
    stateKey: string,
    matcher: PathMatcher,
  ): { readonly breakdown: HiddenBreakdown; readonly expanded: boolean } {
    this.clearVirtualChrome(view);
    const classified = this.classifyEntries(view, matcher);
    for (const item of classified) item.entry.root.setAttribute(ATTR_ENTRY, item.category === null ? 'visible' : 'hidden');
    // None of the grouped chrome applies here.
    view.container.removeAttribute(ATTR_CONTAINER);
    view.container.removeAttribute(ATTR_EXPANDED);
    removeHiddenSection(view.container);
    for (const item of view.tocItems.values()) item.removeAttribute(ATTR_TOC);

    // "Expanded" here means "not collapsed by us". The state is enforced on
    // every pass (GitHub re-renders some headers expanded, e.g. rich diffs
    // that load in two steps) except for files the user has clicked, which
    // are theirs from then on. The adapters are no-ops when already in state.
    const expanded = this.isDiffExpanded(stateKey, false);
    const touched = this.inlineTouched.get(stateKey);
    for (const item of classified) {
      if (item.category === null || touched?.has(item.path) === true) continue;
      if (expanded) view.expandEntry(item.entry);
      else view.collapseEntry(item.entry);
    }

    this.applyInlineTree(view, matcher);
    return { breakdown: buildBreakdown(classified), expanded };
  }

  private applyInlineTree(view: DiffView, matcher: PathMatcher): void {
    if (view.treeRoot === null) return;
    const host = view.treeRoot.parentElement ?? document;
    removeTreeSection(host);
    removeSidebarLayout(host);
    writeAttribute(view.treeRoot, ATTR_TREE_MODE, 'inline');
    for (const file of view.treeFiles) {
      const category = view.filteredPaths.has(file.path) ? null : this.classify(matcher, file.path, null);
      writeAttribute(file.element, ATTR_TREE, category === null ? 'visible' : 'hidden');
      setInlineIcon(file.element, category);
    }
    markHiddenDirectories(view.treeDirectories);
  }

  /** Every file of the tree with its category; counts from the diff where it knows the file (the tree shows none). */
  private classifyTree(view: DiffView, matcher: PathMatcher): ClassifiedTreeFile[] {
    return view.treeFiles.map((file) => {
      const stats = this.diffFacts?.get(file.path) ?? null;
      if (view.filteredPaths.has(file.path)) return { file, path: file.path, category: null, stats, filtered: true };
      return { file, path: file.path, category: this.classify(matcher, file.path, null), stats };
    });
  }

  private applyTree(view: DiffView, stateKey: string, matcher: PathMatcher, tree: readonly ClassifiedTreeFile[] = this.classifyTree(view, matcher)): void {
    if (view.treeRoot === null) return;
    writeAttribute(view.treeRoot, ATTR_TREE_MODE, 'grouped');
    for (const element of view.treeRoot.querySelectorAll<HTMLElement>(`.${INLINE_ICON_CLASS}`)) element.remove();
    for (const element of view.treeRoot.querySelectorAll<HTMLElement>(`[${ATTR_SWAPPED_ICON}]`)) element.removeAttribute(ATTR_SWAPPED_ICON);

    const entryPaths = new Set(view.entries.map((entry) => entry.path));
    const byCategory = new Map<HiddenCategory, TreeSectionFile[]>();
    let visibleFiles = 0;
    for (const { file, category, filtered } of tree) {
      writeAttribute(file.element, ATTR_TREE, category === null ? 'visible' : 'hidden');
      if (category === null) {
        if (filtered !== true) visibleFiles += 1;
        continue;
      }
      const list = byCategory.get(category) ?? [];
      // The virtualised list mounts any file on request (GitHub's tree item takes the page there), so none is pending.
      const name = file.path.split('/').pop() ?? file.path;
      const described = file.element.getAttribute('aria-label');
      const annotationLabel = described !== null && described.startsWith(name) && described !== name ? described : null;
      list.push({ path: file.path, available: view.virtualized || entryPaths.has(file.path), statusIcon: file.statusIcon, trailingVisual: file.trailingVisual, annotationLabel, status: this.diffFacts?.get(file.path)?.status ?? null });
      byCategory.set(category, list);
    }

    markHiddenDirectories(view.treeDirectories);

    const host = view.treeRoot.parentElement ?? document;
    const searching = fileFilterQuery(view.treeRoot) !== '';
    // While the reader types in the filter, a panel left without a match stays, at 0, so the accordion does not come
    // and go with every keystroke.
    if (searching) {
      for (const { file, filtered } of tree) {
        if (filtered !== true) continue;
        const category = this.classify(matcher, file.path, null);
        if (category !== null && !byCategory.has(category)) byCategory.set(category, []);
      }
    }
    const present = new Set<string>(Array.from(byCategory.keys(), (category) => category.id));
    if (present.size === 0) {
      // Nothing hidden: GitHub's sidebar stays exactly as it was.
      this.searchPanel = null;
      removeTreeSection(host);
      removeSidebarLayout(host);
      return;
    }

    // One panel open at a time. While the reader types in GitHub's file filter, a panel left without a match gives way
    // to the first that has one, and comes back as soon as it matches again. Fall back to GitHub's tree if the panel's
    // category has nothing on this page.
    const home = this.activePanel.get(stateKey) ?? CHANGES_SECTION_ID;
    let active = home;
    if (searching) {
      const matches = new Map<string, number>([[CHANGES_SECTION_ID, visibleFiles]]);
      for (const [category, files] of byCategory) matches.set(category.id, files.length);
      active = panelForSearch(home, [CHANGES_SECTION_ID, ...this.catalog.categories.map((category) => category.id)], matches);
    }
    if (active !== CHANGES_SECTION_ID && !present.has(active)) active = CHANGES_SECTION_ID;
    this.searchPanel = searching && active !== home ? { stateKey, panel: active } : null;
    this.shownPanel.set(stateKey, active);
    // Headers are bound once, so they read the panel shown now rather than the one shown when they were built.
    const activate = (panel: string): void => {
      const current = this.shownPanel.get(stateKey) ?? this.activePanel.get(stateKey) ?? CHANGES_SECTION_ID;
      this.activePanel.set(stateKey, current === panel ? CHANGES_SECTION_ID : panel);
      this.searchPanel = null;
      this.apply();
    };

    applySidebarLayout(view.treeRoot, active);
    renderChangesHeader(view.treeRoot, { count: visibleFiles, active: active === CHANGES_SECTION_ID, view: view.kind }, () =>
      activate(CHANGES_SECTION_ID),
    );

    removeTreeSection(host, present);
    let previous: HTMLElement | null = null;
    for (const category of this.catalog.categories) {
      const files = byCategory.get(category);
      if (files === undefined) continue;
      previous = renderTreeSection(
        view.treeRoot,
        { category, view: view.kind, stateKey, files, active: active === category.id },
        () => activate(category.id),
        (path) => this.reveal(path, stateKey),
        previous,
      );
    }
    pinSidebarHeaders(view.treeRoot);
  }

  /**
   * GitHub hides whitespace-only changes when the URL carries `?w=1`. Rewrite
   * the "Files changed" links so navigation lands there directly, and redirect
   * once when a diff page was opened without it (the content script already
   * did so at `document_start` when it could; this catches SPA navigations
   * and records the reader's `?w=0` opt-outs).
   */
  private applyWhitespace(page: PageInfo, view: DiffView | null, url: URL): void {
    if (!this.settings.hideWhitespace) return;
    rewriteFilesLinksForWhitespace((pageKey) => this.whitespace.isOptedOut(pageKey));
    if (view === null) return;
    if (page.kind !== 'pull-files' && page.kind !== 'commit' && page.kind !== 'compare') return;
    this.whitespace.ensure(url, page.stateKey);
  }

  /** Expand the hidden section and scroll a specific hidden file into view. */
  private reveal(path: string, stateKey: string): void {
    const view = this.currentView;
    if (view === null) return;
    countUsage('hidden_file_revealed');
    this.cancelAlign?.();
    this.cancelAlign = null;
    if (this.settings.groupHidden && !this.isDiffExpanded(stateKey, false)) this.setDiffExpanded(stateKey, true);

    const entry = view.entries.find((candidate) => candidate.path === path);
    if (entry === undefined) {
      // Not in the DOM: GitHub's React view virtualises the list and the legacy
      // view loads big diffs progressively. Remember the request and go looking.
      this.pendingReveal = { path, stateKey, attempts: 0, seek: null, navigatedAt: null, detoured: false };
      this.seekEntry(view, this.pendingReveal);
      return;
    }
    this.finishReveal(view, entry, stateKey, true);
  }

  /**
   * Move the page so the target's diff gets rendered. Legacy pages load
   * everything once the end is reached, so scroll there. The React view only
   * renders what is on screen, so binary-search the scroll position using the
   * file tree's order (the diff list follows it) until the entry appears. Its
   * virtualised mode knows where every file is: GitHub's own tree item takes
   * the page there and mounts the row. The rows it measures on the way (a
   * large diff loading, comment rows folding) move everything below without
   * the list re-anchoring, so the row can slip away again before the next
   * pass sees it; after a few passes without it the item is asked again, and
   * every ask lands nearer as more rows are measured.
   */
  private seekEntry(view: DiffView, pending: PendingReveal): void {
    if (view.virtualized) {
      if (pending.navigatedAt !== null && pending.attempts - pending.navigatedAt < VIRTUAL_NAVIGATION_PASSES) return;
      const index = view.treeFiles.findIndex((candidate) => candidate.path === pending.path);
      const file = view.treeFiles[index];
      if (file === undefined) {
        this.pendingReveal = null;
        return;
      }
      // Selecting the file that is already selected does nothing (the page scrolled away from it since): select a
      // neighbour first, and the target on the pass GitHub's re-render brings.
      const neighbour = view.treeFiles[index + 1] ?? view.treeFiles[index - 1];
      if (!pending.detoured && neighbour !== undefined && isSelectedTreeItem(file.element)) {
        pending.detoured = true;
        activateTreeItem(neighbour.element);
        return;
      }
      pending.navigatedAt = pending.attempts;
      pending.detoured = false;
      activateTreeItem(file.element);
      return;
    }
    const order = new Map(view.treeFiles.map((file, index) => [file.path, index] as const));
    const target = order.get(pending.path);
    if (view.kind === 'legacy' || target === undefined) {
      this.nudgeProgressiveLoading(view);
      return;
    }
    const scroller = document.scrollingElement ?? document.documentElement;
    const maxScroll = Math.max(0, scroller.scrollHeight - window.innerHeight);
    const total = Math.max(1, view.treeFiles.length - 1);
    let seek = pending.seek;
    let next: number;
    if (seek === null) {
      // First guess: the file's share of the tree, as a share of the page.
      seek = { lo: 0, hi: maxScroll, last: null };
      pending.seek = seek;
      next = Math.round((maxScroll * target) / total);
    } else {
      // Narrow the bounds using what got rendered at the position we last set
      // (not scrollY, which GitHub may still be animating).
      const rendered = view.entries.map((entry) => order.get(entry.path)).filter((index): index is number => index !== undefined);
      if (seek.last !== null && rendered.length > 0) {
        if (Math.max(...rendered) < target) seek.lo = seek.last;
        else if (Math.min(...rendered) > target) seek.hi = seek.last;
      }
      // The page grows as the virtualiser measures more rows; keep the upper bound honest.
      if (seek.hi >= maxScroll - 8) seek.hi = maxScroll;
      if (seek.hi - seek.lo < 8) {
        // Converged without finding it: the orders differ; fall back to the end.
        this.nudgeProgressiveLoading(view);
        return;
      }
      next = Math.round((seek.lo + seek.hi) / 2);
    }
    seek.last = next;
    window.scrollTo({ top: next, behavior: 'instant' });
  }

  private finishReveal(view: DiffView, entry: DiffEntry, stateKey: string, scroll: boolean): void {
    this.pendingReveal = null;
    view.expandEntry(entry);
    // Inline layout: opening it on request counts as the user's choice.
    if (!this.settings.groupHidden) this.markTouched(stateKey, entry.path);
    // The virtualiser replaces a row's element freely (re-measuring remounts it): the row that is there now is the one to mark.
    const live = (): HTMLElement | null => (entry.root.isConnected ? entry.root : liveEntryRoot(entry));
    requestAnimationFrame(() => {
      const root = live();
      if (root === null) return;
      if (scroll) root.scrollIntoView({ block: 'start', behavior: 'instant' });
      root.setAttribute(ATTR_FLASH, '');
      setTimeout(() => live()?.removeAttribute(ATTR_FLASH), 1600);
      if (entry.anchor !== null) history.replaceState(history.state, '', `#${entry.anchor}`);
      // A virtualised list keeps measuring rows above the target for seconds after it lands (a 9000px diff mounting
      // at its estimated height first), each time moving the target; the alignment holds longer there.
      if (scroll) this.keepAligned(live, view.virtualized ? VIRTUAL_ALIGN_MS : ALIGN_MS, !view.virtualized);
    });
  }

  /**
   * Diff bodies above the target load lazily as we scroll past them, pushing
   * the target down after we aligned it. Re-align a few times while that
   * settles, but stop as soon as the user scrolls on their own. `live` names
   * the target's current element (a virtualised row can be remounted meanwhile).
   * `offset` is where its top belongs below the viewport's, its scroll margin by default.
   */
  private keepAligned(live: () => HTMLElement | null, holdMs: number, settleWhenStable: boolean, offset?: number): void {
    const first = live();
    if (first === null) return;
    const scrollMargin = offset ?? (Number.parseFloat(getComputedStyle(first).scrollMarginTop) || 0);
    const deadline = performance.now() + holdMs;
    let stableChecks = 0;
    let stopped = false;
    const stop = (): void => {
      stopped = true;
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('keydown', stop);
      if (this.cancelAlign === stop) this.cancelAlign = null;
    };
    this.cancelAlign = stop;
    const options: AddEventListenerOptions = { passive: true, once: true };
    window.addEventListener('wheel', stop, options);
    window.addEventListener('touchstart', stop, options);
    window.addEventListener('keydown', stop, options);

    const check = (): void => {
      if (stopped) return;
      const target = live();
      if (performance.now() > deadline || target === null) return stop();
      const drift = target.getBoundingClientRect().top - scrollMargin;
      if (Math.abs(drift) > 4) {
        stableChecks = 0;
        // Correct by the drift itself rather than re-running scrollIntoView, so
        // a virtualised list settling above us does not cause visible jumps.
        window.scrollBy({ top: drift, behavior: 'instant' });
      } else if (settleWhenStable && (stableChecks += 1) >= 3) {
        // A plain list is settled once it has stayed put; a virtualised one mounts more rows above at any moment
        // until the hold ends, so a quiet half-second there proves nothing.
        return stop();
      }
      setTimeout(check, 150);
    };
    setTimeout(check, 150);
  }

  private nudgeProgressiveLoading(view: DiffView): void {
    const last = view.container.lastElementChild;
    (last ?? view.container).scrollIntoView({ block: 'end', behavior: 'instant' });
  }

  /** Called after every apply: finish a reveal once its diff has been rendered. */
  private continuePendingReveal(view: DiffView, stateKey: string): void {
    const pending = this.pendingReveal;
    if (pending === null) return;
    if (pending.stateKey !== stateKey || pending.attempts >= MAX_REVEAL_ATTEMPTS) {
      this.pendingReveal = null;
      return;
    }
    const entry = view.entries.find((candidate) => candidate.path === pending.path);
    if (entry !== undefined) {
      this.finishReveal(view, entry, stateKey, true);
      return;
    }
    pending.attempts += 1;
    this.seekEntry(view, pending);
  }

  /**
   * Header totals. On pull request and commit pages the head commit is known,
   * so the raw diff (cached on disk per commit) is the only source: it is
   * final the moment it is available, whereas DOM totals step down file by
   * file while GitHub streams the diff in. Until it is available GitHub's own
   * numbers stay untouched; there is never an intermediate value. Pages
   * without a commit key (compare) use the DOM once every file is rendered.
   */
  private applyHeaderTotals(
    page: PageInfo,
    url: URL,
    matcher: PathMatcher,
    view: DiffView | null,
    renderedEntryCount: number,
    hidden: HiddenBreakdown | null,
  ): { readonly hidden: HiddenBreakdown | null; readonly all: ChangeTotals | null; readonly hasGroups: boolean } {
    const sha = this.diffShaFor(page, url);
    let groups = this.headerGroupsFor(page);
    if (this.syncCountsStandIn(page, sha, groups, url)) groups = this.headerGroupsFor(page);
    const headerFileCount = groups.map((group) => group.original?.files ?? 0).reduce((a, b) => Math.max(a, b), 0);
    const expectedFileCount = Math.max(headerFileCount, view?.treeFiles.length ?? 0);
    const domIsComplete = view !== null && (expectedFileCount === 0 || renderedEntryCount >= expectedFileCount);

    let headerHidden: HiddenBreakdown | null = null;
    let allTotals: ChangeTotals | null = groups.find((group) => group.original !== null)?.original ?? null;
    if (this.configPending(repoFromPathname(url.pathname)) || this.headHeld(page)) {
      // Settle once, with the repository's config included and for the head GitHub names, rather than twice.
      this.headerGroups = [];
    } else if (page.diffUrl !== null && groups.length > 0 && (sha !== null || !domIsComplete)) {
      // The page's own diff: first in line whether or not its head SHA has been read yet.
      const state = this.requestPageDiff(page, sha);
      if (state.status === 'ready') {
        const folding = this.settings;
        const fromDiff = breakdownFromFiles(filesCountedLike(state.files, allTotals), matcher, folding, view?.filteredPaths ?? null);
        headerHidden = fromDiff.hidden;
        // GitHub's header gives the line counts but no file count (that is on the Files tab); the diff knows it, so
        // the tooltip's Essential and Total rows can say "N files" like the category rows between them.
        allTotals = allTotals === null ? fromDiff.all : allTotals.files === 0 ? { ...allTotals, files: fromDiff.all.files } : allTotals;
      } else if (state.status === 'failed' && domIsComplete) {
        headerHidden = hidden ?? EMPTY_BREAKDOWN;
      }
    } else if (domIsComplete) {
      headerHidden = hidden ?? EMPTY_BREAKDOWN;
    }
    if (headerHidden !== null) {
      this.settledHeader = { stateKey: page.stateKey, diffUrl: page.diffUrl, sha, hidden: headerHidden, categories: matcher.activeCategories, files: allTotals?.files ?? 0 };
      this.applyHeader(groups, headerHidden, matcher.activeCategories, allTotals?.files ?? 0);
    } else {
      // A new head commit (or another page) invalidates what we settled on.
      if (this.settledHeader !== null && (this.settledHeader.stateKey !== page.stateKey || this.settledHeader.diffUrl !== page.diffUrl || this.settledHeader.sha !== sha)) {
        this.settledHeader = null;
      }
      this.headerGroups = [];
    }
    return { hidden: headerHidden, all: allTotals, hasGroups: groups.length > 0 };
  }

  /**
   * What stands in a pull request header with no line counts of GitHub's (`syncCountsStandIn`): Geld's counts the moment
   * they are ready, else Geld's skeleton in place of GitHub's. Ready is the page's diff (what is hidden), the
   * repository's config (what hides it) and GitHub's own totals (`headerDiffstat`, one quick request: Geld's numbers are
   * those totals less what it hides, as when it rewrites GitHub's counts, so GitHub's read the same when they render and
   * nothing moves). With no totals from GitHub the diff's own sums do. A diff that cannot be had leaves GitHub's totals
   * as they are, as GitHub's counts would be. True when the header changed (and was marked to be read again).
   */
  private syncCountsStandIn(page: PageInfo, sha: string | null, groups: readonly HeaderStatGroup[], url: URL): boolean {
    let want: StandIn | null = null;
    const pullPath = /^\/[^/]+\/[^/]+\/pull\/\d+/.exec(url.pathname)?.[0] ?? null;
    const standsIn = page.kind.startsWith('pull') && page.diffUrl !== null && pullPath !== null && groups.every((group) => isCountsStandIn(group.host));
    if (standsIn && this.headHeld(page)) {
      // The head GitHub names is still to come: the payload's may be from before a push, so its counts wait with it.
      want = 'skeleton';
    } else if (standsIn && page.diffUrl !== null && pullPath !== null) {
      // GitHub's totals are the whole pull request's, so a Files tab narrowed to a commit or range counts its own diff.
      // The new page's header shows GitHub's totals beside the branch names, hidden while Geld's stand in the tab row.
      const github = page.commits === undefined ? (branchGroupTotals() ?? headerDiffstat(pullPath, sha, () => this.onCountsStandInChanged())) : null;
      const state = this.requestPageDiff(page, sha);
      if (state.status === 'failed') want = github ?? null;
      else if (state.status === 'ready' && github !== undefined && !this.configPending(repoFromPathname(url.pathname))) {
        want = github ?? state.files.reduce((sum, file) => ({ additions: sum.additions + file.additions, deletions: sum.deletions + file.deletions }), { additions: 0, deletions: 0 });
      } else want = 'skeleton';
    }
    this.countsStandInWanted = want;
    const changed = syncCountsStandIn(want);
    if (changed) this.onCountsStandInChanged();
    return changed;
  }

  /**
   * Geld's own nodes make no passes (`isIgnorableMutation`), so a stand-in put in place or taken away on a path that
   * does not finish the header (before paint, or while the repository's config is pending) asks for one itself:
   * without it the stand-in kept GitHub-shaped zeros, unrewritten, and the review group never stood beside it.
   */
  private onCountsStandInChanged(): void {
    this.headerDirty = true;
    this.schedule();
  }

  /** Header-only pass for the pre-paint paths; the full apply() follows debounced. */
  private applyHeaderNow(): void {
    if (this.stopped || !this.settings.enabled || this.deferWhileHidden()) return;
    if (!extensionAlive()) {
      this.stop();
      return;
    }
    const url = new URL(window.location.href);
    const page = describePage(url);
    if (page.diffUrl === null || isSignInInterstitial()) return;
    const repo = repoFromPathname(url.pathname);
    if (repo !== null && !decideRepo(this.repoRules, repo).allowed) return;
    this.enterPage(page);
    this.currentPage = page;
    this.askHeadOnArrival(page);
    phase('header-now', () => this.applyHeaderTotals(page, url, this.matcherFor(repo), null, 0, null));
    this.observer?.takeRecords();
  }

  /** The page's header stat groups: the last scan while it still holds, else a fresh one. */
  private headerGroupsFor(page: PageInfo): readonly HeaderStatGroup[] {
    const cached = this.headerScan;
    const holds =
      cached !== null &&
      cached.stateKey === page.stateKey &&
      !this.headerDirty &&
      cached.groups.every((group) => group.host.isConnected && group.additions?.isConnected !== false && group.deletions?.isConnected !== false);
    if (holds) return cached.groups;
    const groups = findHeaderStatGroups();
    this.headerScan = { stateKey: page.stateKey, groups };
    this.headerDirty = false;
    return groups;
  }

  /**
   * The page's head SHA, read once per page state (the read scans attributes
   * and the embedded JSON payload), except on the conversation tab, whose
   * commit rows are read every time: a push appends one live under the same
   * page state, and the diff, header counts and paths follow the new head as
   * they do after the files view's refresh (`onFilesRefresh`).
   */
  /** The SHA the page's diff is keyed by: a narrowed Files tab's commit (or its range's head), else the head. */
  private diffShaFor(page: PageInfo, url: URL): string | null {
    // Narrowed to a commit or a range: that commit keys its diff, never the pull request's head.
    if (page.commits !== undefined) return narrowedHead(page.commits).toLowerCase();
    return this.headShaFor(page, url);
  }

  /** The commit's own SHA on a commit page, the pull request's head on its pages, whatever commit a Files tab is narrowed to. */
  private headShaFor(page: PageInfo, url: URL): string | null {
    if (page.kind === 'commit') return shaFromCommitUrl(url.pathname);
    if (!page.kind.startsWith('pull')) return null;
    const cached = this.headShaCache;
    const live = page.kind === 'pull-conversation' ? conversationHeadSha() : null;
    if (live !== null) {
      if (cached !== null && cached.stateKey === page.stateKey && cached.sha !== null && cached.sha !== live) {
        this.diffSource.cancelImportContext();
        this.settledHeader = null;
        this.headerDirty = true;
      }
      this.headShaCache = { stateKey: page.stateKey, sha: live };
      return live;
    }
    if (cached !== null && cached.stateKey === page.stateKey && cached.sha !== null) return cached.sha;
    const sha = detectHeadSha();
    this.headShaCache = { stateKey: page.stateKey, sha };
    return sha;
  }

  /**
   * GitHub refetched the files view's data: a push landed and the reader took
   * the refresh. The page's static payload still names the old head, so the
   * head is asked of GitHub's commits data; a new one re-keys the diff (the
   * `.diff` URL is the same, the SHA tells the entries apart) and the next
   * pass fetches it, header and tree counts following.
   */
  private onFilesRefresh(): void {
    const page = this.currentPage;
    if (page === null || !page.kind.startsWith('pull') || !this.mayDressPage()) return;
    this.askHead(page, false);
  }

  /**
   * A new page state: the head, the header settled for it and the head GitHub named belong to the page left, even
   * when this is the same pull request again (`/pulls` and back, after a push). Reached in-document, the page's own
   * payload may be the document's first page's, so GitHub is asked for the head and the header waits for it.
   */
  private enterPage(page: PageInfo): void {
    if (page.stateKey === this.enteredKey) return;
    this.diffSource.cancelImportContext();
    const first = this.enteredKey === null;
    this.enteredKey = page.stateKey;
    if (!first) this.navigatedInDocument = true;
    this.headShaCache = null;
    this.settledHeader = null;
    this.headerDirty = true;
    this.headHold = null;
    this.headAsks += 1;
    forgetAskedHead();
    this.headAskFor = this.navigatedInDocument && page.kind.startsWith('pull') && page.commits === undefined ? page.stateKey : null;
  }

  /** The ask `enterPage` wanted, once the page is one Geld dresses: a sign-in page or a repository left out asks nothing. */
  private askHeadOnArrival(page: PageInfo): void {
    if (this.headAskFor !== page.stateKey || !this.mayDressPage()) return;
    this.headAskFor = null;
    this.askHead(page, true);
  }

  private headHeld(page: PageInfo): boolean {
    const hold = this.headHold;
    return hold !== null && hold.stateKey === page.stateKey && page.commits === undefined && Date.now() < hold.until;
  }

  /** Ask GitHub's Commits data for the head; a different one than the page read re-keys the diff, and the header follows. */
  private askHead(page: PageInfo, hold: boolean): void {
    const pullPath = /^\/[^/]+\/[^/]+\/pull\/\d+/.exec(window.location.pathname)?.[0];
    if (pullPath === undefined) return;
    const generation = (this.headAsks += 1);
    const stateKey = page.stateKey;
    if (hold) {
      const held = { stateKey, until: Date.now() + HEAD_HOLD_MS };
      this.headHold = held;
      setTimeout(() => {
        if (this.headHold !== held) return;
        this.headHold = null;
        this.schedule();
      }, HEAD_HOLD_MS);
    }
    void fetchHeadSha(pullPath).then((sha) => {
      if (generation !== this.headAsks || this.currentPage?.stateKey !== stateKey) return;
      const held = this.headHold !== null;
      this.headHold = null;
      if (sha === null || (this.headShaCache?.stateKey === stateKey && this.headShaCache.sha === sha)) {
        if (sha !== null) rememberAskedHead(pullPath, sha);
        if (held) this.schedule();
        return;
      }
      rememberAskedHead(pullPath, sha);
      this.diffSource.cancelImportContext();
      this.headShaCache = { stateKey, sha };
      // Header counts come from the diff of that head and nothing else; the settled value belongs to the old one.
      this.settledHeader = null;
      this.headerDirty = true;
      this.schedule();
    });
  }

  private applyHeader(groups: readonly HeaderStatGroup[], hidden: HiddenBreakdown, categories: readonly HiddenCategory[], files = 0): void {
    for (const group of groups) applyHeaderStats(group, hidden, categories, files);
    this.headerGroups = groups.map((group) => ({ group, additionsText: group.additions?.textContent ?? null }));
  }

  /**
   * GitHub's React header is mounted several times while a page streams in,
   * each time with the unfiltered numbers. Called from the mutation callback
   * (before paint): if a header we rewrote is gone or reverted, rewrite the
   * current one immediately with the numbers we already settled on.
   */
  private reassertHeader(): void {
    const settled = this.settledHeader;
    if (settled === null || this.currentPage?.stateKey !== settled.stateKey) return;
    // The live URL, not `currentPage`: this runs before paint, and after a move from one narrowed diff to another the
    // pass that updates `currentPage` has not run yet, so the settled counts would land in the new view's header.
    if (describePage(new URL(window.location.href)).diffUrl !== settled.diffUrl) return;
    const stale = this.headerGroups.some(
      ({ group, additionsText }) => !group.host.isConnected || (group.additions !== null && group.additions.textContent !== additionsText),
    );
    if (!stale) return;
    const groups = this.currentPage === null ? findHeaderStatGroups() : this.headerGroupsFor(this.currentPage);
    if (groups.length === 0) return;
    this.applyHeader(groups, settled.hidden, settled.categories, settled.files);
    // The remounted header took the review button with it.
    if (this.currentPage !== null) this.placeQuickReview(this.currentPage, new URL(window.location.href));
  }

  /** The tab bar's "Submit review", before the line counts on every pull request tab (quick-review.ts). */
  private placeQuickReview(page: PageInfo, url: URL): void {
    applyQuickReview(this.settings.quickReview, { page, groups: this.headerGroupsFor(page), headSha: () => this.headShaFor(page, url), digest: this.settings.prOverview, holdToMerge: this.settings.holdToMerge });
  }

  private publish(state: TabState): void {
    this.lastState = state;
    const json = JSON.stringify(state);
    if (json === this.lastStateJson) return;
    this.lastStateJson = json;
    this.hooks.onTabState(state);
  }

  private teardownView(): void {
    removeDiffSyntax();
    for (const element of queryAll(`[${ATTR_CONTAINER}]`)) {
      element.removeAttribute(ATTR_CONTAINER);
      element.removeAttribute(ATTR_EXPANDED);
      element.removeAttribute(ATTR_VIRTUAL);
    }
    removeVirtualHiddenStyles();
    this.virtualSection = null;
    for (const attribute of [ATTR_ENTRY, ATTR_TREE, ATTR_TREE_MODE, ATTR_TOC, ATTR_FLASH, ATTR_SWAPPED_ICON, ATTR_WRAP]) {
      for (const element of queryAll(`[${attribute}]`)) element.removeAttribute(attribute);
    }
    for (const element of queryAll(`.${INLINE_ICON_CLASS}`)) element.remove();
    clearCommentRows(document);
    clearTestFolds(document);
    removeHiddenSection(document);
    removeTreeSection(document);
    removeSidebarLayout(document);
    this.currentView = null;
    this.lastFiles = { view: null, breakdown: null, expanded: false, renderedEntryCount: 0 };
  }

  private readonly onHashChange = (): void => {
    onReviewHashChange(this.settings);
    if (this.settings.testOutline || this.settings.hideImportLines) this.schedule();
  };

  private readonly onPageReady = (): void => this.schedule();

  private readonly onBeforeMatch = (event: Event): void => {
    onReviewBeforeMatch(event, this.settings);
  };

  /**
   * GitHub's counts beside the new page's branch names give way to Geld's in the tab row (`tab-counts.ts`) on every
   * pull request page Geld dresses, and the decision is kept for the next load's first frame.
   */
  private syncTabCounts(): void {
    const path = window.location.pathname;
    if (!/^\/[^/]+\/[^/]+\/pull\/\d+(?:\/|$)/.test(path)) {
      setTabCounts(false);
      return;
    }
    const on = this.mayDressPage();
    if (setTabCounts(on)) {
      this.headerScan = null;
      this.headerDirty = true;
    }
    // A sign-in page says nothing about the repository, and a dead context about the settings.
    if (!isSignInInterstitial() && extensionAlive()) rememberTabCounts(repoFromPathname(path), on);
  }

  /** What a pass checks before touching the page, for the work done before paint between passes. */
  private mayDressPage(): boolean {
    if (!this.settings.enabled || !extensionAlive() || isSignInInterstitial()) return false;
    const repo = repoFromPathname(window.location.pathname);
    return repo === null || decideRepo(this.repoRules, repo).allowed;
  }

  /** `rebuild`: the page is dressed again right after, so the digest keeps what the reader opened and unfolded. */
  private teardown(rebuild = false): void {
    this.diffSource.cancelImportContext();
    this.cancelAlign?.();
    this.cancelAlign = null;
    document.documentElement.removeAttribute(ATTR_DRESSED);
    // A rebuild stands the counts in the tab row again at once: GitHub's beside the branch names would show for a frame.
    if (!rebuild) setTabCounts(false);
    removeAttachmentLightbox();
    this.settledHeader = null;
    this.headerGroups = [];
    this.headerScan = null;
    this.headerDirty = true;
    this.teardownView();
    teardownReviewOverview(rebuild ? 'rebuild' : 'stop');
    removeTrackerLinks();
    removeRelatedLinks();
    removeQuickReview();
    removePrListStats();
    removeCommitHover();
    removeAuthorHiding();
    removePeoplePresence();
    removeCreatePullRetry();
    removeBlockedListHiding();
    removeSurfaceStyles();
    for (const group of findHeaderStatGroups()) restoreHeaderStats(group);
    // Cleared first: the stand-in is not Geld's UI, so its removal is a mutation, and the observer would put it back.
    this.countsStandInWanted = null;
    removeCountsStandIn();
    for (const element of queryAll('[data-geld-original]')) restoreManagedText(element);
    for (const element of queryAll('[data-geld-stat-host]')) detachBreakdownTooltip(element);
    removeTooltipElement();
    this.observer?.takeRecords();
  }
}

