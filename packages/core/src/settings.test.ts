import {
  DEFAULT_SETTINGS,
  DIGEST_VIEWS,
  allCategories,
  digestViewOf,
  digestViewPatch,
  describeAdvancedSettings,
  hasAdvancedSettings,
  isAutoViewed,
  isAutoViewedForAll,
  mergeCustomCategoryEdit,
  isCategoryEnabled,
  isGroupEnabled,
  isTestGroupEnabled,
  normalizeAiBaseUrl,
  normalizeHost,
  normalizeSettings,
  parsePatternList,
  withCustomCategory,
  withAutoViewedForAll,
  withoutCustomCategory,
} from './settings';
import type { CustomCategory } from './categories';

describe('autoViewed', () => {
  it('is off for every category unless set, keeps built-in and existing custom ids, and goes with a deleted category', () => {
    expect(isAutoViewed(DEFAULT_SETTINGS, 'tests')).toBe(false);
    const settings = normalizeSettings({
      customCategories: [{ id: 'custom:agent', title: 'Agent files', icon: 'tag', patterns: ['*.spec.ts'] }],
      autoViewed: { tests: true, docs: 'yes', 'custom:agent': true, 'custom:gone': true },
    });
    expect(settings.autoViewed).toEqual({ tests: true, 'custom:agent': true });
    expect(isAutoViewed(settings, 'custom:agent')).toBe(true);
    expect(withoutCustomCategory(settings, 'custom:agent').autoViewed).toEqual({ tests: true });
  });

  it('reads and sets every category at once for the popup switch, judged by the categories that are on', () => {
    const ids = ['tests', 'docs', 'generated'] as const;
    expect(isAutoViewedForAll(DEFAULT_SETTINGS, ids)).toBe(false);
    const all = withAutoViewedForAll(DEFAULT_SETTINGS, ids, true);
    expect(all.autoViewed).toEqual({ tests: true, docs: true, generated: true });
    expect(isAutoViewedForAll(all, ids)).toBe(true);
    // Only tests is on by default, so a category that is off does not hold the switch back.
    expect(isAutoViewedForAll({ ...DEFAULT_SETTINGS, autoViewed: { tests: true } }, ids)).toBe(true);
    expect(isAutoViewedForAll({ ...all, categories: { ...all.categories, tests: false } }, ids)).toBe(false);
    expect(withAutoViewedForAll(all, ids, false).autoViewed).toEqual({ tests: false, docs: false, generated: false });
  });
});

describe('normalizeSettings', () => {
  it('enables the attachment lightbox for existing settings and preserves an explicit opt-out', () => {
    expect(DEFAULT_SETTINGS.attachmentLightbox).toBe(true);
    expect(normalizeSettings({}).attachmentLightbox).toBe(true);
    expect(normalizeSettings({ attachmentLightbox: 'false' }).attachmentLightbox).toBe(true);
    expect(normalizeSettings({ attachmentLightbox: false }).attachmentLightbox).toBe(false);
  });

  it('returns defaults for garbage', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings('nope')).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ enabled: 'yes', customPatterns: [1, 2] })).toEqual(DEFAULT_SETTINGS);
  });

  it('migrates the old hideTests flag into the tests category', () => {
    const migrated = normalizeSettings({ hideTests: false });
    expect(isCategoryEnabled(migrated, 'tests')).toBe(false);
    expect(isCategoryEnabled(migrated, 'generated')).toBe(false);
  });

  it('keeps unknown category keys out and falls back to category defaults', () => {
    const settings = normalizeSettings({
      categories: { generated: true, bogus: true, 'custom:gone': false },
      groups: { 'tests/e2e': false, 'tests/nope': false, 'tests/Nope': false, 'nope/x': 1, 'tests/x': 'no' },
    });
    expect(settings.categories).toEqual({ generated: true });
    // A well-formed key for a group this build does not know survives (it may
    // belong to a newer catalog); malformed keys and non-boolean values do not.
    expect(settings.groups).toEqual({ 'tests/e2e': false, 'tests/nope': false });
    expect(isCategoryEnabled(settings, 'tests')).toBe(true);
    expect(isCategoryEnabled(settings, 'generated')).toBe(true);
    expect(isGroupEnabled(settings, 'tests', 'e2e')).toBe(false);
    expect(isGroupEnabled(settings, 'tests', 'unit')).toBe(true);
  });

  it('migrates testGroups and customPatterns from earlier versions', () => {
    const migrated = normalizeSettings({ testGroups: { e2e: false, nope: 1 }, customPatterns: ['*.golden', '!keep/**'] });
    expect(isTestGroupEnabled(migrated, 'e2e')).toBe(false);
    expect(migrated.groups).toEqual({ 'tests/e2e': false });
    expect(migrated.categoryPatterns).toEqual({ tests: ['*.golden', '!keep/**'] });
    expect(hasAdvancedSettings(migrated, 'tests')).toBe(true);
    expect(hasAdvancedSettings(migrated, 'docs')).toBe(false);
    expect(describeAdvancedSettings(migrated, 'tests')).toBe('1 group off · 2 extra patterns');
    expect(describeAdvancedSettings({ ...migrated, categoryPatterns: { tests: ['[acme/*]', '*.golden'] } }, 'tests')).toBe('1 group off · 1 extra pattern');
    expect(describeAdvancedSettings(migrated, 'docs')).toBeNull();
  });

  it('drops the retired large category settings and requires the new explicit opt-in', () => {
    const migrated = normalizeSettings({
      categories: { tests: false, large: true },
      groups: { 'large/large': false, 'tests/e2e': false },
      categoryPatterns: { large: ['vendor/**'], tests: ['*.golden'] },
    });
    expect(migrated.categories).toEqual({ tests: false });
    expect(migrated.groups).toEqual({ 'tests/e2e': false });
    expect(migrated.categoryPatterns).toEqual({ tests: ['*.golden'] });
    expect(migrated.hideLargeDiffs).toBe(false);
    expect(isCategoryEnabled(migrated, 'large')).toBe(false);

    const optedIn = normalizeSettings({ hideLargeDiffs: true, categories: { large: false } });
    expect(optedIn.categories).toEqual({});
    expect(optedIn.hideLargeDiffs).toBe(true);
    expect(isCategoryEnabled(optedIn, 'large')).toBe(true);
  });

  it('reads custom categories, dropping broken or duplicate ones', () => {
    const settings = normalizeSettings({
      customCategories: [
        { id: 'custom:tokens', title: '  Design tokens ', icon: 'paintbrush', patterns: ['tokens/**'], noun: 'token', nounPlural: 'tokens' },
        { id: 'custom:tokens', title: 'Duplicate', icon: 'tag', patterns: [] },
        { id: 'not-namespaced', title: 'Bad id', icon: 'tag', patterns: [] },
        { id: 'custom:no-title', title: '', icon: 'tag', patterns: [] },
        { id: 'custom:odd-icon', title: 'Odd', icon: 'unicorn', patterns: 'nope' },
      ],
      categories: { 'custom:tokens': false, 'custom:odd-icon': true, 'custom:missing': true },
    });
    expect(settings.customCategories).toEqual([
      { id: 'custom:tokens', title: 'Design tokens', icon: 'paintbrush', patterns: ['tokens/**'], noun: 'token', nounPlural: 'tokens' },
      { id: 'custom:odd-icon', title: 'Odd', icon: 'tag', patterns: [] },
    ]);
    expect(settings.categories).toEqual({ 'custom:tokens': false, 'custom:odd-icon': true });
    expect(isCategoryEnabled(settings, 'custom:tokens')).toBe(false);
    expect(isCategoryEnabled(settings, 'custom:odd-icon')).toBe(true);
    expect(allCategories(settings).map((category) => category.id).slice(0, 3)).toEqual(['custom:tokens', 'custom:odd-icon', 'tests']);
    const without = withoutCustomCategory(settings, 'custom:tokens');
    expect(without.customCategories.map((custom) => custom.id)).toEqual(['custom:odd-icon']);
    expect(without.categories).toEqual({ 'custom:odd-icon': true });
    const replaced = withCustomCategory(without, { id: 'custom:odd-icon', title: 'Renamed', icon: 'tag', patterns: ['x/**'] });
    expect(replaced.customCategories).toEqual([{ id: 'custom:odd-icon', title: 'Renamed', icon: 'tag', patterns: ['x/**'] }]);
  });

  it('parses textarea lists', () => {
    expect(parsePatternList(' a \n\n# c\n b ')).toEqual(['a', 'b']);
  });

  it('reads review conversation settings', () => {
    // Review bots are the repository's and organization's to declare (`customBots`): an older personal list is dropped.
    expect(normalizeSettings({ compactTimeline: 'minimal', prOverview: false, reviewBots: ['acme[bot]'] })).toEqual({
      ...DEFAULT_SETTINGS,
      compactTimeline: 'minimal',
      prOverview: false,
    });
  });

  it('keeps when the digest view was chosen, empty until then', () => {
    expect(DEFAULT_SETTINGS.digestViewChosenAt).toBe('');
    expect(normalizeSettings({ digestViewChosenAt: '2026-11-06T20:00:00.000Z' }).digestViewChosenAt).toBe('2026-11-06T20:00:00.000Z');
    expect(normalizeSettings({ digestViewChosenAt: 7 }).digestViewChosenAt).toBe('');
  });
});

describe('digest views', () => {
  const at = '2026-11-06T20:00:00.000Z';

  it('reads the view from the digest switch and the timeline folding', () => {
    expect(digestViewOf(DEFAULT_SETTINGS)).toBe('digest');
    expect(digestViewOf({ prOverview: true, compactTimeline: 'minimal' })).toBe('digest');
    expect(digestViewOf({ prOverview: true, compactTimeline: 'off' })).toBe('digest-timeline');
    expect(digestViewOf({ prOverview: false, compactTimeline: 'off' })).toBe('github');
  });

  it('makes each view and records when it was chosen', () => {
    for (const view of DIGEST_VIEWS) {
      const patch = digestViewPatch(DEFAULT_SETTINGS, view, at);
      expect(digestViewOf({ ...DEFAULT_SETTINGS, ...patch })).toBe(view);
      expect(patch.digestViewChosenAt).toBe(at);
    }
  });

  it('keeps the timeline folding the reader had when turning the digest off or folding again', () => {
    expect(digestViewPatch({ compactTimeline: 'minimal' }, 'github', at).compactTimeline).toBe('minimal');
    expect(digestViewPatch({ compactTimeline: 'minimal' }, 'digest', at).compactTimeline).toBe('minimal');
    expect(digestViewPatch({ compactTimeline: 'off' }, 'digest', at).compactTimeline).toBe('compact');
    expect(digestViewPatch({ compactTimeline: 'off' }, 'github', at).compactTimeline).toBe('off');
  });
});

describe('normalizeAiBaseUrl', () => {
  it('reduces a pasted gateway URL to the base every request builds on', () => {
    expect(normalizeAiBaseUrl('https://ai-gateway.vercel.sh/v1/')).toBe('https://ai-gateway.vercel.sh');
    expect(normalizeAiBaseUrl('https://openrouter.ai/api/v1')).toBe('https://openrouter.ai/api');
    expect(normalizeAiBaseUrl('https://ai-gateway.vercel.sh/typesafe')).toBe('https://ai-gateway.vercel.sh');
    expect(normalizeAiBaseUrl('  https://api.openai.com  ')).toBe('https://api.openai.com');
    expect(normalizeAiBaseUrl('https://gw.example.com/v2beta')).toBe('https://gw.example.com/v2beta');
    expect(normalizeAiBaseUrl('api.openai.com')).toBe('https://api.openai.com');
    expect(normalizeAiBaseUrl('openrouter.ai/api/v1/')).toBe('https://openrouter.ai/api');
    expect(normalizeAiBaseUrl('http://localhost:11434')).toBe('http://localhost:11434');
    expect(normalizeAiBaseUrl('  ')).toBe('');
  });

  it('is what normalizeSettings applies to aiBaseUrl', () => {
    expect(normalizeSettings({ aiBaseUrl: 'https://ai-gateway.vercel.sh/v1' }).aiBaseUrl).toBe('https://ai-gateway.vercel.sh');
    expect(normalizeSettings({}).aiEnabled).toBe(false);
    expect(normalizeSettings({ aiEnabled: true, aiJev: true }).aiJev).toBe(true);
  });
});

describe('normalizeHost', () => {
  it('accepts hostnames and URLs, lower-cased and stripped', () => {
    expect(normalizeHost('GHE.Example.com')).toBe('ghe.example.com');
    expect(normalizeHost('https://ghe.example.com/acme/repo/pull/1')).toBe('ghe.example.com');
    expect(normalizeHost(' git.corp.internal ')).toBe('git.corp.internal');
  });

  it('rejects github.com, bare words and junk', () => {
    expect(normalizeHost('github.com')).toBeNull();
    expect(normalizeHost('localhost')).toBeNull();
    expect(normalizeHost('')).toBeNull();
    expect(normalizeHost('ftp://x.y')).toBeNull();
  });

  it('normalises stored enterprise hosts', () => {
    expect(normalizeSettings({ enterpriseHosts: ['https://GHE.example.com/x', 'nope', 'git.corp.io'] }).enterpriseHosts).toEqual([
      'ghe.example.com',
      'git.corp.io',
    ]);
  });
});

describe('mergeCustomCategoryEdit', () => {
  const base: CustomCategory = { id: 'custom:tokens', title: 'Tokens', icon: 'tag', patterns: ['tokens/**'], noun: 'token', nounPlural: 'tokens' };

  it('keeps what another window changed and writes only what this editor changed', () => {
    // Elsewhere: a new icon and a new pattern. Here: only the name.
    const latest: CustomCategory = { ...base, icon: 'paintbrush', patterns: ['tokens/**', 'theme/**'] };
    const edited: CustomCategory = { ...base, title: 'Design tokens' };
    expect(mergeCustomCategoryEdit(base, edited, latest)).toEqual({ ...latest, title: 'Design tokens' });
  });

  it('writes this editor\'s patterns and count labels when they changed, over the stored ones', () => {
    const latest: CustomCategory = { ...base, patterns: ['tokens/**', 'theme/**'], noun: 'item' };
    const edited: CustomCategory = { ...base, patterns: ['design/**'], nounPlural: 'design tokens' };
    expect(mergeCustomCategoryEdit(base, edited, latest)).toEqual({ id: 'custom:tokens', title: 'Tokens', icon: 'tag', patterns: ['design/**'], noun: 'item', nounPlural: 'design tokens' });
  });

  it('reads stored comments and spacing as no change to the patterns, as the editor saves them', () => {
    const commented: CustomCategory = { ...base, patterns: ['# note', '', '  tokens/**  '] };
    const latest: CustomCategory = { ...commented, patterns: ['# note', 'tokens/**', 'theme/**'] };
    // The editor saves its text cleaned: the comment and spaces go, the one pattern stays.
    const edited: CustomCategory = { ...commented, title: 'Design tokens', patterns: ['tokens/**'] };
    expect(mergeCustomCategoryEdit(commented, edited, latest)?.patterns).toEqual(['# note', 'tokens/**', 'theme/**']);
  });

  it('clears a count label this editor emptied, and reports a category deleted elsewhere', () => {
    const edited: CustomCategory = { id: base.id, title: base.title, icon: base.icon, patterns: base.patterns, noun: 'token' };
    expect(mergeCustomCategoryEdit(base, edited, base)).toEqual({ id: base.id, title: base.title, icon: base.icon, patterns: base.patterns, noun: 'token' });
    expect(mergeCustomCategoryEdit(base, { ...base, title: 'Renamed' }, undefined)).toBeNull();
  });
});

