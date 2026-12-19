import type { CheckRule, CustomBotSpec } from '@geld/core';
import { checkRulesOf, declaredCustomBots, parseCheckRule, recognizeTickets } from '@geld/core';
import { readFileSync } from 'node:fs';
import {
  ADDRESSED_JSON_SCHEMA,
  ADDRESSED_SYSTEM,
  CONSOLIDATE_JSON_SCHEMA,
  CONSOLIDATE_SYSTEM,
  SUMMARY_JSON_SCHEMA,
  SUMMARY_SYSTEM,
  addressedUserPrompt,
  botOnlyForRewrite,
  buildMeta,
  completeChat,
  consolidateUserPrompt,
  parseAddressedOutput,
  parseConsolidateOutput,
  parseSummaryOutput,
  planConsolidation,
  rawCommentsOf,
  renderSummary,
  summaryInput,
  summaryIsCurrent,
  summaryRecord,
  summaryUserPrompt,
  unthreadedFindings,
  unthreadedInputs,
  useCustomBots,
} from '@geld/review';
import type { AddressedOutputItem, ConsolidateInputItem, ConsolidateOutputItem, GeldPrMeta, ProducerRecord, RawComment, ReviewItem, ReviewSummary } from '@geld/review';
import { filesChangedBetween, repositoryConfigs, repositoryTracker, trackerStates, findSummaryComment, loadPullRequest, parseActionEvent, shouldSkipSelfEdit, workflowRunPull, tokenLogin, upsertIssueComment } from './github';
import type { GithubClient } from './github';
import { refreshedRunStatuses } from './run-status';

const ACTION_VERSION = '0.2.0';
const FIX_MODES = ['all', 'bots', 'ai', 'off'] as const;
type FixMode = (typeof FIX_MODES)[number];

function input(name: string): string {
  const key = `INPUT_${name.replaceAll(' ', '_').toUpperCase()}`;
  return process.env[key] ?? '';
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function readEventPayload(): unknown {
  const path = process.env.GITHUB_EVENT_PATH;
  if (path === undefined || path === '') return {};
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * The deprecated `extra-bots` input: bare logins, and `login: check name` entries naming the check that tracks that
 * bot's review. A bot the repository declares under `customBots` is the config's, so its entries here are left out.
 */
export function extraBots(raw: string, declared: readonly CustomBotSpec[] = []): { readonly logins: readonly string[]; readonly checks: readonly CheckRule[] } {
  const entries = raw
    .split(/[,\n]/)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  if (entries.length > 0) {
    console.log('::warning title=extra-bots is deprecated::Declare these bots under customBots in .github/geld.yml (login, name, checks, triggers, reactions), where the Geld extension reads them too. extra-bots will be removed in a later version.');
  }
  const configured = new Set(declared.map((bot) => bot.login.toLowerCase()));
  const own = (login: string): boolean => !configured.has(login.toLowerCase());
  return { logins: entries.filter((entry) => parseCheckRule(entry) === null && own(entry)), checks: checkRulesOf(entries).filter((rule) => own(rule.label)) };
}

function fixMode(raw: string): FixMode {
  return FIX_MODES.find((mode) => mode === raw.trim()) ?? 'bots';
}

interface Ai {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly fetch: typeof fetch;
}

async function consolidate(ai: Ai, pending: readonly ConsolidateInputItem[]): Promise<readonly ConsolidateOutputItem[]> {
  if (pending.length === 0) return [];
  const result = await completeChat({
    fetch: ai.fetch,
    baseUrl: ai.baseUrl,
    apiKey: ai.apiKey,
    model: ai.model,
    messages: [
      { role: 'system', content: CONSOLIDATE_SYSTEM },
      { role: 'user', content: consolidateUserPrompt(pending) },
    ],
    jsonSchema: CONSOLIDATE_JSON_SCHEMA,
    schemaName: 'geld_consolidate',
    timeoutMs: 60_000,
  });
  if (!result.ok) {
    console.warn(`AI consolidation skipped: ${result.reason}`);
    return [];
  }
  const parsed = parseConsolidateOutput(result.text, new Set(pending.map((item) => item.id)));
  if (!parsed.ok) {
    console.warn(`AI consolidation ignored: ${parsed.issues.join('; ')}`);
    return [];
  }
  return parsed.value;
}

async function writeTldr(ai: Ai, meta: GeldPrMeta, comments: readonly RawComment[], previous: ReviewSummary | undefined, now: string): Promise<ReviewSummary | undefined> {
  const { items } = meta;
  const unthreaded = unthreadedFindings(meta);
  if (previous !== undefined && summaryIsCurrent(previous, items, unthreaded)) return previous;
  const open = [...summaryInput(items), ...unthreadedInputs(unthreaded, comments)];
  if (open.length === 0) return undefined;
  const result = await completeChat({
    fetch: ai.fetch,
    baseUrl: ai.baseUrl,
    apiKey: ai.apiKey,
    model: ai.model,
    messages: [
      { role: 'system', content: SUMMARY_SYSTEM },
      { role: 'user', content: summaryUserPrompt(open, previous?.tldr ?? null) },
    ],
    jsonSchema: SUMMARY_JSON_SCHEMA,
    schemaName: 'geld_summary',
    timeoutMs: 45_000,
  });
  if (!result.ok) {
    console.warn(`AI summary skipped: ${result.reason}`);
    return previous;
  }
  const parsed = parseSummaryOutput(result.text);
  if (!parsed.ok) {
    console.warn(`AI summary ignored: ${parsed.issues.join('; ')}`);
    return previous;
  }
  return summaryRecord(parsed.value, items, now, unthreaded);
}

async function judgeAddressed(ai: Ai, items: readonly ReviewItem[], changedPaths: readonly string[]): Promise<readonly AddressedOutputItem[]> {
  if (items.length === 0) return [];
  const result = await completeChat({
    fetch: ai.fetch,
    baseUrl: ai.baseUrl,
    apiKey: ai.apiKey,
    model: ai.model,
    messages: [
      { role: 'system', content: ADDRESSED_SYSTEM },
      {
        role: 'user',
        content: addressedUserPrompt(
          items.map((item) => ({
            id: item.id,
            title: item.title,
            ...(item.path === undefined ? {} : { path: item.path }),
            changed: item.path !== undefined && changedPaths.includes(item.path),
            excerpt: item.context ?? item.title,
            laterReplies: '',
          })),
        ),
      },
    ],
    jsonSchema: ADDRESSED_JSON_SCHEMA,
    schemaName: 'geld_addressed',
    timeoutMs: 45_000,
  });
  if (!result.ok) {
    console.warn(`AI addressed skipped: ${result.reason}`);
    return [];
  }
  const parsed = parseAddressedOutput(result.text, new Set(items.map((item) => item.id)));
  if (!parsed.ok) {
    console.warn(`AI addressed ignored: ${parsed.issues.join('; ')}`);
    return [];
  }
  return parsed.value;
}

export async function run(env: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = fetch): Promise<void> {
  const payload = env === process.env ? readEventPayload() : JSON.parse(env.GITHUB_EVENT_PAYLOAD ?? '{}');
  const token = input('github-token') || env.INPUT_GITHUB_TOKEN || env.GITHUB_TOKEN || '';
  const client: GithubClient = { token, fetch: fetchImpl };
  const given = Number.parseInt(input('pull-number') || env.INPUT_PULL_NUMBER || '', 10);
  let event = parseActionEvent(env, payload, Number.isSafeInteger(given) && given > 0 ? given : null);
  if (event === null && env.GITHUB_EVENT_NAME === 'workflow_run' && token !== '') {
    const owner = env.GITHUB_REPOSITORY?.split('/')[0] ?? '';
    const repo = env.GITHUB_REPOSITORY?.split('/')[1] ?? '';
    event = parseActionEvent(env, payload, owner === '' || repo === '' ? null : await workflowRunPull(client, owner, repo, payload));
  }
  if (event === null) {
    console.log('Not a pull request event; nothing to do.');
    return;
  }
  if (shouldSkipSelfEdit(event)) {
    console.log('Skipping our own comment edit.');
    return;
  }
  const debounce = Number.parseInt(input('debounce-seconds') || env.INPUT_DEBOUNCE_SECONDS || '0', 10);
  if (Number.isFinite(debounce) && debounce > 0) {
    await new Promise((resolve) => setTimeout(resolve, debounce * 1000));
  }
  if (token === '') fail('A GitHub token is required (pass github-token or set GITHUB_TOKEN).');
  const [loaded, self] = await Promise.all([loadPullRequest(client, event.owner, event.repo, event.number), tokenLogin(client)]);
  // Only a comment this token can edit is ours to update; a participant's copy of the marker is not.
  const existing = findSummaryComment(loaded.comments, self === null ? [] : [self]);
  const previous = existing?.meta ?? null;
  const laterPaths =
    previous !== null && previous.headSha.toLowerCase() !== loaded.headSha.toLowerCase()
      ? await filesChangedBetween(client, event.owner, event.repo, previous.headSha, loaded.headSha)
      : [];
  const pr = { ...loaded, changedPaths: laterPaths };
  const configs = await repositoryConfigs(client, event.owner, event.repo);
  // The repository's own review bots (`customBots`), read as the extension reads them on the page.
  const customBots = declaredCustomBots(configs);
  useCustomBots(customBots);
  const tracker = repositoryTracker(configs);
  const recognizedTickets=recognizeTickets(`${loaded.title??''}\n${loaded.body??''}\n${loaded.headBranch??''}`,{provider:'github',host:'github.com',owner:event.owner,repo:event.repo},tracker);
  const ticketLinks=await trackerStates(client,recognizedTickets);
  const apiKey = input('ai-key') || env.INPUT_AI_KEY || '';
  const baseUrl = input('ai-base-url') || env.INPUT_AI_BASE_URL || 'https://ai-gateway.vercel.sh';
  const model = input('model') || env.INPUT_MODEL || '';
  const extras = extraBots(input('extra-bots') || env.INPUT_EXTRA_BOTS || '', customBots);
  const suggestedFixes = fixMode(input('suggested-fixes') || env.INPUT_SUGGESTED_FIXES || 'bots');
  const maxItemsRaw = Number.parseInt(input('max-items') || env.INPUT_MAX_ITEMS || '80', 10);
  const maxItems = Number.isFinite(maxItemsRaw) && maxItemsRaw > 0 ? maxItemsRaw : 80;
  const useAi = apiKey !== '' && model !== '';
  const producer: ProducerRecord = { kind: 'action', version: ACTION_VERSION, ai: useAi };
  const generatedAt = new Date().toISOString();
  const common = { extraBotLogins: extras.logins, botChecks: extras.checks, previous, previousBody: existing?.body ?? '', maxItems, suggestedFixes } as const;

  // Deterministic pass first: the same items the extension's crawler would build.
  const draft = buildMeta(pr, { ...common, producer: { ...producer, ai: false }, generatedAt });
  // The `/geld run` replies' rows follow the bots' verdicts, which no model changes.
  for (const edit of refreshedRunStatuses(loaded, draft.bots, self)) {
    try {
      await upsertIssueComment(client, event.owner, event.repo, event.number, edit.id, edit.body);
      console.log(`Updated the /geld run status comment ${edit.id}.`);
    } catch (error) {
      console.warn(`Could not update the /geld run status comment ${edit.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!useAi) {
    const body = renderSummary(draft, { owner: event.owner, repo: event.repo, number: event.number,links:ticketLinks });
    const id = await upsertIssueComment(client, event.owner, event.repo, event.number, existing?.commentId ?? null, body);
    console.log(`Upserted Geld summary comment ${id} on ${event.owner}/${event.repo}#${event.number} (${draft.items.length} items).`);
    return;
  }

  // Ask the model only about bot-only items whose sources changed since the last comment.
  const ai: Ai = { apiKey, baseUrl, model, fetch: fetchImpl };
  const plan = planConsolidation(previous, draft.items, {
    comments: rawCommentsOf(pr),
    wantFix: suggestedFixes === 'all' || suggestedFixes === 'ai',
  });
  const rewritten = await consolidate(ai, plan.pending);
  const consolidated = buildMeta(pr, { ...common, producer, generatedAt, rewritten, carried: plan.carried });
  const semantic = await judgeAddressed(ai, botOnlyForRewrite(consolidated.items), pr.changedPaths);
  const judged = buildMeta(pr, { ...common, producer, generatedAt, rewritten, carried: plan.carried, semantic });
  const summary = await writeTldr(ai, judged, rawCommentsOf(pr), previous?.summary, generatedAt);
  const meta = buildMeta(pr, { ...common, producer, generatedAt, rewritten, carried: plan.carried, semantic, ...(summary === undefined ? {} : { summary }) });
  const body = renderSummary(meta, { owner: event.owner, repo: event.repo, number: event.number,links:ticketLinks });
  const id = await upsertIssueComment(client, event.owner, event.repo, event.number, existing?.commentId ?? null, body);
  console.log(
    `Upserted Geld summary comment ${id} on ${event.owner}/${event.repo}#${event.number} (${meta.items.length} items, ${plan.pending.length} consolidated, ${plan.carried.size} carried${summary === previous?.summary ? ', TL;DR kept' : ', TL;DR written'}).`,
  );
}

const entry = process.argv[1] ?? '';
if (entry.endsWith('index.js') || entry.endsWith('main.ts')) {
  run().catch((error: unknown) => {
    fail(error instanceof Error ? error.message : String(error));
  });
}
