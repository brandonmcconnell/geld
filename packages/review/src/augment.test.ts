import { describe, expect, it } from 'vitest';
import { botAppAvatar, botById, botByLogin, botByTrigger, botsTriggeredBy, findingSeverity, isReviewShaped, isTriggerComment, parseBotBody } from './bots';

// Shapes as Augment Code posts them (Nov 2026): a summary comment, a review body and one thread per finding.
const SUMMARY =
  '🤖 Augment PR Summary\n\n**Summary:** This PR fixes 2 bugs in the retry loop and adds a timeout.\n\n**Changes:**\n- Retries stop after the configured attempts\n- Requests time out after 30 seconds\n\n<sub>🤖 Was this summary useful? React with 👍 or 👎</sub>';
const REVIEW = 'Review completed. 2 suggestions posted.\n\n<sub>Fix All in Augment</sub>\n\nComment `augment review` to trigger a new review at any time.';
const CLEAN_REVIEW = 'Review completed. No suggestions at this time.\n\nComment `augment review` to trigger a new review at any time.';
// Its Deep Code Review Agent (IronbellyOrg/IronClaude#931, Nov 2026): a badge naming the agent, then the count.
const DEEP_REVIEW = (count: string): string =>
  `<sup>[**Deep Code Review Agent**](https://cosmos.augmentcode.com/session?agentId=01M8HYB7S4RB0JA59CC836183M)🐛</sup>\n\nReview completed with ${count}.\n\n<sub>Reviewed commit: \`ee57a87\`</sub>\n\n<!-- cosmos-review-status:v1 {"specialist":"deep","status":"reviewed","unresolved_count":1} -->`;
// A Deep Code Review Agent thread (IronbellyOrg/IronClaude#931): its badge, the finding, then its grade.
const DEEP_FINDING =
  "<sup>[**Deep Code Review Agent**](https://cosmos.augmentcode.com/session?agentId=01M8HYB7S4RB0JA59CC836183M)🐛</sup>\n\nCould we clarify this one-at-a-time rule's scope? As written, it conflicts with section 5.\n\n**Severity:** low\n\n---\n\n<sub>🤖 Was this useful? React with 👍 or 👎 </sub>";
// The same thread as the page reads it (`blockText`): the badge's link is its bold words, the `<sup>` gone.
const DEEP_FINDING_ON_PAGE =
  "**Deep Code Review Agent**🐛\nCould we clarify this one-at-a-time rule's scope? As written, it conflicts with section 5.\n**Severity:** low\n🤖 Was this useful? React with 👍 or 👎";
const FINDING = '**Severity: medium**\n\nThe retry counter is never reset, so a second request starts with the first one\'s attempts spent.\n\n<sub>Fix This in Augment</sub>';

describe('Augment Code', () => {
  it('is known by its login and trigger', () => {
    expect(botByLogin('augmentcode[bot]')?.id).toBe('augment');
    expect(botByTrigger('augment review')?.id).toBe('augment');
    expect(isTriggerComment('augment review')).toBe(true);
  });

  it('knows every command its docs give, and asks with the one its reviews name', () => {
    // docs.augmentcode.com/codereview: `auggie review`, `augment review` or `augmentcode review`.
    for (const command of ['auggie review', 'augment review', 'augmentcode review', 'Auggie Review']) {
      expect(botByTrigger(command)?.id).toBe('augment');
      expect(isTriggerComment(command)).toBe(true);
      expect(botsTriggeredBy(command).map((bot) => bot.id)).toEqual(['augment']);
    }
    expect(botById('augment')?.triggers[0]).toBe('augment review');
  });

  it('is configured in a repository by its review guidelines file', () => {
    // docs.augmentcode.com/codereview: rules by glob with a severity each, `file_paths_to_ignore`.
    expect(botById('augment')?.configFiles).toEqual(['.augment/code_review_guidelines.yaml']);
  });

  it('wears its App\'s mark, not the bot account\'s', () => {
    // GET /apps/augmentcode is App 1027498; 185243770 is the `augmentcode[bot]` user, which /in/ serves as a placeholder.
    const bot = botByLogin('augmentcode[bot]');
    expect(bot === null ? null : botAppAvatar(bot, 32)).toBe('https://avatars.githubusercontent.com/in/1027498?s=32&v=4');
  });

  it('counts the suggestions its review posted', () => {
    const parsed = parseBotBody(REVIEW, 'augment', 'pullrequestreview-1');
    expect(parsed.count).toBe(2);
    expect(parsed.clean).toBe(false);
  });

  it('reads a review with no suggestions as clean', () => {
    const parsed = parseBotBody(CLEAN_REVIEW, 'augment', 'pullrequestreview-2');
    expect(parsed.count).toBe(0);
    expect(parsed.clean).toBe(true);
  });

  it('counts the suggestions its Deep Code Review Agent left, and reads none as clean', () => {
    expect(parseBotBody(DEEP_REVIEW('1 suggestion'), 'augment', 'pullrequestreview-3')).toMatchObject({ count: 1, clean: false });
    expect(parseBotBody(DEEP_REVIEW('3 suggestions'), 'augment', 'pullrequestreview-4')).toMatchObject({ count: 3, clean: false });
    const none = parseBotBody(DEEP_REVIEW('0 suggestions'), 'augment', 'pullrequestreview-5');
    expect(none).toMatchObject({ count: 0, clean: true });
    expect(isReviewShaped(none)).toBe(true);
  });

  it('does not take its PR summary for a review', () => {
    expect(isReviewShaped(parseBotBody(SUMMARY, 'augment', 'issuecomment-1'))).toBe(false);
  });

  it('reads no clean word, score or verdict in a PR summary, whatever the change it describes', () => {
    // A summary words the change as the author does: "no issues", "looks good", "5/5" or "Verdict:" are about the code.
    for (const words of ['Adds a fallback for reports with no issues.', 'Keeps the layout that looks good on mobile.', 'Scores each answer 5/5 at most.', 'Prints "Verdict: approve" in the CLI.']) {
      const parsed = parseBotBody(SUMMARY.replace('This PR fixes 2 bugs in the retry loop and adds a timeout.', words), 'augment', 'issuecomment-1');
      expect(parsed).toMatchObject({ count: null, score: null, clean: false });
      expect(isReviewShaped(parsed)).toBe(false);
    }
  });

  it('grades a finding by its severity line', () => {
    expect(findingSeverity(FINDING)).toBe('medium');
  });

  it('grades a Deep Code Review Agent finding past the badge that leads it, raw and as the page reads it', () => {
    expect(findingSeverity(DEEP_FINDING)).toBe('low');
    expect(findingSeverity(DEEP_FINDING_ON_PAGE)).toBe('low');
    expect(findingSeverity(DEEP_FINDING.replace('**Severity:** low', '**Severity:** medium'))).toBe('medium');
  });

  it('reads no grade past a badge when the finding states none', () => {
    expect(findingSeverity(DEEP_FINDING.replace('**Severity:** low', 'Worth a look.'))).toBeNull();
  });
});
