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
const MAX_LISTING = 1_000_000;
const PARALLEL = 6;
/** How long the header waits for the reads before it settles without the ones still out. */
const WAIT_MS = 4000;

type Answer = { readonly state: 'generated'; readonly generator: ListingGenerator | null } | { readonly state: 'plain' } | { readonly state: 'failed' };
/** A listing in one folder: what it names, relative to that folder, or nothing when the folder has none. */
type Listing = ReadonlySet<string> | 'none';

const answers = new Map<string, Answer>();
const listings = new Map<string, Listing>();
const queued: { readonly key: string; readonly run: () => Promise<void> }[] = [];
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

async function readText(url: string, limit: number, range: boolean): Promise<string | null> {
  const response = await pageFetch(url, { credentials: 'same-origin', redirect: 'follow', ...(range ? { headers: { Range: `bytes=0-${limit - 1}` } } : {}) });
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
    void job.run().finally(() => {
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

function ask(key: string, run: () => Promise<void>): void {
  if (asked.has(key)) return;
  asked.add(key);
  queued.push({ key, run });
}

function readHeader(context: HeaderContext, key: string, path: string): Promise<void> {
  return readText(rawUrl(context, path), HEAD_BYTES, true).then(
    (text) => {
      if (text === null) return void answers.set(key, { state: 'failed' });
      const lines = text.split(/\r?\n/, HEADER_LINES);
      answers.set(key, isGeneratedHeader(lines) ? { state: 'generated', generator: listingGeneratorOf(lines) } : { state: 'plain' });
    },
    () => void answers.set(key, { state: 'failed' }),
  );
}

function readListing(context: HeaderContext, key: string, folder: string, generator: ListingGenerator): Promise<void> {
  const { listing } = GENERATOR_LISTINGS[generator];
  const path = folder === '' ? listing : `${folder}/${listing}`;
  return readText(rawUrl(context, path), MAX_LISTING, false).then(
    (text) => void listings.set(key, text === null ? 'none' : new Set(parseGeneratorListing(text))),
    () => void listings.set(key, 'none'),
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
 * land. `pending` holds while a read is still out within `WAIT_MS` of the first, so the header can settle once.
 */
export function withHeaders(
  files: readonly FileStats[],
  context: HeaderContext,
  wanted: (file: FileStats) => boolean,
  onChange: () => void,
): { readonly files: readonly FileStats[]; readonly pending: boolean } {
  notify = onChange;
  const head = `${context.origin}/${context.repo}@${context.sha}`;
  const waiting = (): boolean => Date.now() - (heads.get(head)?.since ?? 0) < WAIT_MS;
  let pending = false;
  const marked = (file: FileStats): FileStats => (file.kinds?.includes('marked') === true ? file : { ...file, header: 'generated', kinds: [...(file.kinds ?? []), 'marked'] });

  const read = files.map((file) => {
    if (file.header !== undefined || file.kinds?.includes('binary') === true) return file;
    const key = `${head}:${file.path}`;
    const answer = answers.get(key);
    if (answer?.state === 'generated') return { ...marked(file), ...(answer.generator === null ? {} : { generator: answer.generator }) };
    if (answer?.state === 'plain') return { ...file, header: 'plain' as const };
    if (answer !== undefined) return file;
    if (!asked.has(key) && wanted(file)) {
      const entry = budget(head);
      if (entry.reads < MAX_READS) {
        entry.reads += 1;
        ask(key, () => readHeader(context, key, file.path));
      }
    }
    if (asked.has(key) && waiting()) pending = true;
    return file;
  });

  // Each listing generator's output folder: one the change touches the generator's own records in, else the nearest
  // folder above one of its files that holds its listing.
  const listed = new Map<string, ReadonlySet<string>>();
  for (const generator of LISTING_GENERATORS) {
    const records = `${GENERATOR_LISTINGS[generator].records}/`;
    for (const file of read) {
      const at = file.path.startsWith(records) ? 0 : file.path.indexOf(`/${records}`);
      if (at === -1) continue;
      const folder = at === 0 ? '' : file.path.slice(0, at);
      const key = `${head}:${generator}:${folder}`;
      const listing = listings.get(key);
      if (listing === undefined) {
        const entry = budget(head);
        if (!asked.has(key) && entry.probes < MAX_PROBES) {
          entry.probes += 1;
          ask(key, () => readListing(context, key, folder, generator));
        }
        if (asked.has(key) && waiting()) pending = true;
      } else if (listing !== 'none') listed.set(folder, listing);
    }
  }
  for (const file of read) {
    if (file.generator === undefined || file.header !== 'generated') continue;
    for (const folder of foldersAbove(file.path)) {
      const key = `${head}:${file.generator}:${folder}`;
      const listing = listings.get(key);
      if (listing === undefined) {
        const entry = budget(head);
        if (!asked.has(key) && entry.probes < MAX_PROBES) {
          entry.probes += 1;
          const generator = file.generator;
          ask(key, () => readListing(context, key, folder, generator));
        }
        if (asked.has(key) && waiting()) pending = true;
        break;
      }
      if (listing !== 'none') {
        listed.set(folder, listing);
        break;
      }
    }
  }

  pump();
  if (listed.size === 0) return { files: read, pending };
  const named = (path: string): boolean => [...listed].some(([folder, names]) => (folder === '' ? names.has(path) : path.startsWith(`${folder}/`) && names.has(path.slice(folder.length + 1))));
  return { files: read.map((file) => (named(file.path) ? marked(file) : file)), pending };
}
