import { parseIssueTracker } from './trackers';
import type { IssueTrackerConfig } from './trackers';
import { parseDocument } from 'yaml';
import type { Catalog, CategoryId, CustomCategory } from './categories';
import { BUNDLED_CATALOG, CATEGORY_IDS, catalogGroupKeys, isCategoryId, isCustomCategoryId, isGroupKey, isWellFormedGroupKey, isWellFormedId } from './categories';
import type { GeldSettings } from './settings';
import { normalizeSettings } from './settings';
import type { SettingsIssue } from './settings-validate';
import { authorRuleProblem } from './pr-authors';
import { checkBooleanMap, checkCategoryPatterns, checkCustomCategories, describeValue, isRecord } from './settings-validate';

/**
 * Repository-provided configuration: a committed `.github/geld.yml` that adds
 * to every reviewer's own settings on that repository, plus the organisation's
 * defaults in its `.github` repository (`acme/.github`). Nothing is stored by
 * Geld: the file is versioned and reviewed like any other, and whoever may
 * merge to the default branch decides what it says.
 *
 * The vocabulary is the settings document's own (`categories`, `groups`,
 * `categoryPatterns`, `customCategories`) and the same strict validator
 * checks it, plus one key of the repository's own: `reviewBots`, the review
 * bots installed on it (ids from `@geld/review`'s registry, passed in by the
 * caller as `knownBots`), so the "Request a review" menu can offer them on a
 * pull request none of them has run on yet, and `customBots`, bots of its own
 * the registry does not know (see {@link CustomBotSpec}). Personal settings (`enabled`,
 * `repoRules`, layout, …) have no place in a repository config and are
 * reported as problems.
 *
 * Hiding is Geld's whole point, which makes a repository config an attack
 * surface (a `*.ts` pattern in a compromised repository hides a backdoor from
 * reviewers). Two safeguards follow from that: the file is only applied when
 * the user allows it (the `repoConfigs` setting), and files hidden by it are
 * counted and listed exactly like files hidden by the user's own patterns.
 */

/** Path of the config inside a repository. */
export const REPO_CONFIG_PATH = '.github/geld.yml';
/** The repository holding an organisation's defaults, and the paths tried inside it (first hit wins). */
export const ORG_CONFIG_REPO = '.github';
export const ORG_CONFIG_PATHS: readonly string[] = ['geld.yml', '.github/geld.yml'];

/**
 * A review bot the repository runs that Geld's registry does not know (a private or internal one): its login, what to
 * call it, the checks that track its review and the comments that ask it to run.
 */
export interface CustomBotSpec {
  readonly login: string;
  /** What to call it; the login without `[bot]` when unset. */
  readonly name?: string;
  /** Check names that track its review, matched as the reader's `reviewBotChecks` are (`*` for any run, case ignored). */
  readonly checks: readonly string[];
  /** Comments that ask it to run, the first offered by Request a review and Rerun. */
  readonly triggers: readonly string[];
  /** The reactions it puts on a trigger comment, by what each says (see {@link CustomBotReactions}). */
  readonly reactions?: CustomBotReactions;
}

/**
 * How a bot answers a trigger comment with reactions, each by GitHub's name for it as the page's tooltips give it
 * (`thumbs up`, `eyes`, see {@link reactionName}): `running` it took the request, `done` the run is over (what it
 * posted says how it went, else nothing was found), `failed` the run did not happen or broke.
 */
export interface CustomBotReactions {
  readonly running: readonly string[];
  readonly done: readonly string[];
  readonly failed: readonly string[];
}

/** GitHub's eight reactions, as its tooltips name them ("reacted with thumbs up emoji"), with the spellings a config may use. */
const REACTION_NAMES: Readonly<Record<string, string>> = {
  '+1': 'thumbs up', thumbsup: 'thumbs up', thumbs_up: 'thumbs up', 'thumbs up': 'thumbs up', '\u{1F44D}': 'thumbs up',
  '-1': 'thumbs down', thumbsdown: 'thumbs down', thumbs_down: 'thumbs down', 'thumbs down': 'thumbs down', '\u{1F44E}': 'thumbs down',
  laugh: 'laugh', smile: 'laugh', '\u{1F604}': 'laugh',
  hooray: 'hooray', tada: 'hooray', '\u{1F389}': 'hooray',
  confused: 'confused', '\u{1F615}': 'confused',
  heart: 'heart', '\u2764\uFE0F': 'heart', '\u2764': 'heart',
  rocket: 'rocket', '\u{1F680}': 'rocket',
  eyes: 'eyes', '\u{1F440}': 'eyes',
};

/** A reaction as GitHub's tooltips name it, from any spelling a config may use (`+1`, `thumbs_up`, the emoji), else null. */
export function reactionName(value: string): string | null {
  const key = value.trim().replace(/^:|:$/g, '').toLowerCase();
  // Own keys only: `constructor` and the rest of Object's are no reaction.
  return Object.hasOwn(REACTION_NAMES, key) ? (REACTION_NAMES[key] ?? null) : null;
}

const REACTION_KINDS = ['running', 'done', 'failed'] as const;

/** The part of a settings document a repository is allowed to provide, plus what it declares about itself. */
export interface RepoConfig extends Pick<GeldSettings, 'categories' | 'groups' | 'categoryPatterns' | 'customCategories'> {
  /** Review bots installed on the repository, by registry id (`bugbot`, `coderabbit`, …), in the file's order. */
  readonly reviewBots: readonly string[];
  /** Review bots of the repository's own, in the file's order, each login once. */
  readonly customBots: readonly CustomBotSpec[];
  /** `ai`: whether AI review may run (the dashboard reads it). `resolveOnFix`: whether a triage fix resolves its threads, as the setting of that name. */
  readonly review?: { readonly ai?: boolean; readonly resolveOnFix?: boolean };
  readonly issueTracker?: IssueTrackerConfig;
}

export const EMPTY_REPO_CONFIG: RepoConfig = { categories: {}, groups: {}, categoryPatterns: {}, customCategories: [], reviewBots: [], customBots: [] };

export type RepoConfigParse = { readonly ok: true; readonly config: RepoConfig } | { readonly ok: false; readonly issues: readonly SettingsIssue[] };

const ALLOWED_KEYS = ['version', 'categories', 'groups', 'categoryPatterns', 'customCategories', 'reviewBots', 'customBots', 'review', 'issueTracker'] as const;

/** The shape of a bot id: the registry's ids are lowercase words with dashes. */
const BOT_ID = /^[a-z][a-z0-9-]*$/;

/** Settings keys that only make sense per person; a repository naming them is a mistake worth pointing out. */
const PERSONAL_KEYS = [
  'enabled',
  'repoRules',
  'hiddenAuthors',
  'groupHidden',
  'expandedByDefault',
  'hideCommentLines',
  'hideLargeDiffs',
  'showListStats',
  'hideWhitespace',
  'shortcutEnabled',
  'showBadge',
  'autoUpdatePatterns',
  'errorReports',
  'usageStats',
  'enterpriseHosts',
  'repoConfigs',
  'hideTests',
  'testGroups',
  'customPatterns',
  'prOverview',
  'compactTimeline',
  'digestViewChosenAt',
  'consentDecidedAt',
  'reviewGrouping',
  'collapseDescription',
  'aiBaseUrl',
  'aiModel',
  'aiDecisionModel',
  'suggestedFixes',
  'codingAgent',
  'autoViewed',
  'testOutline',
  'testSyntaxes',
  'attachmentLightbox',
  'relatedLinks',
] as const;

/**
 * `reviewBots`: a list of registry ids. With `knownBots` the ids are checked
 * against it (the extension passes the registry; an unknown id is a typo or
 * a bot Geld does not know yet, either way worth saying); without it only
 * the shape is checked.
 */
function checkReviewBots(issues: SettingsIssue[], path: string, value: unknown, knownBots: readonly string[] | null): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    issues.push({ path, message: `Expected a list of review bot ids, got ${describeValue(value)}.` });
    return;
  }
  const allowed = knownBots === null ? '' : ` Known bots: ${knownBots.map((id) => `"${id}"`).join(', ')}.`;
  value.forEach((entry: unknown, index) => {
    const at = `${path}[${index}]`;
    if (typeof entry !== 'string') {
      issues.push({ path: at, message: `Expected a review bot id, got ${describeValue(entry)}.${allowed}` });
      return;
    }
    if (!BOT_ID.test(entry)) {
      issues.push({ path: at, message: `"${entry}" is not a review bot id (lowercase letters, digits and dashes).${allowed}` });
      return;
    }
    if (knownBots !== null && !knownBots.includes(entry)) issues.push({ path: at, message: `"${entry}" is not a review bot Geld knows.${allowed}` });
  });
}

/** A string or a list of strings, each non-empty and on one line: a bot's checks or triggers. */
function checkTextList(issues: SettingsIssue[], path: string, value: unknown, what: string): void {
  if (value === undefined) return;
  const entries = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(entries)) {
    issues.push({ path, message: `Expected a ${what} or a list of them, got ${describeValue(value)}.` });
    return;
  }
  entries.forEach((entry: unknown, index) => {
    const at = typeof value === 'string' ? path : `${path}[${index}]`;
    if (typeof entry !== 'string' || entry.trim() === '') issues.push({ path: at, message: `Expected a ${what}, got ${describeValue(entry)}.` });
    else if (/[\r\n]/.test(entry)) issues.push({ path: at, message: `A ${what} is one line.` });
  });
}

/**
 * `customBots`: a list of mappings, each with the bot's `login` and optionally its `name`, `checks` and `triggers`.
 * Keys an entry has beyond these are left for a newer Geld (as unknown top-level keys are).
 */
function checkCustomBots(issues: SettingsIssue[], path: string, value: unknown): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    issues.push({ path, message: `Expected a list of bots, each with a \`login\`, got ${describeValue(value)}.` });
    return;
  }
  const seen = new Set<string>();
  value.forEach((entry: unknown, index) => {
    const at = `${path}[${index}]`;
    if (!isRecord(entry)) {
      issues.push({ path: at, message: `Expected a bot with a \`login\`, like { login: "my-reviewer[bot]" }, got ${describeValue(entry)}.` });
      return;
    }
    if (typeof entry.login !== 'string' || entry.login.trim() === '') issues.push({ path: `${at}.login`, message: 'Expected the bot\'s login, like "my-reviewer[bot]".' });
    else {
      const login = entry.login.trim().replace(/^@/, '');
      const problem = login.includes('*') ? `"${login}" is a pattern; name the bot's login exactly.` : authorRuleProblem(login);
      if (problem !== null) issues.push({ path: `${at}.login`, message: problem });
      else if (seen.has(login.toLowerCase())) issues.push({ path: `${at}.login`, message: `"${login}" is already listed.` });
      seen.add(login.toLowerCase());
    }
    if (entry.name !== undefined && (typeof entry.name !== 'string' || entry.name.trim() === '')) issues.push({ path: `${at}.name`, message: `Expected a name to show, got ${describeValue(entry.name)}.` });
    checkTextList(issues, `${at}.checks`, entry.checks, 'check name');
    checkTextList(issues, `${at}.triggers`, entry.triggers, 'trigger comment');
    if (typeof entry.login === 'string') checkTriggerShapes(issues, `${at}.triggers`, entry.triggers, entry.login.trim().replace(/^@/, ''));
    checkReactions(issues, `${at}.reactions`, entry.reactions);
  });
}

/** Longest trigger comment: a command, not a message. */
const MAX_TRIGGER_LENGTH = 100;

/**
 * A trigger is posted as the reader when they press Run, so it must be a command to the bot it starts and nothing
 * else: `@<the bot's handle>` or a `/command` first, no other mention, and short. Text chosen by whoever wrote the
 * config is otherwise a comment in the reader's name, which workflows acting on comments read with their authority.
 */
function checkTriggerShapes(issues: SettingsIssue[], path: string, value: unknown, login: string): void {
  const entries = typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];
  const handle = `@${login.replace(/\[bot\]$/i, '').toLowerCase()}`;
  entries.forEach((entry: unknown, index) => {
    if (typeof entry !== 'string' || entry.trim() === '' || /[\r\n]/.test(entry)) return;
    const at = typeof value === 'string' ? path : `${path}[${index}]`;
    const text = entry.trim();
    const lower = text.toLowerCase();
    const named = (lower === handle || lower.startsWith(`${handle} `)) || /^\/[a-z0-9][\w-]*(?:\s|$)/i.test(text);
    const rest = lower.startsWith(handle) ? lower.slice(handle.length) : lower;
    if (!named) issues.push({ path: at, message: `"${text}" must start with the bot's handle (${handle}) or a /command.` });
    else if (/(^|\s)@[\w-]/.test(rest)) issues.push({ path: at, message: `"${text}" mentions someone besides the bot.` });
    else if (text.length > MAX_TRIGGER_LENGTH) issues.push({ path: at, message: `A trigger comment is at most ${MAX_TRIGGER_LENGTH} characters.` });
  });
}

/** `reactions`: a mapping of `running`, `done` and `failed` to one of GitHub's reactions or a list of them, each said once. */
function checkReactions(issues: SettingsIssue[], path: string, value: unknown): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    issues.push({ path, message: `Expected a mapping of \`running\`, \`done\` and \`failed\` to reactions, got ${describeValue(value)}.` });
    return;
  }
  const said = new Map<string, string>();
  for (const kind of REACTION_KINDS) {
    const raw = value[kind];
    if (raw === undefined) continue;
    const entries = typeof raw === 'string' ? [raw] : raw;
    if (!Array.isArray(entries)) {
      issues.push({ path: `${path}.${kind}`, message: `Expected a reaction or a list of them, got ${describeValue(raw)}.` });
      continue;
    }
    entries.forEach((entry: unknown, index) => {
      const at = typeof raw === 'string' ? `${path}.${kind}` : `${path}.${kind}[${index}]`;
      const name = typeof entry === 'string' ? reactionName(entry) : null;
      if (name === null) {
        issues.push({ path: at, message: `Expected one of GitHub's reactions (+1, -1, laugh, hooray, confused, heart, rocket, eyes), got ${describeValue(entry)}.` });
        return;
      }
      const earlier = said.get(name);
      if (earlier !== undefined && earlier !== kind) issues.push({ path: at, message: `"${name}" already means ${earlier}.` });
      said.set(name, kind);
    });
  }
}

/**
 * Every problem in a parsed repository config. Unknown keys are ignored (a
 * newer Geld may understand more), personal settings are reported.
 */
export function collectRepoConfigIssues(value: unknown, catalog: Catalog = BUNDLED_CATALOG, path = '$', knownBots: readonly string[] | null = null): readonly SettingsIssue[] {
  const issues: SettingsIssue[] = [];
  if (value === null || value === undefined) return issues;
  if (!isRecord(value)) {
    issues.push({ path, message: `Expected a mapping of settings, got ${describeValue(value)}.` });
    return issues;
  }
  const at = (key: string): string => (path === '$' ? key : `${path}.${key}`);
  if (value.version !== undefined && value.version !== 1) {
    issues.push({ path: at('version'), message: `Only version 1 is understood, got ${describeValue(value.version)}.` });
  }
  for (const key of PERSONAL_KEYS) {
    if (value[key] !== undefined) {
      issues.push({ path: at(key), message: `"${key}" is a personal setting and cannot be set by a repository. Allowed keys: ${ALLOWED_KEYS.map((k) => `"${k}"`).join(', ')}.` });
    }
  }
  checkBooleanMap(issues, at('categories'), value.categories, CATEGORY_IDS, (key) => isCategoryId(key) || isCustomCategoryId(key) || isWellFormedId(key), 'category');
  checkBooleanMap(issues, at('groups'), value.groups, catalogGroupKeys(catalog), (key) => isGroupKey(key, catalog) || isWellFormedGroupKey(key), 'pattern group');
  checkCategoryPatterns(issues, at('categoryPatterns'), value.categoryPatterns);
  checkCustomCategories(issues, at('customCategories'), value.customCategories);
  checkReviewBots(issues, at('reviewBots'), value.reviewBots, knownBots);
  checkCustomBots(issues, at('customBots'), value.customBots);
  if (value.review !== undefined) {
    if (!isRecord(value.review)) issues.push({ path: at('review'), message: `Expected a mapping with \`ai\` or \`resolveOnFix\`, got ${describeValue(value.review)}.` });
    else {
      if (value.review.ai !== undefined && typeof value.review.ai !== 'boolean') issues.push({ path: at('review.ai'), message: 'Expected a boolean AI policy.' });
      if (value.review.resolveOnFix !== undefined && typeof value.review.resolveOnFix !== 'boolean') issues.push({ path: at('review.resolveOnFix'), message: `Expected true or false, got ${describeValue(value.review.resolveOnFix)}.` });
    }
  }
  if (value.issueTracker !== undefined && !parseIssueTracker(value.issueTracker)) issues.push({path:at('issueTracker'),message:'Expected a supported tracker, allowed keys and an HTTPS origin.'});
  return issues;
}

/** The `reviewBots` list of a validated document: each id once, in the file's order. */
function reviewBotsOf(value: Record<string, unknown>): readonly string[] {
  if (!Array.isArray(value.reviewBots)) return [];
  const ids: string[] = [];
  for (const entry of value.reviewBots) if (typeof entry === 'string' && !ids.includes(entry)) ids.push(entry);
  return ids;
}

function textListOf(value: unknown): readonly string[] {
  const entries = typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];
  return entries.flatMap((entry: unknown) => (typeof entry === 'string' && entry.trim() !== '' ? [entry.trim()] : []));
}

function reactionsOf(value: unknown): CustomBotReactions | null {
  if (!isRecord(value)) return null;
  const names = (kind: (typeof REACTION_KINDS)[number]): readonly string[] => [...new Set(textListOf(value[kind]).flatMap((entry) => reactionName(entry) ?? []))];
  const reactions = { running: names('running'), done: names('done'), failed: names('failed') };
  return reactions.running.length + reactions.done.length + reactions.failed.length === 0 ? null : reactions;
}

/** The `customBots` list of a validated document. */
function customBotsOf(value: Record<string, unknown>): readonly CustomBotSpec[] {
  if (!Array.isArray(value.customBots)) return [];
  const bots: CustomBotSpec[] = [];
  for (const entry of value.customBots) {
    if (!isRecord(entry) || typeof entry.login !== 'string') continue;
    const login = entry.login.trim().replace(/^@/, '');
    if (bots.some((bot) => bot.login.toLowerCase() === login.toLowerCase())) continue;
    const name = typeof entry.name === 'string' && entry.name.trim() !== '' ? entry.name.trim() : null;
    const reactions = reactionsOf(entry.reactions);
    bots.push({ login, ...(name === null ? {} : { name }), checks: textListOf(entry.checks), triggers: textListOf(entry.triggers), ...(reactions === null ? {} : { reactions }) });
  }
  return bots;
}

/**
 * Parse and validate the text of a `geld.yml`. An empty file is a valid,
 * empty config. `knownBots` is the review-bot registry's ids (see
 * {@link collectRepoConfigIssues}).
 */
export function parseRepoConfig(text: string, catalog: Catalog = BUNDLED_CATALOG, knownBots: readonly string[] | null = null): RepoConfigParse {
  // `logLevel: 'error'`: yaml would otherwise console.warn about odd keys, which in the extension lands on its Errors card.
  const doc = parseDocument(text, { prettyErrors: true, uniqueKeys: true, logLevel: 'error' });
  if (doc.errors.length > 0) {
    return {
      ok: false,
      issues: doc.errors.map((error) => {
        const pos = error.linePos?.[0];
        // Pretty errors append " at line L, column C:" plus a code excerpt; the position is reported as the path instead.
        const message = (error.message.split(/ at line \d+, column \d+:/)[0] ?? error.message).replace(/\s+/g, ' ').trim();
        return { path: pos === undefined ? '$' : `line ${pos.line}, column ${pos.col}`, message: `Not valid YAML: ${message}` };
      }),
    };
  }
  let value: unknown;
  try { value = doc.toJS(); }
  catch { return { ok: false, issues: [{ path: '$', message: 'Not valid YAML: aliases could not be resolved.' }] }; }
  const issues = collectRepoConfigIssues(value, catalog, '$', knownBots);
  if (issues.length > 0) return { ok: false, issues };
  if (value === null || value === undefined || !isRecord(value)) return { ok: true, config: EMPTY_REPO_CONFIG };
  const normalized = normalizeSettings(value);
  const issueTracker=parseIssueTracker(value.issueTracker);
  return {
    ok: true,
    config: {
      categories: normalized.categories,
      groups: normalized.groups,
      categoryPatterns: normalized.categoryPatterns,
      customCategories: normalized.customCategories,
      reviewBots: reviewBotsOf(value),
      customBots: customBotsOf(value),
      ...(issueTracker?{issueTracker}:{}),
      ...reviewPolicyOf(value.review),
    },
  };
}

function reviewPolicyOf(value: unknown): Pick<RepoConfig, 'review'> {
  if (!isRecord(value)) return {};
  const review = {
    ...(typeof value.ai === 'boolean' ? { ai: value.ai } : {}),
    ...(typeof value.resolveOnFix === 'boolean' ? { resolveOnFix: value.resolveOnFix } : {}),
  };
  return Object.keys(review).length === 0 ? {} : { review };
}

/** Whether a config changes anything at all. */
export function isEmptyRepoConfig(config: RepoConfig): boolean {
  return (
    Object.keys(config.categories).length === 0 &&
    Object.keys(config.groups).length === 0 &&
    Object.values(config.categoryPatterns).every((lines) => lines === undefined || lines.length === 0) &&
    config.customCategories.length === 0 &&
    config.reviewBots.length === 0 && config.customBots.length === 0 && config.review === undefined && config.issueTracker === undefined
  );
}

/** The review bots every config in `configs` declares, each once, organisation's first. */
export function declaredReviewBots(configs: readonly RepoConfig[]): readonly string[] {
  const ids: string[] = [];
  for (const config of configs) for (const id of config.reviewBots) if (!ids.includes(id)) ids.push(id);
  return ids;
}

/** The custom bots every config in `configs` declares, by login: the repository's entry replaces its organisation's. */
export function declaredCustomBots(configs: readonly RepoConfig[]): readonly CustomBotSpec[] {
  const bots: CustomBotSpec[] = [];
  for (const config of configs) {
    for (const bot of config.customBots) {
      const index = bots.findIndex((existing) => existing.login.toLowerCase() === bot.login.toLowerCase());
      if (index < 0) bots.push(bot);
      else bots[index] = bot;
    }
  }
  return bots;
}

/** What the configs say about resolving a triage fix's threads, the repository's word over its organisation's; `null` when none says. */
export function repoResolvesOnFix(configs: readonly RepoConfig[]): boolean | null {
  let said: boolean | null = null;
  for (const config of configs) if (config.review?.resolveOnFix !== undefined) said = config.review.resolveOnFix;
  return said;
}

/** Pattern lines are scoped by `[owner/repo]` headers; this one returns to "everywhere" before appended lines. */
const SCOPE_RESET = '[*]';

function appendPatterns(base: GeldSettings['categoryPatterns'], extra: GeldSettings['categoryPatterns']): GeldSettings['categoryPatterns'] {
  const merged: Partial<Record<CategoryId, readonly string[]>> = { ...base };
  for (const [key, lines] of Object.entries(extra)) {
    if (!isCategoryId(key) || lines === undefined || lines.length === 0) continue;
    const existing = merged[key] ?? [];
    // The user's lines may end inside a `[acme/x]` scope; never let it leak onto the repository's lines.
    merged[key] = existing.length === 0 ? lines : [...existing, SCOPE_RESET, ...lines];
  }
  return merged;
}

/**
 * Layer a repository config over the user's settings for one repository. The
 * config wins for the categories and groups it names, its patterns are added
 * after the user's (so the user's `!` rescues still apply), and its custom
 * categories follow the user's, skipping ids the user already defines.
 */
export function applyRepoConfig(settings: GeldSettings, config: RepoConfig): GeldSettings {
  const ownIds = new Set(settings.customCategories.map((custom) => custom.id));
  const customCategories: CustomCategory[] = [...settings.customCategories];
  for (const custom of config.customCategories) if (!ownIds.has(custom.id)) customCategories.push(custom);
  return {
    ...settings,
    categories: { ...settings.categories, ...config.categories },
    groups: { ...settings.groups, ...config.groups },
    categoryPatterns: appendPatterns(settings.categoryPatterns, config.categoryPatterns),
    customCategories,
  };
}

/** Several configs in priority order (organisation first, repository last: later ones win). */
export function applyRepoConfigs(settings: GeldSettings, configs: readonly RepoConfig[]): GeldSettings {
  return configs.reduce<GeldSettings>((current, config) => applyRepoConfig(current, config), settings);
}

/**
 * Patterns a repository declares as generated through `.gitattributes`
 * (`linguist-generated`, the attribute GitHub itself reads to collapse files).
 * Returned as pattern lines for the Generated category: `path linguist-generated`
 * becomes `path`, `path -linguist-generated` (or `=false`) becomes `!path`.
 * Attribute patterns follow gitignore rules, which the glob matcher shares.
 */
export function linguistGeneratedPatterns(gitattributes: string): readonly string[] {
  const lines: string[] = [];
  for (const raw of gitattributes.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const match = /^("([^"]*)"|\S+)\s+(.*)$/.exec(line);
    const token = match?.[1];
    const attributes = match?.[3];
    if (match === null || token === undefined || attributes === undefined) continue;
    let pattern = match[2] ?? token;
    if (pattern.startsWith('/')) pattern = pattern.slice(1);
    if (pattern === '') continue;
    let state: boolean | null = null;
    for (const attribute of attributes.split(/\s+/)) {
      if (attribute === 'linguist-generated' || attribute === 'linguist-generated=true') state = true;
      else if (attribute === '-linguist-generated' || attribute === 'linguist-generated=false') state = false;
      else if (attribute === '!linguist-generated') state = null;
    }
    if (state === true) lines.push(pattern);
    else if (state === false) lines.push(`!${pattern}`);
  }
  return lines;
}

/** A config holding only the `.gitattributes`-declared generated files. */
export function generatedConfigFrom(gitattributes: string): RepoConfig {
  const lines = linguistGeneratedPatterns(gitattributes);
  return lines.length === 0 ? EMPTY_REPO_CONFIG : { ...EMPTY_REPO_CONFIG, categoryPatterns: { generated: lines } };
}

/** Short summary for the popup: "2 categories, 5 patterns". */
export function describeRepoConfig(config: RepoConfig): string {
  const parts: string[] = [];
  const categories = Object.keys(config.categories).length + config.customCategories.length;
  if (categories > 0) parts.push(`${categories} ${categories === 1 ? 'category' : 'categories'}`);
  const groups = Object.keys(config.groups).length;
  if (groups > 0) parts.push(`${groups} ${groups === 1 ? 'group' : 'groups'}`);
  const patterns = Object.values(config.categoryPatterns).reduce((sum, lines) => sum + (lines?.length ?? 0), 0) + config.customCategories.reduce((sum, custom) => sum + custom.patterns.length, 0);
  if (patterns > 0) parts.push(`${patterns} ${patterns === 1 ? 'pattern' : 'patterns'}`);
  const bots = config.reviewBots.length + config.customBots.length;
  if (bots > 0) parts.push(`${bots} review ${bots === 1 ? 'bot' : 'bots'}`);
  if (config.review?.resolveOnFix === false) parts.push('fixes leave threads open');
  return parts.length === 0 ? 'no changes' : parts.join(', ');
}
