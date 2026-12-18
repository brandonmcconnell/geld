import { describe, expect, it } from 'vitest';
import { createMatcher } from './matcher';
import { applyRepoConfig, applyRepoConfigs, declaredCustomBots, declaredReviewBots, reactionName, describeRepoConfig, generatedConfigFrom, isEmptyRepoConfig, linguistGeneratedPatterns, parseRepoConfig, repoResolvesOnFix } from './repo-config';
import { DEFAULT_SETTINGS } from './settings';

describe('parseRepoConfig', () => {
  it('accepts the settings vocabulary', () => {
    const result = parseRepoConfig(`
version: 1
categories:
  docs: true
groups:
  tests/snapshots: false
categoryPatterns:
  generated:
    - "src/api/__generated__/**"
customCategories:
  - id: custom:fixtures
    title: Fixtures
    icon: package
    patterns: ["fixtures/**"]
`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.categories).toEqual({ docs: true });
    expect(result.config.groups).toEqual({ 'tests/snapshots': false });
    expect(result.config.categoryPatterns.generated).toEqual(['src/api/__generated__/**']);
    expect(result.config.customCategories).toHaveLength(1);
    expect(describeRepoConfig(result.config)).toBe('2 categories, 1 group, 2 patterns');
  });

  it('treats an empty file as an empty config', () => {
    const result = parseRepoConfig('# nothing yet\n');
    expect(result).toEqual({ ok: true, config: { categories: {}, groups: {}, categoryPatterns: {}, customCategories: [], reviewBots: [], customBots: [] } });
  });

  it('reports YAML syntax errors with a position', () => {
    const result = parseRepoConfig('categories:\n  docs: [true\n');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.path).toMatch(/^line \d+, column \d+$/);
    expect(result.issues[0]?.message).toMatch(/^Not valid YAML/);
  });

  it('collects every problem, including personal settings', () => {
    const result = parseRepoConfig(`
enabled: false
repoRules: ["acme/*"]
autoViewed:
  tests: true
attachmentLightbox: false
categories:
  docs: "yes"
categoryPatterns:
  generated: ["src/[z-a].ts"]
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.path)).toEqual(['enabled', 'repoRules', 'autoViewed', 'attachmentLightbox', 'categories.docs', 'categoryPatterns.generated[0]']);
  });

  it('reads the review bots a repository declares, checked against the registry when given', () => {
    const result = parseRepoConfig('reviewBots: [coderabbit, greptile, coderabbit]\n', undefined, ['bugbot', 'coderabbit', 'greptile']);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.reviewBots).toEqual(['coderabbit', 'greptile']);
    expect(describeRepoConfig(result.config)).toBe('2 review bots');
    expect(isEmptyRepoConfig(result.config)).toBe(false);
    expect(declaredReviewBots([result.config, { ...result.config, reviewBots: ['bugbot', 'greptile'] }])).toEqual(['coderabbit', 'greptile', 'bugbot']);
    // Without the registry only the shape is checked (the site has no bot list to hand).
    expect(parseRepoConfig('reviewBots: [anything-goes]\n').ok).toBe(true);
  });

  it('rejects review bots the registry does not know, and malformed ones', () => {
    const result = parseRepoConfig('reviewBots: [coderabbit, CodeRabbit, 7, nope]\n', undefined, ['coderabbit']);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.path)).toEqual(['reviewBots[1]', 'reviewBots[2]', 'reviewBots[3]']);
    expect(result.issues[2]?.message).toContain('Known bots: "coderabbit"');
    const notAList = parseRepoConfig('reviewBots: coderabbit\n');
    expect(notAList.ok).toBe(false);
    if (!notAList.ok) expect(notAList.issues[0]?.path).toBe('reviewBots');
  });

  it('ignores unknown keys for forward compatibility', () => {
    expect(parseRepoConfig('somethingNewer: 1\n').ok).toBe(true);
  });
});

describe('applyRepoConfig', () => {
  it('lets the repository switch categories and add patterns without dropping user rescues', () => {
    const user = { ...DEFAULT_SETTINGS, categoryPatterns: { generated: ['[acme/other]', 'vendor/**'] }, categories: { generated: false } };
    const parsed = parseRepoConfig('categories:\n  generated: true\ncategoryPatterns:\n  generated: ["dist/**"]\n');
    if (!parsed.ok) throw new Error('expected ok');
    const merged = applyRepoConfig(user, parsed.config);
    expect(merged.categories.generated).toBe(true);
    // A `[*]` reset sits between the user's (scoped) lines and the repository's.
    expect(merged.categoryPatterns.generated).toEqual(['[acme/other]', 'vendor/**', '[*]', 'dist/**']);
    expect(createMatcher(merged, 'acme/widgets').categorize('dist/bundle.js')?.id).toBe('generated');
    expect(createMatcher(merged, 'acme/widgets').categorize('vendor/x.js')).toBeNull();
  });

  it('keeps the user’s custom category when ids collide and layers org before repo', () => {
    const user = { ...DEFAULT_SETTINGS, customCategories: [{ id: 'custom:fixtures' as const, title: 'Mine', icon: 'package' as const, patterns: ['mine/**'] }] };
    const org = parseRepoConfig('customCategories:\n  - id: custom:fixtures\n    title: Theirs\n    icon: package\n    patterns: ["theirs/**"]\ncategories:\n  docs: true\n');
    const repo = parseRepoConfig('categories:\n  docs: false\n');
    if (!org.ok || !repo.ok) throw new Error('expected ok');
    const merged = applyRepoConfigs(user, [org.config, repo.config]);
    expect(merged.customCategories.map((custom) => custom.title)).toEqual(['Mine']);
    expect(merged.categories.docs).toBe(false);
  });
});

describe('linguistGeneratedPatterns', () => {
  it('turns .gitattributes lines into Generated patterns', () => {
    const text = `
# comment
*.pb.go linguist-generated=true
/docs/api/** linguist-generated
"with space/*.js" linguist-generated
vendor/keep.js -linguist-generated
other.js linguist-generated=false
plain.js diff=js
`;
    expect(linguistGeneratedPatterns(text)).toEqual(['*.pb.go', 'docs/api/**', 'with space/*.js', '!vendor/keep.js', '!other.js']);
    // Patterns only add to a category; whether Generated hides anything stays the user's call.
    expect(createMatcher(applyRepoConfig(DEFAULT_SETTINGS, generatedConfigFrom(text))).categorize('a/b/c.pb.go')).toBeNull();
    const merged = applyRepoConfig({ ...DEFAULT_SETTINGS, categories: { generated: true } }, generatedConfigFrom(text));
    expect(createMatcher(merged).categorize('a/b/c.pb.go')?.id).toBe('generated');
    expect(createMatcher(merged).categorize('vendor/keep.js')).toBeNull();
  });
});

describe('repository AI restrictions', () => {
  it('reads inline and block YAML policies without allowing malformed booleans', () => {
    expect(parseRepoConfig('review: { ai: false }')).toMatchObject({ ok: true, config: { review: { ai: false } } });
    expect(parseRepoConfig('review:\n  ai: false')).toMatchObject({ ok: true, config: { review: { ai: false } } });
    expect(parseRepoConfig('review: { ai: "false" }')).toMatchObject({ ok: false });
  });
});

it('returns a validation issue instead of throwing when YAML aliases cannot resolve',()=>{
  expect(()=>parseRepoConfig('value: *missing')).not.toThrow();
  expect(parseRepoConfig('value: *missing')).toMatchObject({ok:false,issues:[{path:'$',message:expect.stringContaining('aliases')}]});
});

describe('review.resolveOnFix', () => {
  it('reads whether a triage fix resolves its threads, beside the AI policy', () => {
    expect(parseRepoConfig('review:\n  resolveOnFix: false')).toMatchObject({ ok: true, config: { review: { resolveOnFix: false } } });
    expect(parseRepoConfig('review: { ai: true, resolveOnFix: true }')).toMatchObject({ ok: true, config: { review: { ai: true, resolveOnFix: true } } });
    expect(parseRepoConfig('review: { resolveOnFix: "no" }')).toMatchObject({ ok: false, issues: [{ path: 'review.resolveOnFix' }] });
    expect(parseRepoConfig('review: on')).toMatchObject({ ok: false, issues: [{ path: 'review' }] });
  });

  it('takes the repository’s word over its organisation’s, and nothing from configs that say nothing', () => {
    const config = (text: string) => {
      const parsed = parseRepoConfig(text);
      if (!parsed.ok) throw new Error('invalid');
      return parsed.config;
    };
    const org = config('review:\n  resolveOnFix: false');
    const repo = config('review:\n  resolveOnFix: true');
    const silent = config('reviewBots: [greptile]');
    expect(repoResolvesOnFix([org, repo])).toBe(true);
    expect(repoResolvesOnFix([org, silent])).toBe(false);
    expect(repoResolvesOnFix([silent])).toBeNull();
    expect(describeRepoConfig(org)).toBe('fixes leave threads open');
  });
});

describe('customBots', () => {
  it('reads the bots a repository runs that the registry does not know, with their checks and triggers', () => {
    const result = parseRepoConfig(`
customBots:
  - login: "@my-reviewer[bot]"
    name: My Reviewer
    checks: Internal code review
    triggers: ["@my-reviewer review", "/my-review"]
  - login: lint-bot[bot]
`);
    expect(result.ok && result.config.customBots).toEqual([
      { login: 'my-reviewer[bot]', name: 'My Reviewer', checks: ['Internal code review'], triggers: ['@my-reviewer review', '/my-review'] },
      { login: 'lint-bot[bot]', checks: [], triggers: [] },
    ]);
    expect(result.ok && describeRepoConfig(result.config)).toBe('2 review bots');
    expect(result.ok && isEmptyRepoConfig(result.config)).toBe(false);
  });

  it('points at each malformed entry, and leaves keys it does not know for a newer Geld', () => {
    const result = parseRepoConfig(`
customBots:
  - name: No login
  - login: two words
  - login: "*[bot]"
    checks: [""]
  - login: ok[bot]
    triggers: 3
    reactions: { running: eyes }
  - login: OK[bot]
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.path)).toEqual([
      'customBots[0].login',
      'customBots[1].login',
      'customBots[2].login',
      'customBots[2].checks[0]',
      'customBots[3].triggers',
      'customBots[4].login',
    ]);
    expect(parseRepoConfig('customBots: my-bot[bot]').ok).toBe(false);
  });

  it('takes only triggers that are a command to the bot itself, since Run posts them as the reader', () => {
    const result = parseRepoConfig(`
customBots:
  - login: my-reviewer[bot]
    triggers:
      - "@my-reviewer review"
      - /my-review now
      - rebase
      - "@my-reviewer review and @merge-bot merge"
      - "/deploy @ops"
      - "@my-reviewer ${'x'.repeat(100)}"
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.path)).toEqual(['customBots[0].triggers[2]', 'customBots[0].triggers[3]', 'customBots[0].triggers[4]', 'customBots[0].triggers[5]']);
  });

  it('merges the organisation’s bots with the repository’s, the repository’s entry winning by login', () => {
    const org = parseRepoConfig('customBots:\n  - login: shared[bot]\n    checks: Org check\n  - login: org-only[bot]\n');
    const repo = parseRepoConfig('customBots:\n  - login: Shared[bot]\n    checks: Repo check\n');
    if (!org.ok || !repo.ok) throw new Error('configs should parse');
    expect(declaredCustomBots([org.config, repo.config])).toEqual([
      { login: 'Shared[bot]', checks: ['Repo check'], triggers: [] },
      { login: 'org-only[bot]', checks: [], triggers: [] },
    ]);
  });
});

describe('customBots reactions', () => {
  it('reads what each reaction says, in GitHub\u2019s names whatever the spelling', () => {
    const result = parseRepoConfig(`
customBots:
  - login: my-reviewer[bot]
    reactions:
      running: eyes
      done: ["+1", ":tada:"]
      failed: \u{1F615}
`);
    expect(result.ok && result.config.customBots[0]?.reactions).toEqual({ running: ['eyes'], done: ['thumbs up', 'hooray'], failed: ['confused'] });
    expect(['+1', 'thumbs_up', 'THUMBSUP', '\u{1F44D}', 'thumbs up'].map(reactionName)).toEqual(Array(5).fill('thumbs up'));
    expect(reactionName('sparkles')).toBeNull();
    // Object's own names are no reaction.
    expect(['constructor', 'toString', '__proto__', 'hasOwnProperty'].map(reactionName)).toEqual([null, null, null, null]);
    expect(parseRepoConfig('customBots:\n  - login: a[bot]\n    reactions:\n      done: constructor\n').ok).toBe(false);
  });

  it('points at a reaction GitHub does not have, and at one given two meanings', () => {
    const result = parseRepoConfig(`
customBots:
  - login: my-reviewer[bot]
    reactions:
      running: [eyes, sparkles]
      done: eyes
      failed: 3
`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.path)).toEqual(['customBots[0].reactions.running[1]', 'customBots[0].reactions.done', 'customBots[0].reactions.failed']);
    expect(parseRepoConfig('customBots:\n  - login: a[bot]\n    reactions: eyes\n').ok).toBe(false);
  });

  it('leaves a bot with no reactions without the key', () => {
    const result = parseRepoConfig('customBots:\n  - login: a[bot]\n    reactions: {}\n');
    expect(result.ok && result.config.customBots[0]).toEqual({ login: 'a[bot]', checks: [], triggers: [] });
  });
});
