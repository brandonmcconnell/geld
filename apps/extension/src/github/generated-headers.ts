import type { FileStats } from '@geld/core';
import { HEADER_LINES, isGeneratedHeader } from '@geld/core';
import { pageFetch } from './page-fetch';

/**
 * Generated's "Marked as generated", for files whose diff does not show line 1 (an edit deep in a generated client, as
 * in geld#713): their first bytes are read at the head commit from the page's own `/raw/` route, the session deciding
 * access as for whole files, and only the answer is kept, for the page's life. Nothing is stored or sent anywhere.
 * Reads are made for files nothing else hides, at most `MAX_READS` per head and `PARALLEL` at a time.
 */

const HEAD_BYTES = 4096;
const MAX_READS = 300;
const PARALLEL = 6;
/** How long the header waits for the reads before it settles without the ones still out. */
const WAIT_MS = 4000;

type Answer = 'generated' | 'plain' | 'failed';

const answers = new Map<string, Answer>();
const queued: { readonly key: string; readonly url: string }[] = [];
const asked = new Set<string>();
/** Per head (`origin/repo@sha`): how many reads were asked for and when the first was. */
const heads = new Map<string, { count: number; since: number }>();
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

async function firstBytes(url: string): Promise<string | null> {
  const response = await pageFetch(url, { credentials: 'same-origin', redirect: 'follow', headers: { Range: `bytes=0-${HEAD_BYTES - 1}` } });
  if (!response.ok) return null;
  const type = response.headers.get('content-type') ?? '';
  if (/text\/html/i.test(type)) return null;
  const reader = response.body?.getReader();
  if (reader === undefined) return (await response.text()).slice(0, HEAD_BYTES);
  const decoder = new TextDecoder();
  let text = '';
  while (text.length < HEAD_BYTES) {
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
    void firstBytes(job.url)
      .then(
        (text) => {
          answers.set(job.key, text === null ? 'failed' : isGeneratedHeader(text.split(/\r?\n/, HEADER_LINES)) ? 'generated' : 'plain');
        },
        () => answers.set(job.key, 'failed'),
      )
      .finally(() => {
        running -= 1;
        notify();
        pump();
      });
  }
}

/**
 * The files with what their first lines say laid over, for those the diff could not tell (`FileStats.header` absent),
 * starting the reads `wanted` asks for and calling `onChange` as answers land. `pending` holds while a read is still
 * out within `WAIT_MS` of the first, so the header can settle once.
 */
export function withHeaders(
  files: readonly FileStats[],
  context: HeaderContext,
  wanted: (file: FileStats) => boolean,
  onChange: () => void,
): { readonly files: readonly FileStats[]; readonly pending: boolean } {
  notify = onChange;
  const head = `${context.origin}/${context.repo}@${context.sha}`;
  let pending = false;
  const out = files.map((file) => {
    if (file.header !== undefined || file.kinds?.includes('binary') === true) return file;
    const key = `${head}:${file.path}`;
    const answer = answers.get(key);
    if (answer === 'generated') return { ...file, header: 'generated' as const, kinds: [...(file.kinds ?? []), 'marked' as const] };
    if (answer !== undefined) return answer === 'plain' ? { ...file, header: 'plain' as const } : file;
    if (!asked.has(key) && wanted(file)) {
      const count = heads.get(head) ?? { count: 0, since: Date.now() };
      // Whatever is still out then, the header settles without it.
      if (count.count === 0) setTimeout(() => notify(), WAIT_MS + 50);
      if (count.count < MAX_READS) {
        count.count += 1;
        heads.set(head, count);
        asked.add(key);
        queued.push({ key, url: rawUrl(context, file.path) });
      }
    }
    if (asked.has(key) && Date.now() - (heads.get(head)?.since ?? 0) < WAIT_MS) pending = true;
    return file;
  });
  pump();
  return { files: out, pending };
}
