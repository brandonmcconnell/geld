import type { BotVerdictRecord, RawPullRequest } from '@geld/review';
import { botsTriggeredBy, isTriggerComment, refusalReason, renderRunStatus, resolveBotId, runStatusFromMarkdown, updateRunStatus } from '@geld/review';

/** The workflow token's login, which the Geld workflow's `/geld run` replies are posted as. */
const WORKFLOW_LOGIN = 'github-actions[bot]';

type PullRequestWords = Pick<RawPullRequest, 'comments' | 'reviews' | 'threads'>;

/** When each comment, review and thread comment last spoke (posted, or rewritten for an issue comment), by anchor. */
function momentsOf(pr: PullRequestWords): ReadonlyMap<string, number> {
  const moments = new Map<string, number>();
  for (const comment of pr.comments) {
    const times = [comment.createdAt, comment.editedAt].flatMap((at) => (at === undefined ? [] : [Date.parse(at)])).filter((at) => !Number.isNaN(at));
    if (times.length > 0) moments.set(`issuecomment-${comment.databaseId}`, Math.max(...times));
  }
  for (const review of pr.reviews) {
    const at = review.submittedAt === null ? Number.NaN : Date.parse(review.submittedAt);
    if (!Number.isNaN(at)) moments.set(`pullrequestreview-${review.databaseId}`, at);
  }
  for (const thread of pr.threads) {
    for (const comment of thread.comments) {
      const at = Date.parse(comment.createdAt);
      if (!Number.isNaN(at)) moments.set(`discussion_r${comment.databaseId}`, at);
    }
  }
  return moments;
}

/** Each bot's refusal since `since`, when a refusal is the latest thing it posted (a comment or a review body). */
function refusalsSince(pr: PullRequestWords, since: number): ReadonlyMap<string, string> {
  const latest = new Map<string, { readonly at: number; readonly reason: string | null }>();
  const words = [
    ...pr.comments.map((comment) => ({ author: comment.author, body: comment.body, at: Date.parse(comment.editedAt ?? comment.createdAt) })),
    ...pr.reviews.map((review) => ({ author: review.author, body: review.body, at: review.submittedAt === null ? Number.NaN : Date.parse(review.submittedAt) })),
  ];
  for (const word of words) {
    const bot = resolveBotId(word.author);
    if (bot === null || Number.isNaN(word.at) || !(word.at > since) || word.body.trim() === '') continue;
    if ((latest.get(bot)?.at ?? Number.NEGATIVE_INFINITY) <= word.at) latest.set(bot, { at: word.at, reason: refusalReason(word.body) });
  }
  return new Map([...latest].flatMap(([bot, word]) => (word.reason === null ? [] : [[bot, word.reason] as const])));
}

/**
 * The `/geld run` status replies this token can edit whose open rows the bots have moved on, with their new bodies.
 * A row takes the bot's verdict only when that verdict is the requested run's: one judged against the run's check, or
 * one read from words posted or rewritten since the command (a bot that refuses keeps its last real review as its
 * verdict, which says nothing of this run). A bot's refusal since the command is the run's answer, and a bot asked again
 * after the command (by its own trigger or another `/geld run`) belongs to that later request, so its row is left alone.
 */
export function refreshedRunStatuses(pr: PullRequestWords, bots: readonly BotVerdictRecord[], self: string | null): readonly { readonly id: number; readonly body: string }[] {
  const editors = new Set([WORKFLOW_LOGIN, ...(self === null ? [] : [self.toLowerCase()])]);
  const moments = momentsOf(pr);
  const edits: { readonly id: number; readonly body: string }[] = [];
  for (const comment of pr.comments) {
    if (!editors.has(comment.author.toLowerCase())) continue;
    const status = runStatusFromMarkdown(comment.body);
    if (status === null) continue;
    const command = pr.comments.find((entry) => entry.databaseId === status.command);
    const askedAt = command === undefined ? Number.NaN : Date.parse(command.createdAt);
    if (Number.isNaN(askedAt)) continue;
    const askedSince = new Set<string>();
    for (const later of pr.comments) {
      if (later.databaseId === status.command || !(Date.parse(later.createdAt) > askedAt) || !isTriggerComment(later.body)) continue;
      for (const asked of botsTriggeredBy(later.body)) askedSince.add(asked.id);
    }
    const ofThisRun = (record: BotVerdictRecord): boolean => {
      if (record.runJudged === true || record.sourceId === undefined || record.sourceId === `issuecomment-${status.command}`) return true;
      return (moments.get(record.sourceId) ?? Number.NEGATIVE_INFINITY) >= askedAt;
    };
    const next = updateRunStatus(status, bots, askedSince, { ofThisRun, refused: refusalsSince(pr, askedAt) });
    if (next !== status) edits.push({ id: comment.databaseId, body: renderRunStatus(next) });
  }
  return edits;
}
