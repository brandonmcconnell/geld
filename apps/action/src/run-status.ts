import type { BotVerdictRecord, RawIssueComment } from '@geld/review';
import { botsTriggeredBy, isTriggerComment, renderRunStatus, runStatusFromMarkdown, updateRunStatus } from '@geld/review';

/** The workflow token's login, which the Geld workflow's `/geld run` replies are posted as. */
const WORKFLOW_LOGIN = 'github-actions[bot]';

/**
 * The `/geld run` status replies this token can edit whose open rows the bots' verdicts have moved on, with their new
 * bodies. A bot asked again after the command (by its own trigger or another `/geld run`) belongs to that later
 * request, so its row is left as it is.
 */
export function refreshedRunStatuses(comments: readonly RawIssueComment[], bots: readonly BotVerdictRecord[], self: string | null): readonly { readonly id: number; readonly body: string }[] {
  const editors = new Set([WORKFLOW_LOGIN, ...(self === null ? [] : [self.toLowerCase()])]);
  const edits: { readonly id: number; readonly body: string }[] = [];
  for (const comment of comments) {
    if (!editors.has(comment.author.toLowerCase())) continue;
    const status = runStatusFromMarkdown(comment.body);
    if (status === null) continue;
    const command = comments.find((entry) => entry.databaseId === status.command);
    const askedAt = command === undefined ? Number.NaN : Date.parse(command.createdAt);
    const askedSince = new Set<string>();
    for (const later of comments) {
      if (Number.isNaN(askedAt) || later.databaseId === status.command || !(Date.parse(later.createdAt) > askedAt)) continue;
      if (!isTriggerComment(later.body)) continue;
      for (const asked of botsTriggeredBy(later.body)) askedSince.add(asked.id);
    }
    const next = updateRunStatus(status, bots, askedSince);
    if (next !== status) edits.push({ id: comment.databaseId, body: renderRunStatus(next) });
  }
  return edits;
}
