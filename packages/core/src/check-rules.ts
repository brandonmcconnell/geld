/**
 * Checks the reader names for the digest: which GitHub check tracks a review
 * bot's run, or stands for a report or a preview Geld does not know. One rule
 * per line, `label: check name`, where the label is the bot's login (review
 * bots) or the name to show (reports, previews), and the check name is matched
 * case-insensitively with `*` for any run of characters. A GitHub Actions job
 * reads "Workflow / job (event)" on the page and "job" through the API, so the
 * job's own name matches as well as the whole one. `#` starts a comment.
 */

import { authorRuleProblem } from './pr-authors';

export interface CheckRule {
  /** The bot's login, or the name the report or preview is shown under. */
  readonly label: string;
  /** The check's name as a pattern (`*` matches anything). */
  readonly check: string;
}

/** What a rule's label is: a login (no whitespace) or a title to show. */
export type CheckRuleLabel = 'login' | 'title';

/** A line as a rule, or null for a blank line, a comment, or a line that is not `label: check`. */
export function parseCheckRule(line: string): CheckRule | null {
  const trimmed = line.trim();
  if (trimmed === '' || trimmed.startsWith('#')) return null;
  // The label holds no colon (a login never does), so the check's name may: "Socket Security: Project Report".
  const colon = trimmed.indexOf(':');
  if (colon < 0) return null;
  const label = trimmed.slice(0, colon).trim().replace(/^@/, '');
  const check = trimmed.slice(colon + 1).trim();
  return label === '' || check === '' ? null : { label, check };
}

export function checkRulesOf(lines: readonly string[]): readonly CheckRule[] {
  return lines.flatMap((line) => {
    const rule = parseCheckRule(line);
    return rule === null ? [] : [rule];
  });
}

/** A problem with one line, or null when it is fine. */
export function checkRuleProblem(line: string, label: CheckRuleLabel): string | null {
  const trimmed = line.trim();
  if (trimmed === '' || trimmed.startsWith('#')) return null;
  const rule = parseCheckRule(trimmed);
  if (rule === null) return `"${trimmed}" needs a ${label === 'login' ? 'login' : 'name'} and a check, like "${label === 'login' ? 'my-reviewer[bot]' : 'Bundle size'}: ${label === 'login' ? 'Internal code review' : 'size-limit'}".`;
  if (label === 'login') {
    if (rule.label.includes('*')) return `"${rule.label}" is a pattern; name the bot's login exactly.`;
    return authorRuleProblem(rule.label);
  }
  return null;
}

function escapeRegExp(text: string): string {
  return text.replace(/[\\^$.+?()|[\]{}]/g, '\\$&');
}

function patternOf(check: string): RegExp {
  return new RegExp(`^${check.trim().split('*').map(escapeRegExp).join('.*')}$`, 'i');
}

/** The names a check goes by: as written, without its event ("(pull_request)"), and an Actions job's own name. */
function namesOf(name: string): readonly string[] {
  const whole = name.replace(/\s+/g, ' ').trim();
  const bare = whole.replace(/\s*\([^)]*\)$/, '');
  const job = bare.includes(' / ') ? bare.slice(bare.lastIndexOf(' / ') + 3) : bare;
  return [whole, bare, job];
}

/** A check's own name: an Actions job's without its workflow and event ("CI / deploy (pull_request)" → "deploy"). */
export function checkJobName(name: string): string {
  return namesOf(name)[2] ?? name;
}

/**
 * How to tell apart checks one rule matched: each one's job name while no other shares it, else its whole name
 * ("CI / deploy (pull_request)" and "Release / deploy (pull_request)" are both "deploy").
 */
export function distinctCheckNames(names: readonly string[]): ReadonlyMap<string, string> {
  const jobs = names.map(checkJobName);
  const counts = new Map<string, number>();
  for (const job of jobs) counts.set(job.toLowerCase(), (counts.get(job.toLowerCase()) ?? 0) + 1);
  return new Map(
    names.map((name, index) => {
      const job = jobs[index] ?? name;
      return [name, (counts.get(job.toLowerCase()) ?? 0) > 1 ? name : job];
    }),
  );
}

export function checkNameMatches(pattern: string, name: string): boolean {
  const regexp = patternOf(pattern);
  return namesOf(name).some((candidate) => candidate !== '' && regexp.test(candidate));
}

/** The first rule whose check is this one, in the reader's order. */
export function checkRuleFor(rules: readonly CheckRule[], name: string): CheckRule | null {
  return rules.find((rule) => checkNameMatches(rule.check, name)) ?? null;
}
