import type { CheckRule } from '@geld/core';
import type { BotComment, BotVerdictRecord, RawCheckRun } from '@geld/review';
import { ACK_GRACE_MS, STATUS_LINE_STALE_MS, botById, reactionAnswer, botForCheck, botsTriggeredBy, geldRunAnswer, geldRunBots, isTriggerComment } from '@geld/review';

/** A bot that answers a trigger with a reaction does so within seconds (Greptile's 👀 in about 5 s): past this it most likely never saw the request. */
export const REQUEST_ACK_MS = 20_000;
/** A bot whose first sign is a comment or its check run is given longer, since those land later than a reaction. */
export const REQUEST_ACK_SLOW_MS = 60_000;
/** A new trigger comment posted more than this long after a click is not that click's post (GitHub's clock against the reader's). */
const POST_MATCH_MS = 2 * 60_000;
/** A bot's word or check this long before the request it answers still counts (the two clocks differ by seconds). */
const CLOCK_SLACK_MS = 5_000;

/**
 * Where a request for a review stands before the bot has said anything:
 * `starting` while it still has time to show a sign of life (`until`), then
 * `unanswered` — `silent` when it never did, `not-posted` when the trigger
 * comment never reached GitHub.
 */
export type BotRequestState = { readonly kind: 'starting'; readonly until: number } | { readonly kind: 'unanswered'; readonly reason: 'silent' | 'not-posted' };

/**
 * A request made from Geld this visit: when, whether its trigger comment
 * posted (null while the post is out), and the bot's trigger comments already
 * on the page at the click (`triggerAnchors`), none of which is this click's.
 */
export interface BotRequestClick {
  readonly at: number;
  readonly posted: boolean | null;
  readonly before: ReadonlySet<string>;
}

interface Ask {
  readonly at: number;
  readonly comment: BotComment;
  readonly login: string;
}

/**
 * Every bot's trigger comments, oldest first: whole-comment requests only,
 * as `verdictsFrom` reads them ("the previous bugbot run found nothing" is
 * prose), never a thread reply and never a bot asking itself.
 */
function triggerAsks(comments: readonly BotComment[], extraLogins: readonly string[]): ReadonlyMap<string, readonly Ask[]> {
  const asks = new Map<string, Ask[]>();
  for (const comment of comments) {
    if (comment.resolved !== undefined || !isTriggerComment(comment.body, extraLogins)) continue;
    const at = timeOf(comment.createdAt);
    if (Number.isNaN(at)) continue;
    for (const { id, login } of botsTriggeredBy(comment.body, extraLogins)) {
      if (speaksAs(id, login)(comment.author)) continue;
      const list = asks.get(id) ?? [];
      list.push({ at, comment, login });
      asks.set(id, list);
    }
  }
  for (const list of asks.values()) list.sort((a, b) => a.at - b.at);
  return asks;
}

/** The trigger comments on the page for each bot, by anchor: what a click records as already there (`BotRequestClick.before`). */
export function triggerAnchors(comments: readonly BotComment[], extraLogins: readonly string[]): ReadonlyMap<string, ReadonlySet<string>> {
  return new Map([...triggerAsks(comments, extraLogins)].map(([id, list]) => [id, new Set(list.map((ask) => ask.comment.anchor))]));
}

export interface AwaitedTrigger {
  readonly anchor: string;
  /** When the trigger was posted, by GitHub's clock. */
  readonly at: number;
  /** When its grace (`ACK_GRACE_MS`) ends. */
  readonly until: number;
}

/**
 * The trigger comments still waiting on a reaction: asked of a bot that acknowledges with one and not reacted to by it
 * yet, or a `/geld run` command the Geld workflow has not answered yet. GitHub sends an open page nothing about a
 * top-level comment (it has no socket channel), so these are the comments whose reactions are read again
 * (`trigger-reactions.ts`): often until `until`, then once more.
 */
export function awaitingReaction(comments: readonly BotComment[], extraLogins: readonly string[]): readonly AwaitedTrigger[] {
  const out = new Map<string, AwaitedTrigger>();
  // One comment can ask several bots: it is read again for as long as the longest of their waits.
  const wait = (ask: Ask, ms: number): void => {
    const until = ask.at + ms;
    if ((out.get(ask.comment.anchor)?.until ?? Number.NEGATIVE_INFINITY) < until) out.set(ask.comment.anchor, { anchor: ask.comment.anchor, at: ask.at, until });
  };
  for (const [id, list] of triggerAsks(comments, extraLogins)) {
    for (const ask of list) {
      if (geldRunBots(ask.comment.body).length > 0) {
        if (geldRunAnswer(ask.comment, id) === null) wait(ask, ACK_GRACE_MS);
        continue;
      }
      const bot = botById(id);
      const answers = bot?.reactions;
      if (answers !== undefined && answers.done.length + answers.failed.length > 0) {
        // A bot that says in a reaction how its run ended (a repository's `customBots`): its latest request is read
        // again until it does, as long as a silent run would read running, or, when it never reacted at all, until
        // its grace to acknowledge ends. A newer request it has not taken is no run (`verdictsFrom` passes over it
        // past the grace), so the last one it took and has not yet ended is read too.
        if (ask !== list[list.length - 1]) continue;
        // Read as the verdict reads them (`reactionAnswer`, the bot's login exactly), so a look-alike's reaction
        // does not end the wait for the bot's own.
        const answer = reactionAnswer(ask.comment, bot);
        if (answer !== null && answer.said !== 'running') continue;
        wait(ask, answer === null && bot?.acknowledges === 'reaction' ? ACK_GRACE_MS : STATUS_LINE_STALE_MS);
        if (answer !== null || bot?.acknowledges !== 'reaction') continue;
        const taken = [...list].reverse().find((earlier) => earlier !== ask && reactionAnswer(earlier.comment, bot) !== null);
        if (taken !== undefined && reactionAnswer(taken.comment, bot)?.said === 'running') wait(taken, STATUS_LINE_STALE_MS);
        continue;
      }
      if (bot?.acknowledges !== 'reaction') continue;
      if (tookRequest(id, ask.login, ask.comment)) continue;
      wait(ask, ACK_GRACE_MS);
    }
  }
  return [...out.values()];
}

export interface BotRequestInput {
  readonly clicks: ReadonlyMap<string, BotRequestClick>;
  readonly comments: readonly BotComment[];
  readonly checks: readonly RawCheckRun[];
  /** The verdicts as the page and the payload read them, before any request state is laid over them. */
  readonly bots: readonly BotVerdictRecord[];
  readonly extraLogins: readonly string[];
  /** The checks the reader named as bots' reviews (`reviewBotChecks`). */
  readonly botChecks?: readonly CheckRule[];
  readonly now: number;
}

function loginKey(login: string): string {
  return login.toLowerCase().replace(/\[bot\]$/, '');
}

/**
 * Whether a login is the bot `id`'s. A registry bot's is matched with or without `[bot]`, as GitHub writes it in
 * different places; a repository's own bot exactly, since a person named after it would otherwise speak for it.
 */
function speaksAs(id: string, fallback: string): (login: string) => boolean {
  const known = botById(id)?.logins;
  if (id.startsWith('custom:')) {
    const exact = new Set((known ?? [id.slice('custom:'.length)]).map((login) => login.toLowerCase()));
    return (login) => exact.has(login.toLowerCase());
  }
  const loose = new Set([...(known ?? [fallback]), fallback].map(loginKey));
  return (login) => loose.has(loginKey(login));
}

/** Whether the bot reacted to its trigger comment: with one of the reactions it names when it names them (`reactionAnswer`). */
function tookRequest(id: string, fallback: string, trigger: BotComment): boolean {
  const bot = botById(id);
  if (bot?.reactions !== undefined) return reactionAnswer(trigger, bot) !== null;
  return (trigger.reactedBy ?? []).some(speaksAs(id, fallback));
}

function timeOf(value: string | undefined): number {
  return value === undefined ? Number.NaN : Date.parse(value);
}

/** Whether the bot showed any sign of taking the request made at `since`: a reaction on it, a word of its own, or its check. */
function acknowledged(id: string, fallback: string, trigger: BotComment | null, since: number, input: BotRequestInput): boolean {
  if (trigger !== null && tookRequest(id, fallback, trigger)) return true;
  const after = since - CLOCK_SLACK_MS;
  const isBot = speaksAs(id, fallback);
  const spoke = input.comments.some((comment) => isBot(comment.author) && (timeOf(comment.createdAt) >= after || timeOf(comment.editedAt) >= after));
  if (spoke) return true;
  return input.checks.some((check) => {
    if (botForCheck(check.name, input.botChecks)?.id !== id) return false;
    if (check.status === 'queued' || check.status === 'in_progress') return true;
    return timeOf(check.startedAt) >= after || timeOf(check.completedAt) >= after;
  });
}

/**
 * Every bot with a request still waiting on its first sign of life: the ones
 * asked from Geld this visit, and the ones a trigger comment on the page asks
 * for. A request is timed from the click when there was one (the reader's
 * clock), else from its trigger comment. Once its window has passed it reads
 * `unanswered` only while nothing else has settled it: this visit's own ask,
 * or a verdict that is still `running` on the strength of the request alone.
 * Any sign from the bot, however late, clears the state and the verdict reads
 * as the bot's words say.
 */
export function botRequestStates(input: BotRequestInput): ReadonlyMap<string, BotRequestState> {
  const asks = triggerAsks(input.comments, input.extraLogins);
  const out = new Map<string, BotRequestState>();
  for (const id of new Set([...asks.keys(), ...input.clicks.keys()])) {
    const all = asks.get(id) ?? [];
    let click = input.clicks.get(id);
    // A click's post is the first trigger that was not on the page at the click, posted soon after it; a trigger that
    // was there already is a request before it, and would lend this one its reaction or hide a failed post.
    const before = click?.before;
    const fresh = before === undefined ? [] : all.filter((ask) => !before.has(ask.comment.anchor));
    const first = fresh[0];
    const own = click !== undefined && first !== undefined && first.at <= click.at + POST_MATCH_MS ? first : undefined;
    // Any other new trigger (typed into GitHub's own box since) is a request of its own, timed by its comment.
    if (fresh.length > 0 && (own === undefined || fresh[fresh.length - 1] !== own)) click = undefined;
    const posted = click === undefined ? all[all.length - 1] ?? null : own ?? null;
    if (click === undefined && posted === null) continue;
    if (click !== undefined && click.posted === false && posted === null) {
      out.set(id, { kind: 'unanswered', reason: 'not-posted' });
      continue;
    }
    const record = input.bots.find((bot) => bot.id === id);
    const fallback = posted?.login ?? record?.login ?? id;
    const since = posted?.at ?? click?.at ?? input.now;
    // A `/geld run` command is answered by the Geld workflow, not the bot: its 🚀 is the run taken, its 👎 no run.
    // The bot's own sign still wins: without the workflow's status reply one 👎 covers every bot the command named.
    const viaWorkflow = posted !== null && geldRunBots(posted.comment.body).length > 0;
    const workflow = viaWorkflow && posted !== null ? geldRunAnswer(posted.comment, id) : null;
    if (workflow === 'queued' || acknowledged(id, fallback, posted?.comment ?? null, since, input)) continue;
    const start = click?.at ?? since;
    // The workflow's job has to start before it can answer, which takes longer than a bot's reaction.
    const bot = botById(id);
    const window = viaWorkflow ? REQUEST_ACK_SLOW_MS : bot?.acknowledges === 'reaction' ? REQUEST_ACK_MS : (bot?.firstSignMs ?? REQUEST_ACK_SLOW_MS);
    const within = input.now - start < window;
    // Past its window a request is told unanswered only while nothing else has settled it: this visit's own ask, or a
    // verdict still running on the request alone. An old refusal (`verdictsFrom` skips it) never hides a settled review.
    const unsettled = click !== undefined || record?.verdict === 'running';
    if (workflow === 'failed') {
      if (within || unsettled) out.set(id, { kind: 'unanswered', reason: 'silent' });
      continue;
    }
    if (within) {
      out.set(id, { kind: 'starting', until: start + window });
      continue;
    }
    // A repository's own bot with no reaction for taking a request has no early sign to give: it may say nothing until
    // its run is over, so the request stays running (aged by `verdictsFrom` to no word) rather than reading "No response".
    if (id.startsWith('custom:') && bot?.acknowledges !== 'reaction') continue;
    if (unsettled) out.set(id, { kind: 'unanswered', reason: 'silent' });
  }
  return out;
}

/**
 * The verdicts with the requests laid over them, so everything downstream
 * agrees with the pill: a request still `starting` is the bot running (a
 * record is made for a bot that never ran here), one `unanswered` is no word
 * when only the request said it was running. The panel draws both states
 * from the same map (`PanelModel.botRequests`).
 */
export function withBotRequests(bots: readonly BotVerdictRecord[], states: ReadonlyMap<string, BotRequestState>, headSha: string): readonly BotVerdictRecord[] {
  if (states.size === 0) return bots;
  const out = bots.map((bot) => {
    const state = states.get(bot.id);
    if (state === undefined) return bot;
    if (state.kind === 'starting') return bot.verdict === 'running' ? bot : { ...bot, verdict: 'running' as const };
    return bot.verdict === 'running' ? { ...bot, verdict: 'unknown' as const } : bot;
  });
  for (const [id, state] of states) {
    if (bots.some((bot) => bot.id === id)) continue;
    const login = botById(id)?.logins[0] ?? (id.startsWith('custom:') ? id.slice('custom:'.length) : id);
    out.push({ id, login, verdict: state.kind === 'starting' ? 'running' : 'unknown', reviewedSha: headSha });
  }
  return out;
}

/** The earliest moment a `starting` request becomes `unanswered`, for the pass that has to draw it. */
export function nextRequestDeadline(states: ReadonlyMap<string, BotRequestState>): number | null {
  let next: number | null = null;
  for (const state of states.values()) {
    if (state.kind === 'starting' && (next === null || state.until < next)) next = state.until;
  }
  return next;
}

/** The pill's short word for a request still waiting on the bot. */
export function requestDetail(state: BotRequestState): string {
  return state.kind === 'starting' ? 'starting' : state.reason === 'not-posted' ? 'not posted' : 'no response';
}

/** The sentence for a request's state, on the pill's label and the bot's card. */
export function requestSentence(state: BotRequestState): string {
  if (state.kind === 'starting') return 'Asked to review just now, waiting for it to start';
  if (state.reason === 'not-posted') return 'Geld couldn\u2019t post the request to GitHub. Try again';
  return 'Didn\u2019t respond to the request, so it likely didn\u2019t run. If it answers later, it shows here';
}
