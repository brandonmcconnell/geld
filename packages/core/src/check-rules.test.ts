import { describe, expect, it } from 'vitest';
import { checkJobName, checkNameMatches, distinctCheckNames, checkRuleFor, checkRuleProblem, checkRulesOf, parseCheckRule } from './check-rules';
import { normalizeSettings } from './settings';
import { validateSettingsDocument } from './settings-validate';

describe('check rules', () => {
  it('reads a label and a check, the check keeping any colons of its own', () => {
    expect(parseCheckRule('my-reviewer[bot]: Internal code review')).toEqual({ label: 'my-reviewer[bot]', check: 'Internal code review' });
    expect(parseCheckRule('  @my-reviewer[bot] :  Internal code review  ')).toEqual({ label: 'my-reviewer[bot]', check: 'Internal code review' });
    expect(parseCheckRule('Socket: Socket Security: Project Report')).toEqual({ label: 'Socket', check: 'Socket Security: Project Report' });
    for (const line of ['', '   ', '# my-reviewer[bot]: Internal code review', 'my-reviewer[bot]', ': Internal code review', 'my-reviewer[bot]:']) expect(parseCheckRule(line), line).toBeNull();
    expect(checkRulesOf(['# bots', 'a[bot]: one', 'nonsense', 'b[bot]: two'])).toEqual([
      { label: 'a[bot]', check: 'one' },
      { label: 'b[bot]', check: 'two' },
    ]);
  });

  it('says what is wrong with a line', () => {
    expect(checkRuleProblem('my-reviewer[bot]: Internal code review', 'login')).toBeNull();
    expect(checkRuleProblem('# a comment', 'login')).toBeNull();
    expect(checkRuleProblem('my-reviewer[bot]', 'login')).toMatch(/needs a login and a check/);
    expect(checkRuleProblem('my reviewer: Internal code review', 'login')).toMatch(/whitespace/);
    expect(checkRuleProblem('*[bot]: Internal code review', 'login')).toMatch(/exactly/);
    expect(checkRuleProblem('Bundle size: size-limit', 'title')).toBeNull();
    expect(checkRuleProblem('size-limit', 'title')).toMatch(/needs a name and a check/);
  });

  it('matches a check by its whole name, ignoring case, with * for anything', () => {
    expect(checkNameMatches('Internal code review', 'internal CODE review')).toBe(true);
    expect(checkNameMatches('Internal code review', 'Internal code review (beta)')).toBe(true);
    expect(checkNameMatches('Internal code', 'Internal code review')).toBe(false);
    expect(checkNameMatches('Deploy preview*', 'Deploy preview: docs')).toBe(true);
    expect(checkNameMatches('*size*', 'Bundle size report')).toBe(true);
    expect(checkNameMatches('a.b', 'axb')).toBe(false);
  });

  it('matches a GitHub Actions job by its own name, as the API names it', () => {
    expect(checkNameMatches('Internal code review', 'Review / Internal code review (pull_request)')).toBe(true);
    expect(checkNameMatches('Review / Internal code review', 'Review / Internal code review (pull_request_target)')).toBe(true);
    expect(checkNameMatches('Review', 'Review / Internal code review (pull_request)')).toBe(false);
    expect(checkJobName('CI / deploy (pull_request)')).toBe('deploy');
    expect(checkJobName('Chromatic')).toBe('Chromatic');
  });

  it('tells checks apart by their job name only while no other shares it', () => {
    const names = distinctCheckNames(['CI / deploy (pull_request)', 'Release / deploy (pull_request)', 'CI / docs (pull_request)']);
    expect([...names.values()]).toEqual(['CI / deploy (pull_request)', 'Release / deploy (pull_request)', 'docs']);
  });

  it('takes the first rule that matches, in the reader’s order', () => {
    const rules = checkRulesOf(['first[bot]: Review*', 'second[bot]: Review build']);
    expect(checkRuleFor(rules, 'Review build')?.label).toBe('first[bot]');
    expect(checkRuleFor(rules, 'Lint')).toBeNull();
  });

  it('are settings of their own, validated like the other lists', () => {
    expect(normalizeSettings({ reviewBotChecks: ['a[bot]: one'], reportChecks: ['Size: size'], previewChecks: 7 })).toMatchObject({ reviewBotChecks: ['a[bot]: one'], reportChecks: ['Size: size'], previewChecks: [] });
    const result = validateSettingsDocument(JSON.stringify({ reviewBotChecks: ['a bot: one', 'b[bot]: two'], reportChecks: ['nothing'], previewChecks: ['Staging: Deploy'] }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.map((issue) => issue.path)).toEqual(['$.reviewBotChecks[0]', '$.reportChecks[0]']);
  });
});
