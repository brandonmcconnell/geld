import { parseIssueTracker } from './trackers';
import type { IssueTrackerConfig } from './trackers';
import type { AnyCategoryId, Catalog, CategoryId, CustomCategory, GroupKey, HiddenCategory } from './categories';
import { BUNDLED_CATALOG, CATEGORY_IDS, categoryById, groupKey, hiddenCategoryFromCustom, isCategoryId, isCustomCategoryId, isWellFormedGroupKey } from './categories';
import { isCategoryIconName } from './category-icons';
import type { TestPatternGroupId } from './test-patterns';
import { isTestPatternGroupId } from './test-patterns';

/**
 * User settings. Everything here is persisted to `browser.storage.sync` so it
 * follows the user across devices.
 */
export interface GeldSettings {
  /** Master switch. When off, GitHub pages are left untouched. */
  readonly enabled: boolean;
  /**
   * Which categories of files to hide (built-in or custom ids); missing keys
   * fall back to the category default (tests and custom categories on, the
   * other built-ins off).
   */
  readonly categories: Readonly<Partial<Record<AnyCategoryId, boolean>>>;
  /**
   * Built-in pattern groups switched off, keyed `category/group`
   * (`tests/snapshots`, `generated/lockfiles`); missing keys mean enabled.
   */
  readonly groups: Readonly<Partial<Record<GroupKey, boolean>>>;
  /**
   * Extra patterns per built-in category (one per line in the UI). Lines
   * starting with `!` rescue paths from that category; `[owner/repo]` lines
   * scope the patterns that follow to matching repositories (`[*]` returns to
   * global). Custom categories keep their patterns on the category itself.
   */
  readonly categoryPatterns: Readonly<Partial<Record<CategoryId, readonly string[]>>>;
  /**
   * Categories (built-in or custom ids) whose hidden files Geld marks as viewed on pull requests, through GitHub's
   * own Viewed control, so its "N of M files viewed" counter only waits on the files left to review. Off for every
   * category unless set.
   */
  readonly autoViewed: Readonly<Partial<Record<AnyCategoryId, boolean>>>;
  /** Categories the user defined, in the order they are matched (before built-ins). */
  readonly customCategories: readonly CustomCategory[];
  /**
   * Repositories where Geld stays off, with gitignore semantics: `owner/repo`
   * or `owner` (= `owner/*`) excludes, `!owner/repo` re-includes, last match
   * wins, `*` excludes everything (use with `!acme/*` for an allowlist).
   */
  readonly repoRules: readonly string[];
  /**
   * Layout for hidden files. `true`: moved to a collapsible section at the
   * bottom of the diff and to their own sidebar panels (the accordion).
   * `false`: left in place, collapsed and faded, with their category's icon
   * in the file tree. Counts are adjusted either way.
   */
  readonly groupHidden: boolean;
  /** Show hidden files expanded instead of collapsed. Counts are adjusted either way. */
  readonly expandedByDefault: boolean;
  /**
   * Inside files that stay visible, collapse changed lines that only touch
   * code comments (or are blank), with a row that says how many and shows
   * them on click. Header counts exclude those lines.
   */
  readonly hideCommentLines: boolean;
  /**
   * In test files, fold each test's body under its declaration line, so the diff reads as the titles that were
   * added, removed, renamed or changed; a fold opens to the full source.
   */
  readonly testOutline: boolean;
  /**
   * The reader's own test declaration syntaxes, one per line, read before the built-ins: a name (`scenario`), a
   * kind and a name (`suite: feature`), or a `/regex/` with a `(?<title>…)` group (`parseTestSyntax`).
   */
  readonly testSyntaxes: readonly string[];
  /**
   * Hide files with 1000+ changed lines. Deliberately separate from the normal
   * category picker: large diffs are often the work that most needs review.
   */
  readonly hideLargeDiffs: boolean;
  /**
   * Load the diffs GitHub collapses for being large (1000+ changed lines) as
   * soon as the page renders, for files Geld leaves visible.
   */
  readonly expandLargeDiffs: boolean;
  /** Show `+N −M` (excluding hidden files) next to each pull request in PR lists, and the breakdown tooltip on hovered commit links. */
  readonly showListStats: boolean;
  /**
   * Pull requests to hide in lists and stacks, by author login: one pattern
   * per line, `*` wildcards, case-insensitive (`*[bot]` hides every GitHub
   * App such as dependabot[bot] or renovate[bot]).
   */
  readonly hiddenAuthors: readonly string[];
  /** Ask GitHub to hide whitespace-only changes (`?w=1`) on diff pages. */
  readonly hideWhitespace: boolean;
  /** Honour the browser keyboard shortcut that toggles hidden files. */
  readonly shortcutEnabled: boolean;
  /** Show the hidden-file count on the toolbar icon. */
  readonly showBadge: boolean;
  /**
   * Fetch the signed pattern catalog from the Geld repository (daily) and use
   * it when it is newer than the bundled one. Off: only the patterns that
   * shipped with this build are used.
   */
  readonly autoUpdatePatterns: boolean;
  /** Send Geld's own errors, scrubbed of anything naming a page, repository or person, to geld.sh. Opt-in. */
  readonly errorReports: boolean;
  /** Send anonymous usage statistics (installs, updates, one daily ping with the version) to geld.sh. On by default. */
  readonly usageStats: boolean;
  /**
   * When the reader answered the extension's privacy prompt (`usageStats` and `errorReports`, from the prompt or by
   * turning either on or off in the options), as an ISO time. Empty until then, which is what shows the prompt.
   */
  readonly consentDecidedAt: string;
  /** GitHub Enterprise Server hostnames Geld also runs on (permission granted by the user). */
  readonly enterpriseHosts: readonly string[];
  /**
   * Whether a repository's own `.github/geld.yml` (and its organisation's
   * defaults) may add to these settings on that repository. `ask` waits for a
   * one-time decision per repository, made in the popup.
   */
  readonly repoConfigs: RepoConfigMode;
  /**
   * On pull request conversation pages, render the Geld review panel (digest,
   * bot verdicts, timeline compaction). Off: leave the conversation tab alone.
   */
  readonly prOverview: boolean;
  /**
   * How far to fold the PR timeline. `off` only shows the panel. `compact`
   * (default) folds bot review comments and low-signal events. `minimal` also
   * folds human comments that belong to done items.
   */
  readonly compactTimeline: CompactTimelineMode;
  /**
   * When the reader last chose how pull requests look (`DigestView`, from the
   * digest's intro, its View menu or the line shown while it is off), as an
   * ISO time. Empty until then, which is what shows the digest's intro once.
   */
  readonly digestViewChosenAt: string;
  /**
   * How the digest's main list is arranged: by `type` (bots, CI, reviews,
   * rounds, activity — the default) or by `batch` (every push as one row
   * holding what landed since the previous one).
   */
  readonly reviewGrouping: ReviewGrouping;
  /**
   * Shorten the PR description above the digest: fold each section under its
   * heading (innermost sections closed), and cut a long description with no
   * headings to 500px behind a "Show full description" control.
   */
  readonly collapseDescription: boolean;
  readonly attachmentLightbox: boolean;
  /** A "Related links" section in the conversation sidebar: the tickets, chat threads, agent sessions and docs the description links to. */
  readonly relatedLinks: boolean;
  /**
   * Put a "Submit review" button in the pull request's tab bar, beside the
   * line counts, on every tab (the Files changed tab's own button gives way to it).
   */
  readonly quickReview: boolean;
  /** A Chat button in the digest's Geld row that opens the chat sidebar (the assistant and the agents that worked on the pull request). */
  readonly chatSidebar: boolean;
  /**
   * Holding ⌘ (Ctrl off a Mac) turns the header's status pill into a 1-click
   * merge where GitHub would merge the pull request now. Off, the pill only
   * opens its menu of statuses.
   */
  readonly holdToMerge: boolean;
  /**
   * Extra bot logins to treat as review bots (one per line). Built-in bots
   * (Bugbot, Greptile, Copilot, …) are always recognised.
   */
  readonly reviewBots: readonly string[];
  /**
   * The checks that track review bots' runs, `login: check name` per line (`check-rules.ts`): while one runs its bot
   * reads running, and its conclusion is the run's word until the bot's comments say more. A login here is a review
   * bot whether or not `reviewBots` lists it. A key of its own, since older versions read `reviewBots` as bare logins.
   */
  readonly reviewBotChecks: readonly string[];
  /** Checks to show in the Reports row, `name: check name` per line. */
  readonly reportChecks: readonly string[];
  /** Checks to show in the Previews row, `name: check name` per line; a Details link off GitHub is the preview. */
  readonly previewChecks: readonly string[];
  /**
   * The master switch for every AI feature. Off, the gateway settings below
   * stay as they are and nothing is ever requested; on, they take effect once
   * a gateway URL, key and model are all set (otherwise it behaves as off).
   */
  readonly aiEnabled: boolean;
  /** OpenAI-compatible gateway origin for optional in-browser rewrites. Empty means unset. */
  readonly aiBaseUrl: string;
  /** Model id at that gateway for the prose work (consolidation, TL;DR, fixes). Never an evaluation model. */
  readonly aiModel: string;
  readonly issueTracker:IssueTrackerConfig|null;
  /**
   * Use a decision model (typed, probabilistic answers, no prose; TypeSafe's
   * Jev by default) for the decisions in front of the prose model - which
   * items report the same problem, what a folded comment is. Through the
   * gateway when it serves one, else Jev with the user's own TypeSafe key.
   * The key keeps its old name: settings ids are permanent.
   */
  readonly aiJev: boolean;
  /** Decision model at the gateway for those decisions. Empty means automatic: Jev where the gateway offers it, else the gateway's own. */
  readonly aiDecisionModel: string;
  /**
   * Suggested fixes on review items. `bots`: show the fix a review bot
   * attached (a ```suggestion block). `ai`: only fixes the consolidation
   * model proposes. `all`: both. `off`: never show one.
   */
  readonly suggestedFixes: SuggestedFixMode;
  /**
   * The coding agent the triage hands open findings to first. `auto` lets the pull request decide: the agent its
   * author used (from its related links) when the reader is that author, else the menu's order.
   */
  readonly codingAgent: CodingAgentId;
  /** A triage fix committed with Apply resolves the threads it answers; a repository's `review.resolveOnFix: false` turns it off there too. */
  readonly resolveOnFix: boolean;
}

/** Ids shared with `@geld/review`'s coding agent registry (`CODING_AGENTS`), which keys its entries by them. */
export const CODING_AGENT_IDS = ['auto', 'cursor', 'copilot', 'claude', 'codex', 'devin', 't3code'] as const;
export type CodingAgentId = (typeof CODING_AGENT_IDS)[number];

export function isCodingAgentId(value: unknown): value is CodingAgentId {
  return typeof value === 'string' && CODING_AGENT_IDS.some((id) => id === value);
}

export const SUGGESTED_FIX_MODES = ['all', 'bots', 'ai', 'off'] as const;
export type SuggestedFixMode = (typeof SUGGESTED_FIX_MODES)[number];

export function isSuggestedFixMode(value: unknown): value is SuggestedFixMode {
  return typeof value === 'string' && SUGGESTED_FIX_MODES.some((mode) => mode === value);
}

export const REPO_CONFIG_MODES = ['always', 'ask', 'never'] as const;
export type RepoConfigMode = (typeof REPO_CONFIG_MODES)[number];

export const REVIEW_GROUPINGS = ['type', 'batch'] as const;
export type ReviewGrouping = (typeof REVIEW_GROUPINGS)[number];

export function isReviewGrouping(value: unknown): value is ReviewGrouping {
  return typeof value === 'string' && REVIEW_GROUPINGS.some((mode) => mode === value);
}

export const COMPACT_TIMELINE_MODES = ['off', 'compact', 'minimal'] as const;
export type CompactTimelineMode = (typeof COMPACT_TIMELINE_MODES)[number];

export function isRepoConfigMode(value: unknown): value is RepoConfigMode {
  return typeof value === 'string' && REPO_CONFIG_MODES.some((mode) => mode === value);
}

export function isCompactTimelineMode(value: unknown): value is CompactTimelineMode {
  return typeof value === 'string' && COMPACT_TIMELINE_MODES.some((mode) => mode === value);
}

/**
 * How a pull request's conversation looks, as the reader picks it: Geld's
 * digest with GitHub's timeline folded into it, the digest above GitHub's
 * whole timeline, or GitHub's page alone. Stored as `prOverview` and
 * `compactTimeline`, which the settings pages still offer on their own.
 */
export const DIGEST_VIEWS = ['digest', 'digest-timeline', 'github'] as const;
export type DigestView = (typeof DIGEST_VIEWS)[number];

export function digestViewOf(settings: Pick<GeldSettings, 'prOverview' | 'compactTimeline'>): DigestView {
  if (!settings.prOverview) return 'github';
  return settings.compactTimeline === 'off' ? 'digest-timeline' : 'digest';
}

/** The settings that make `view`, chosen at `at` (ISO). A folded timeline keeps its depth (`minimal` stays). */
/** What the reader allows Geld to send: the two optional categories of the privacy prompt. */
export interface ConsentChoice {
  readonly usageStats: boolean;
  readonly errorReports: boolean;
}

/** A privacy choice as the settings it writes, its time recorded so the prompt shows no more. */
export function consentPatch(choice: ConsentChoice, at: string): Pick<GeldSettings, 'usageStats' | 'errorReports' | 'consentDecidedAt'> {
  return { usageStats: choice.usageStats, errorReports: choice.errorReports, consentDecidedAt: at };
}

export function digestViewPatch(settings: Pick<GeldSettings, 'compactTimeline'>, view: DigestView, at: string): Pick<GeldSettings, 'prOverview' | 'compactTimeline' | 'digestViewChosenAt'> {
  const folded: CompactTimelineMode = settings.compactTimeline === 'off' ? 'compact' : settings.compactTimeline;
  if (view === 'github') return { prOverview: false, compactTimeline: settings.compactTimeline, digestViewChosenAt: at };
  return { prOverview: true, compactTimeline: view === 'digest' ? folded : 'off', digestViewChosenAt: at };
}

export const DEFAULT_SETTINGS: GeldSettings = {
  enabled: true,
  categories: {},
  groups: {},
  categoryPatterns: {},
  autoViewed: {},
  customCategories: [],
  repoRules: [],
  groupHidden: true,
  expandedByDefault: false,
  hideCommentLines: false,
  testOutline: true,
  testSyntaxes: [],
  hideLargeDiffs: false,
  expandLargeDiffs: true,
  showListStats: true,
  hiddenAuthors: [],
  hideWhitespace: false,
  shortcutEnabled: true,
  showBadge: true,
  autoUpdatePatterns: true,
  errorReports: false,
  usageStats: true,
  enterpriseHosts: [],
  repoConfigs: 'ask',
  prOverview: true,
  compactTimeline: 'compact',
  digestViewChosenAt: '',
  consentDecidedAt: '',
  reviewGrouping: 'type',
  collapseDescription: true,
  attachmentLightbox: true,
  relatedLinks: true,
  quickReview: true,
  chatSidebar: true,
  holdToMerge: false,
  reviewBots: [],
  reviewBotChecks: [],
  reportChecks: [],
  previewChecks: [],
  aiEnabled: false,
  aiBaseUrl: '',
  aiModel: '',
  issueTracker:null,
  aiJev: false,
  aiDecisionModel: '',
  suggestedFixes: 'bots',
  codingAgent: 'auto',
  resolveOnFix: true,
};

/**
 * A gateway URL as the user pasted it, reduced to its origin-plus-path base:
 * trailing slashes and a versioned tail (`/v1`, `/v2`, or the `/typesafe`
 * compatibility prefix) come off, since every request adds its own
 * `/v1/...` path. `https://ai-gateway.vercel.sh/v1/` and
 * `https://openrouter.ai/api/v1` both become usable bases.
 */
export function normalizeAiBaseUrl(value: string): string {
  const trimmed = value.trim();
  // A bare host ("api.openai.com") is https; saved without a scheme, every request would be a relative URL.
  const withScheme = trimmed === '' || /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return withScheme
    .replace(/\/+$/, '')
    .replace(/\/(?:v\d+|typesafe)$/i, '')
    .replace(/\/+$/, '');
}

export const SETTINGS_STORAGE_KEY = 'sync:settings' as const;

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function bool(record: Record<string, unknown>, key: keyof GeldSettings, fallback: boolean): boolean {
  const value = record[key];
  return typeof value === 'boolean' ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readCategories(value: unknown, legacyHideTests: unknown, customIds: ReadonlySet<string>): Partial<Record<AnyCategoryId, boolean>> {
  const result: Partial<Record<AnyCategoryId, boolean>> = {};
  if (isRecord(value)) {
    for (const [key, enabled] of Object.entries(value)) {
      if (typeof enabled !== 'boolean') continue;
      // `large` moved from the generic category picker to `hideLargeDiffs`.
      // Its old value is intentionally discarded so this risky option resets.
      if (key === 'large') continue;
      // Flags for custom categories that no longer exist are dropped.
      if (isCategoryId(key) || (isCustomCategoryId(key) && customIds.has(key))) result[key] = enabled;
    }
  } else if (typeof legacyHideTests === 'boolean') {
    // Settings saved before categories existed.
    result.tests = legacyHideTests;
  }
  return result;
}

function readAutoViewed(value: unknown, customIds: ReadonlySet<string>): Partial<Record<AnyCategoryId, boolean>> {
  const result: Partial<Record<AnyCategoryId, boolean>> = {};
  if (!isRecord(value)) return result;
  for (const [key, on] of Object.entries(value)) {
    if (typeof on === 'boolean' && (isCategoryId(key) || (isCustomCategoryId(key) && customIds.has(key)))) result[key] = on;
  }
  return result;
}

function readGroups(value: unknown, legacyTestGroups: unknown): Partial<Record<GroupKey, boolean>> {
  const result: Partial<Record<GroupKey, boolean>> = {};
  if (isRecord(value)) {
    for (const [key, enabled] of Object.entries(value)) {
      // Well-formed keys for groups this build does not know are kept, not
      // dropped: they may belong to a newer pattern catalog (or have been
      // written by a newer extension into the shared gist), and losing them
      // would silently turn those groups back on there.
      if (key.startsWith('large/')) continue;
      if (isWellFormedGroupKey(key) && typeof enabled === 'boolean') result[key] = enabled;
    }
  }
  // Settings saved when only test groups could be toggled.
  if (isRecord(legacyTestGroups)) {
    for (const [key, enabled] of Object.entries(legacyTestGroups)) {
      if (isTestPatternGroupId(key) && typeof enabled === 'boolean' && result[groupKey('tests', key)] === undefined) {
        result[groupKey('tests', key)] = enabled;
      }
    }
  }
  return result;
}

function readCategoryPatterns(value: unknown, legacyCustomPatterns: unknown): Partial<Record<CategoryId, readonly string[]>> {
  const result: Partial<Record<CategoryId, readonly string[]>> = {};
  if (isRecord(value)) {
    for (const [key, lines] of Object.entries(value)) {
      if (key !== 'large' && isCategoryId(key) && isStringArray(lines) && lines.length > 0) result[key] = lines;
    }
  }
  // Settings saved when custom patterns were a single list "treated as tests".
  if (isStringArray(legacyCustomPatterns) && legacyCustomPatterns.length > 0) {
    result.tests = [...legacyCustomPatterns, ...(result.tests ?? [])];
  }
  return result;
}

function readCustomCategory(value: unknown, taken: Set<string>): CustomCategory | null {
  if (!isRecord(value)) return null;
  const { id, title, icon, patterns, noun, nounPlural } = value;
  if (!isCustomCategoryId(id) || taken.has(id)) return null;
  if (typeof title !== 'string' || title.trim() === '') return null;
  taken.add(id);
  const custom: CustomCategory = {
    id,
    title: title.trim().slice(0, 40),
    icon: isCategoryIconName(icon) ? icon : 'tag',
    patterns: isStringArray(patterns) ? patterns : [],
    ...(typeof noun === 'string' && noun.trim() !== '' ? { noun: noun.trim() } : {}),
    ...(typeof nounPlural === 'string' && nounPlural.trim() !== '' ? { nounPlural: nounPlural.trim() } : {}),
  };
  return custom;
}

function readCustomCategories(value: unknown): readonly CustomCategory[] {
  if (!Array.isArray(value)) return [];
  const taken = new Set<string>();
  const result: CustomCategory[] = [];
  for (const entry of value) {
    const custom = readCustomCategory(entry, taken);
    if (custom !== null) result.push(custom);
  }
  return result;
}

/**
 * Whether a category hides anything. Built-in defaults deliberately come from
 * the bundled catalog, never a fetched one: a remote file must not be able to
 * switch a category on for everyone.
 */
export function isCategoryEnabled(settings: GeldSettings, id: AnyCategoryId): boolean {
  if (id === 'large') return settings.hideLargeDiffs;
  const stored = settings.categories[id];
  if (stored !== undefined) return stored;
  return isCategoryId(id) ? categoryById(id, BUNDLED_CATALOG).defaultEnabled : true;
}

/** Whether a built-in pattern group applies (missing keys mean enabled). */
export function isGroupEnabled(settings: GeldSettings, categoryId: CategoryId, groupId: string): boolean {
  return settings.groups[groupKey(categoryId, groupId)] ?? true;
}

/** Shorthand for {@link isGroupEnabled} on the Tests category. */
export function isTestGroupEnabled(settings: GeldSettings, id: TestPatternGroupId): boolean {
  return isGroupEnabled(settings, 'tests', id);
}

/** Whether hidden files of this category are marked as viewed automatically (off unless set). */
export function isAutoViewed(settings: GeldSettings, id: AnyCategoryId): boolean {
  return settings.autoViewed[id] === true;
}

/** Whether every category that is on marks its hidden files as viewed (false while none is on). */
export function isAutoViewedForAll(settings: GeldSettings, ids: readonly AnyCategoryId[]): boolean {
  const on = ids.filter((id) => isCategoryEnabled(settings, id));
  return on.length > 0 && on.every((id) => isAutoViewed(settings, id));
}

/** Sets {@link isAutoViewed} for every category in `ids`, on or off, so one turned on later already follows. */
export function withAutoViewedForAll(settings: GeldSettings, ids: readonly AnyCategoryId[], value: boolean): GeldSettings {
  const autoViewed: Partial<Record<AnyCategoryId, boolean>> = { ...settings.autoViewed };
  for (const id of ids) autoViewed[id] = value;
  return { ...settings, autoViewed };
}

/** Extra user patterns for a built-in category (possibly empty). */
export function categoryPatternLines(settings: GeldSettings, categoryId: CategoryId): readonly string[] {
  return settings.categoryPatterns[categoryId] ?? [];
}

export function customCategoryById(settings: GeldSettings, id: AnyCategoryId): CustomCategory | null {
  return settings.customCategories.find((custom) => custom.id === id) ?? null;
}

/**
 * Every category the settings know about, in matching order: custom
 * categories first (a user's own definition beats a built-in), then the
 * built-ins of `catalog` in their fixed order.
 */
export function allCategories(settings: GeldSettings, catalog: Catalog = BUNDLED_CATALOG): readonly HiddenCategory[] {
  return [...settings.customCategories.map(hiddenCategoryFromCustom), ...catalog.categories];
}

/** Look up any category id; `null` when a custom id is not (or no longer) defined. */
export function findCategory(settings: GeldSettings, id: AnyCategoryId, catalog: Catalog = BUNDLED_CATALOG): HiddenCategory | null {
  if (isCategoryId(id)) return categoryById(id, catalog);
  const custom = customCategoryById(settings, id);
  return custom === null ? null : hiddenCategoryFromCustom(custom);
}

/**
 * Whether a built-in category has anything beyond its on/off switch in use:
 * a disabled group or extra patterns. UIs open the "advanced" disclosure
 * when this is true.
 */
export function hasAdvancedSettings(settings: GeldSettings, categoryId: CategoryId, catalog: Catalog = BUNDLED_CATALOG): boolean {
  return describeAdvancedSettings(settings, categoryId, catalog) !== null;
}

/**
 * Short summary of what is customised in a built-in category, for its
 * collapsed row ("1 group off · 3 extra patterns"); `null` when nothing is.
 * Only groups the catalog defines count: a stored key for a group this build
 * does not know is kept but is not something the user can see here.
 */
export function describeAdvancedSettings(settings: GeldSettings, categoryId: CategoryId, catalog: Catalog = BUNDLED_CATALOG): string | null {
  const groupsOff = categoryById(categoryId, catalog).groups.filter((group) => !isGroupEnabled(settings, categoryId, group.id)).length;
  const extra = categoryPatternLines(settings, categoryId).filter((line) => !/^\[.*\]$/.test(line)).length;
  const parts: string[] = [];
  if (groupsOff > 0) parts.push(`${groupsOff} group${groupsOff === 1 ? '' : 's'} off`);
  if (extra > 0) parts.push(`${extra} extra pattern${extra === 1 ? '' : 's'}`);
  return parts.length === 0 ? null : parts.join(' · ');
}

/** Merge a possibly partial/unknown stored value with the defaults. */
export function normalizeSettings(value: unknown): GeldSettings {
  if (typeof value !== 'object' || value === null) return DEFAULT_SETTINGS;
  const record: Record<string, unknown> = { ...value };
  const customCategories = readCustomCategories(record.customCategories);
  return {
    enabled: bool(record, 'enabled', DEFAULT_SETTINGS.enabled),
    categories: readCategories(record.categories, record.hideTests, new Set(customCategories.map((custom) => custom.id))),
    groups: readGroups(record.groups, record.testGroups),
    categoryPatterns: readCategoryPatterns(record.categoryPatterns, record.customPatterns),
    autoViewed: readAutoViewed(record.autoViewed, new Set(customCategories.map((custom) => custom.id))),
    customCategories,
    repoRules: isStringArray(record.repoRules) ? record.repoRules : DEFAULT_SETTINGS.repoRules,
    groupHidden: bool(record, 'groupHidden', DEFAULT_SETTINGS.groupHidden),
    expandedByDefault: bool(record, 'expandedByDefault', DEFAULT_SETTINGS.expandedByDefault),
    hideCommentLines: bool(record, 'hideCommentLines', DEFAULT_SETTINGS.hideCommentLines),
    testOutline: bool(record, 'testOutline', DEFAULT_SETTINGS.testOutline),
    testSyntaxes: isStringArray(record.testSyntaxes) ? record.testSyntaxes : DEFAULT_SETTINGS.testSyntaxes,
    hideLargeDiffs: bool(record, 'hideLargeDiffs', DEFAULT_SETTINGS.hideLargeDiffs),
    expandLargeDiffs: bool(record, 'expandLargeDiffs', DEFAULT_SETTINGS.expandLargeDiffs),
    showListStats: bool(record, 'showListStats', DEFAULT_SETTINGS.showListStats),
    hiddenAuthors: isStringArray(record.hiddenAuthors) ? record.hiddenAuthors : DEFAULT_SETTINGS.hiddenAuthors,
    hideWhitespace: bool(record, 'hideWhitespace', DEFAULT_SETTINGS.hideWhitespace),
    shortcutEnabled: bool(record, 'shortcutEnabled', DEFAULT_SETTINGS.shortcutEnabled),
    showBadge: bool(record, 'showBadge', DEFAULT_SETTINGS.showBadge),
    autoUpdatePatterns: bool(record, 'autoUpdatePatterns', DEFAULT_SETTINGS.autoUpdatePatterns),
    errorReports: bool(record, 'errorReports', DEFAULT_SETTINGS.errorReports),
    usageStats: bool(record, 'usageStats', DEFAULT_SETTINGS.usageStats),
    enterpriseHosts: isStringArray(record.enterpriseHosts)
      ? record.enterpriseHosts.map(normalizeHost).filter((host): host is string => host !== null)
      : DEFAULT_SETTINGS.enterpriseHosts,
    repoConfigs: isRepoConfigMode(record.repoConfigs) ? record.repoConfigs : DEFAULT_SETTINGS.repoConfigs,
    prOverview: bool(record, 'prOverview', DEFAULT_SETTINGS.prOverview),
    compactTimeline: isCompactTimelineMode(record.compactTimeline) ? record.compactTimeline : DEFAULT_SETTINGS.compactTimeline,
    digestViewChosenAt: typeof record.digestViewChosenAt === 'string' ? record.digestViewChosenAt : DEFAULT_SETTINGS.digestViewChosenAt,
    consentDecidedAt: typeof record.consentDecidedAt === 'string' ? record.consentDecidedAt : DEFAULT_SETTINGS.consentDecidedAt,
    reviewGrouping: isReviewGrouping(record.reviewGrouping) ? record.reviewGrouping : DEFAULT_SETTINGS.reviewGrouping,
    collapseDescription: bool(record, 'collapseDescription', DEFAULT_SETTINGS.collapseDescription),
    attachmentLightbox: bool(record, 'attachmentLightbox', DEFAULT_SETTINGS.attachmentLightbox),
    relatedLinks: bool(record, 'relatedLinks', DEFAULT_SETTINGS.relatedLinks),
    quickReview: bool(record, 'quickReview', DEFAULT_SETTINGS.quickReview),
    chatSidebar: bool(record, 'chatSidebar', DEFAULT_SETTINGS.chatSidebar),
    holdToMerge: bool(record, 'holdToMerge', DEFAULT_SETTINGS.holdToMerge),
    reviewBots: isStringArray(record.reviewBots) ? record.reviewBots : DEFAULT_SETTINGS.reviewBots,
    reviewBotChecks: isStringArray(record.reviewBotChecks) ? record.reviewBotChecks : DEFAULT_SETTINGS.reviewBotChecks,
    reportChecks: isStringArray(record.reportChecks) ? record.reportChecks : DEFAULT_SETTINGS.reportChecks,
    previewChecks: isStringArray(record.previewChecks) ? record.previewChecks : DEFAULT_SETTINGS.previewChecks,
    aiEnabled: bool(record, 'aiEnabled', DEFAULT_SETTINGS.aiEnabled),
    aiBaseUrl: typeof record.aiBaseUrl === 'string' ? normalizeAiBaseUrl(record.aiBaseUrl) : DEFAULT_SETTINGS.aiBaseUrl,
    issueTracker:parseIssueTracker(record.issueTracker),
    aiModel: typeof record.aiModel === 'string' ? record.aiModel.trim() : DEFAULT_SETTINGS.aiModel,
    aiJev: bool(record, 'aiJev', DEFAULT_SETTINGS.aiJev),
    aiDecisionModel: typeof record.aiDecisionModel === 'string' ? record.aiDecisionModel.trim() : DEFAULT_SETTINGS.aiDecisionModel,
    suggestedFixes: isSuggestedFixMode(record.suggestedFixes) ? record.suggestedFixes : DEFAULT_SETTINGS.suggestedFixes,
    codingAgent: isCodingAgentId(record.codingAgent) ? record.codingAgent : DEFAULT_SETTINGS.codingAgent,
    resolveOnFix: bool(record, 'resolveOnFix', DEFAULT_SETTINGS.resolveOnFix),
  };
}

/**
 * Reduce user input such as `https://ghe.example.com/org/repo` to a bare,
 * lower-case hostname. Returns `null` for anything that is not a plausible host.
 */
export function normalizeHost(input: string): string | null {
  let text = input.trim().toLowerCase();
  if (text === '') return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(text)) text = `https://${text}`;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = url.hostname;
    if (host === '' || host === 'github.com' || !host.includes('.')) return null;
    return host;
  } catch {
    return null;
  }
}

/** All hosts Geld runs on: github.com plus any configured Enterprise servers. */
export function allHosts(settings: GeldSettings): readonly string[] {
  return ['github.com', ...settings.enterpriseHosts];
}

/** Turn a textarea's contents into a clean list of lines (patterns or rules). */
export function parsePatternList(text: string): readonly string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
}

/** Keys of {@link CategoryId} in display order, for UIs. */
export const CATEGORY_ORDER: readonly CategoryId[] = CATEGORY_IDS;

/** Categories shown in the normal filter picker; risky large-diff hiding has its own setting. */
export function isCategoryInPicker(category: HiddenCategory): boolean {
  return category.id !== 'large';
}

/** Remove a custom category and every setting that referred to it. */
export function withoutCustomCategory(settings: GeldSettings, id: AnyCategoryId): GeldSettings {
  const categories: Partial<Record<AnyCategoryId, boolean>> = { ...settings.categories };
  delete categories[id];
  const autoViewed: Partial<Record<AnyCategoryId, boolean>> = { ...settings.autoViewed };
  delete autoViewed[id];
  return { ...settings, categories, autoViewed, customCategories: settings.customCategories.filter((custom) => custom.id !== id) };
}

/** Add or replace a custom category (matched by id), keeping the list order for replacements. */
/**
 * A saved custom category written from an editor that may be older than the stored one: another window, the popup or
 * gist sync can change it while the options page holds its editor open (a rebuild waits while someone edits). Each
 * field the editor changed from what it was built with (`base`) comes from the editor; every other field keeps the
 * stored category's latest value, so saving a new name never puts back an icon or patterns changed elsewhere. Null
 * when the category is no longer stored (deleted elsewhere).
 */
export function mergeCustomCategoryEdit(base: CustomCategory, edited: CustomCategory, latest: CustomCategory | undefined): CustomCategory | null {
  if (latest === undefined) return null;
  // Compared as the editor saves them: a stored list may hold comments, blank lines or spaces the editor drops.
  const cleanBase = parsePatternList(base.patterns.join('\n'));
  const cleanEdited = parsePatternList(edited.patterns.join('\n'));
  const samePatterns = cleanEdited.length === cleanBase.length && cleanEdited.every((pattern, index) => pattern === cleanBase[index]);
  const noun = (edited.noun ?? '') !== (base.noun ?? '') ? edited.noun : latest.noun;
  const nounPlural = (edited.nounPlural ?? '') !== (base.nounPlural ?? '') ? edited.nounPlural : latest.nounPlural;
  return {
    id: latest.id,
    title: edited.title !== base.title ? edited.title : latest.title,
    icon: edited.icon !== base.icon ? edited.icon : latest.icon,
    patterns: samePatterns ? latest.patterns : edited.patterns,
    ...(noun !== undefined && noun !== '' ? { noun } : {}),
    ...(nounPlural !== undefined && nounPlural !== '' ? { nounPlural } : {}),
  };
}

export function withCustomCategory(settings: GeldSettings, custom: CustomCategory): GeldSettings {
  const index = settings.customCategories.findIndex((existing) => existing.id === custom.id);
  const customCategories =
    index === -1 ? [...settings.customCategories, custom] : settings.customCategories.map((existing, position) => (position === index ? custom : existing));
  return { ...settings, customCategories };
}

export function withCategoryEnabled(settings: GeldSettings, id: AnyCategoryId, enabled: boolean): GeldSettings {
  return id === 'large' ? {...settings,hideLargeDiffs:enabled} : {...settings,categories:{...settings.categories,[id]:enabled}};
}
