import type { FileStats, ListingGenerator } from '@geld/core';
import { GENERATOR_LISTINGS, HEADER_LINES, isGeneratedHeader, LISTING_GENERATORS, listingGeneratorOf, parseGeneratorListing } from '@geld/core';
import { pageFetch } from './page-fetch';

/**
 * Generated's "Marked as generated", for files whose diff does not show line 1 (an edit deep in a generated client, as
 * in geld#713): their first bytes are read at the head commit from the page's own `/raw/` route, the session deciding
 * access as for whole files, and only the answer is kept, for the page's life. Nothing is stored or sent anywhere.
 * A generated file whose header names a generator that lists its output (OpenAPI Generator's `.openapi-generator/FILES`)
 * leads to that listing in the folders above it, and every file it names counts as generated too: its docs and READMEs
 * carry no header. Reads are made for files nothing else hides, at most `MAX_READS` per head and `PARALLEL` at a time.
 */

const HEAD_BYTES = 4096;
const MAX_READS = 300;
/** Listing probes per head: one per folder above a generated file, deepest first, until one is found. */
const MAX_PROBES = 40;
const MAX_DEPTH = 8;
const MAX_LISTING = 512 * 1024;
/** A read that has not finished by then gives its slot back, and is not asked again for that head. */
const READ_TIMEOUT_MS = 10_000;
const TIMED_OUT = 'timed out';

/** Cancelled with its page (asked again if it comes back), not timed out. */
const cancelled = (signal: AbortSignal): boolean => signal.aborted && signal.reason !== TIMED_OUT;
const PARALLEL = 6;
/** How long the header waits for the reads before it settles without the ones still out. */
const WAIT_MS = 4000;

type Answer = ({ readonly state: 'generated'; readonly generator: ListingGenerator | null } | { readonly state: 'plain' } | { readonly state: 'failed' }) & { readonly at: number };
/** A listing in one folder: what it names, relative to that folder, or nothing when the folder has none, and when it was read. */
type Listing = { readonly names: ReadonlySet<string> | null; readonly at: number };

const answers = new Map<string, Answer>();
const listings = new Map<string, Listing>();
let queued: { readonly key: string; readonly head: string; readonly run: (signal: AbortSignal) => Promise<void> }[] = [];
const inFlight = new Set<AbortController>();
let currentHead: string | null = null;
const asked = new Set<string>();
/** Per head (`origin/repo@sha`): how many reads and probes were asked for, and when the first was. */
const heads = new Map<string, { reads: number; probes: number; since: number }>();
let running = 0;
let notify: () => void = () => undefined;

export interface HeaderContext {
  readonly origin: string;
  readonly repo: string;
  readonly sha: string;
}

function rawUrl({ origin, repo, sha }: HeaderContext, path: string): string {
  return `${origin}/${repo}/raw/${sha}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** GitHub's raw route answers a `Range` with just those bytes, so even Firefox, whose `pageFetch` reads the body whole, gets no more. */
async function readText(url: string, limit: number, signal: AbortSignal): Promise<string | null> {
  const response = await pageFetch(url, { credentials: 'same-origin', redirect: 'follow', signal, headers: { Range: `bytes=0-${limit - 1}` } });
  if (!response.ok) return null;
  if (/text\/html/i.test(response.headers.get('content-type') ?? '')) return null;
  const reader = response.body?.getReader();
  if (reader === undefined) return (await response.text()).slice(0, limit);
  const decoder = new TextDecoder();
  let text = '';
  while (text.length < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  void reader.cancel().catch(() => undefined);
  return text;
}

function pump(): void {
  while (running < PARALLEL && queued.length > 0) {
    const job = queued.shift();
    if (job === undefined) break;
    running += 1;
    const controller = new AbortController();
    inFlight.add(controller);
    const timer = setTimeout(() => controller.abort(TIMED_OUT), READ_TIMEOUT_MS);
    void job.run(controller.signal).finally(() => {
      clearTimeout(timer);
      inFlight.delete(controller);
      running -= 1;
      notify();
      pump();
    });
  }
}

function budget(head: string): { reads: number; probes: number; since: number } {
  let entry = heads.get(head);
  if (entry === undefined) {
    entry = { reads: 0, probes: 0, since: Date.now() };
    heads.set(head, entry);
    // Whatever is still out then, the header settles without it.
    setTimeout(() => notify(), WAIT_MS + 50);
  }
  return entry;
}

function ask(key: string, head: string, run: (signal: AbortSignal) => Promise<void>): void {
  if (asked.has(key)) return;
  asked.add(key);
  queued.push({ key, head, run });
}

/**
 * Reads still queued are dropped and those out are cancelled: the reader left the page, or Geld stood down or is
 * rebuilt for new settings. The next pass starts a fresh wait, so the header it settles takes the answers its new
 * settings ask for, while those already in stay.
 */
export function stopHeaderReads(): void {
  for (const job of queued) asked.delete(job.key);
  queued = [];
  for (const controller of inFlight) controller.abort();
  heads.clear();
  currentHead = null;
}

function readHeader(context: HeaderContext, key: string, path: string, signal: AbortSignal): Promise<void> {
  return readText(rawUrl(context, path), HEAD_BYTES, signal).then(
    (text) => {
      const at = Date.now();
      if (text === null) return void answers.set(key, { state: 'failed', at });
      const lines = text.split(/\r?\n/, HEADER_LINES);
      answers.set(key, isGeneratedHeader(lines) ? { state: 'generated', generator: listingGeneratorOf(lines), at } : { state: 'plain', at });
    },
    () => {
      // A read cancelled with its page is asked again if the page comes back.
      if (cancelled(signal)) asked.delete(key);
      else answers.set(key, { state: 'failed', at: Date.now() });
    },
  );
}

function readListing(context: HeaderContext, key: string, folder: string, generator: ListingGenerator, signal: AbortSignal): Promise<void> {
  const { listing } = GENERATOR_LISTINGS[generator];
  const path = folder === '' ? listing : `${folder}/${listing}`;
  return readText(rawUrl(context, path), MAX_LISTING, signal).then(
    (text) => void listings.set(key, { names: text === null ? null : new Set(parseGeneratorListing(text)), at: Date.now() }),
    () => {
      if (cancelled(signal)) asked.delete(key);
      else listings.set(key, { names: null, at: Date.now() });
    },
  );
}

/** The folders above a path, deepest first, up to the repository's root. */
function foldersAbove(path: string): string[] {
  const parts = path.split('/').slice(0, -1);
  const folders: string[] = [];
  for (let depth = parts.length; depth >= 0 && folders.length < MAX_DEPTH; depth--) folders.push(parts.slice(0, depth).join('/'));
  return folders;
}

/**
 * The files with what their first lines say laid over, for those the diff could not tell (`FileStats.header` absent),
 * and the files a generator's listing names, starting the reads `wanted` asks for and calling `onChange` as answers
 * land. `pending` holds while a read is still out within `WAIT_MS` of the first. For the header (`settled`), answers
 * that landed after that wait are left out, so the counts it settled on never change.
 */
export function withHeaders(
  files: readonly FileStats[],
  context: HeaderContext,
  wanted: (file: FileStats) => boolean,
  onChange: () => void,
  settled = false,
): { readonly files: readonly FileStats[]; readonly pending: boolean } {
  notify = onChange;
  const head = `${context.origin}/${context.repo}@${context.sha}`;
  if (currentHead !== head) {
    // Another page or push: what was queued for the last one is no longer wanted.
    for (const job of queued) if (job.head !== head) asked.delete(job.key);
    queued = queued.filter((job) => job.head === head);
    currentHead = head;
  }
  // Every head has a wait from its first look, cached answers or not: without one the header would take none of them.
  const wait = budget(head);
  const deadline = (): number => wait.since + WAIT_MS;
  const waiting = (): boolean => Date.now() < deadline();
  const counts = (at: number): boolean => !settled || at <= deadline();
  let pending = false;
  const marked = (file: FileStats): FileStats => (file.kinds?.includes('marked') === true ? file : { ...file, header: 'generated', kinds: [...(file.kinds ?? []), 'marked'] });

  const read = files.map((file) => {
    if (file.header !== undefined || file.kinds?.includes('binary') === true) return file;
    const key = `${head}:${file.path}`;
    const answer = answers.get(key);
    if (answer !== undefined && counts(answer.at)) {
      if (answer.state === 'generated') return { ...marked(file), ...(answer.generator === null ? {} : { generator: answer.generator }) };
      return answer.state === 'plain' ? { ...file, header: 'plain' as const } : file;
    }
    if (answer === undefined && !asked.has(key) && wanted(file)) {
      const entry = budget(head);
      if (entry.reads < MAX_READS) {
        entry.reads += 1;
        ask(key, head, (signal) => readHeader(context, key, file.path, signal));
      }
    }
    if (asked.has(key) && answer === undefined && waiting()) pending = true;
    return file;
  });

  const listed = new Map<string, ReadonlySet<string>>();
  /** Whether a folder's listing is known: read and named, or read and absent. Starts the read when not. */
  const lookUp = (generator: ListingGenerator, folder: string): 'found' | 'none' | 'unknown' => {
    const key = `${head}:${generator}:${folder}`;
    const listing = listings.get(key);
    if (listing !== undefined && counts(listing.at)) {
      if (listing.names === null) return 'none';
      listed.set(folder, listing.names);
      return 'found';
    }
    if (listing === undefined && !asked.has(key)) {
      const entry = budget(head);
      if (entry.probes < MAX_PROBES) {
        entry.probes += 1;
        ask(key, head, (signal) => readListing(context, key, folder, generator, signal));
      }
    }
    if (asked.has(key) && listing === undefined && waiting()) pending = true;
    return 'unknown';
  };
  for (const generator of LISTING_GENERATORS) {
    // A change inside the generator's own records: the listing beside them.
    const records = `${GENERATOR_LISTINGS[generator].records}/`;
    for (const file of read) {
      const at = file.path.startsWith(records) ? 0 : file.path.indexOf(`/${records}`);
      if (at !== -1) lookUp(generator, at === 0 ? '' : file.path.slice(0, at));
    }
  }
  for (const file of read) {
    // A file whose header names the generator: the nearest listing in the folders above it, deepest first.
    if (file.generator === undefined || file.header !== 'generated') continue;
    for (const folder of foldersAbove(file.path)) if (lookUp(file.generator, folder) !== 'none') break;
  }

  pump();
  if (listed.size === 0) return { files: read, pending };
  const named = (path: string): boolean => [...listed].some(([folder, names]) => (folder === '' ? names.has(path) : path.startsWith(`${folder}/`) && names.has(path.slice(folder.length + 1))));
  return { files: read.map((file) => (named(file.path) ? marked(file) : file)), pending };
}
