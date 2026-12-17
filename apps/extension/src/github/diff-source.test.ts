import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The background (a `too-large` answer for every diff) and the storage behind the on-disk cache.
vi.mock('wxt/browser', () => ({
  browser: { runtime: { sendMessage: vi.fn(async () => ({ ok: false, reason: 'too-large' })) } },
}));
const disk = vi.hoisted((): { value: Record<string, unknown> } => ({ value: {} }));
vi.mock('wxt/utils/storage', () => ({
  storage: {
    defineItem: () => ({ getValue: vi.fn(async () => disk.value), setValue: vi.fn(async (value: Record<string, unknown>) => { disk.value = value; }), watch: vi.fn(() => () => undefined) }),
  },
}));

import { browser } from 'wxt/browser';
import type { FileStats } from '@geld/core';
import { DIFF_PARSE_VERSION } from '@geld/core';
vi.mock('./flow-file', async (original) => ({ ...await original<typeof import('./flow-file')>(), readFlowFile: vi.fn() }));
import { readFlowFile } from './flow-file';
import { DiffSource } from './diff-source';

const DIFF_URL = 'https://github.com/acme/widgets/pull/7.diff';
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

/** GitHub's files-tab JSON, as `parseDiffSummaries` reads it, with one file named after the head it is for. */
function summariesFor(head: string): unknown {
  return { payload: { diffSummaries: [{ path: `src/${head.slice(0, 4)}.ts`, linesAdded: 1, linesDeleted: 0, changeType: 'MODIFIED' }] } };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('DiffSource summaries follow the head', () => {
  const served: string[] = [];
  let current = SHA_A;

  beforeEach(() => {
    served.length = 0;
    current = SHA_A;
    vi.stubGlobal('fetch', vi.fn(async () => {
      served.push(current);
      return new Response(JSON.stringify(summariesFor(current)), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    disk.value = {};
  });

  it('asks again for a new head under the same URL and never shows the old head\u2019s counts for it', async () => {
    const source = new DiffSource(() => undefined);
    await flush();
    source.request(DIFF_URL, SHA_A, 'page');
    await flush();
    const first = source.get(DIFF_URL, SHA_A);
    expect(first.status === 'ready' && first.provisional === true && first.files[0]?.path).toBe('src/aaaa.ts');

    // A new head, the page not reloaded: the diff URL is the same, the summaries are not.
    current = SHA_B;
    source.request(DIFF_URL, SHA_B, 'page');
    const between = source.get(DIFF_URL, SHA_B);
    expect(between.status === 'ready' && between.provisional === true).toBe(false);
    await flush();
    const second = source.get(DIFF_URL, SHA_B);
    expect(second.status === 'ready' && second.provisional === true && second.files[0]?.path).toBe('src/bbbb.ts');
    expect(served).toEqual([SHA_A, SHA_B]);
  });

  it('names the head to the background and lets the newest head\u2019s diff replace a list row\u2019s', async () => {
    const files = (path: string): FileStats[] => [{ path, additions: 1, deletions: 0 }];
    const asked: unknown[] = [];
    const answer = async (message: unknown): Promise<unknown> => {
      asked.push(message);
      return { ok: true, files: files(asked.length === 1 ? 'old.ts' : 'new.ts') };
    };
    vi.mocked(browser.runtime.sendMessage).mockImplementationOnce(answer).mockImplementationOnce(answer);
    const source = new DiffSource(() => undefined);
    await flush();
    // A list row: no head known.
    source.request(DIFF_URL, null, 'background');
    await flush();
    const row = source.get(DIFF_URL, null);
    expect(row.status === 'ready' && row.files[0]?.path).toBe('old.ts');
    // The pull request opened after a push: its head goes with the request, so the background never answers it with
    // a diff it kept for the URL alone.
    source.request(DIFF_URL, SHA_B, 'page');
    await flush();
    expect(asked[1]).toMatchObject({ url: DIFF_URL, sha: SHA_B, priority: 'page' });
    expect(asked[0]).not.toHaveProperty('sha');
    const after = source.get(DIFF_URL, null);
    expect(after.status === 'ready' && after.files[0]?.path).toBe('new.ts');
  });

  it('lets a head on disk replace a list row\u2019s counts too', async () => {
    const files = (path: string): FileStats[] => [{ path, additions: 1, deletions: 0 }];
    // Another tab already counted the new head.
    disk.value = { [`github:acme:widgets:7:${SHA_B}`]: { files: files('new.ts'), at: Date.now() } };
    vi.mocked(browser.runtime.sendMessage).mockImplementationOnce(async () => ({ ok: true, files: files('old.ts') }));
    const source = new DiffSource(() => undefined);
    await flush();
    source.request(DIFF_URL, null, 'background');
    await flush();
    const row = source.get(DIFF_URL, null);
    expect(row.status === 'ready' && row.files[0]?.path).toBe('old.ts');
    const page = source.request(DIFF_URL, SHA_B, 'page');
    expect(page.status === 'ready' && page.files[0]?.path).toBe('new.ts');
    const after = source.get(DIFF_URL, null);
    expect(after.status === 'ready' && after.files[0]?.path).toBe('new.ts');
  });

  it('reads a page\u2019s diff again when an earlier parser cached it, and keeps one parsed as now', async () => {
    const files = (path: string): FileStats[] => [{ path, additions: 1, deletions: 0 }];
    const asked: unknown[] = [];
    vi.mocked(browser.runtime.sendMessage).mockImplementationOnce(async (message: unknown) => {
      asked.push(message);
      return { ok: true, files: files('reparsed.ts') };
    });
    // Cached before the parser counted whitespace-ignored lines: shown at once, and asked for again as the page's.
    disk.value = { [`github:acme:widgets:7:${SHA_A}`]: { files: files('cached.ts'), at: Date.now() } };
    const source = new DiffSource(() => undefined);
    await flush();
    const shown = source.request(DIFF_URL, SHA_A, 'page');
    expect(shown.status === 'ready' && shown.files[0]?.path).toBe('cached.ts');
    await flush();
    expect(asked[0]).toMatchObject({ url: DIFF_URL, sha: SHA_A, priority: 'page' });
    const after = source.get(DIFF_URL, SHA_A);
    expect(after.status === 'ready' && after.files[0]?.path).toBe('reparsed.ts');

    // Parsed as now: nothing to ask.
    asked.length = 0;
    disk.value = { [`github:acme:widgets:7:${SHA_B}`]: { files: files('current.ts'), at: Date.now(), parse: DIFF_PARSE_VERSION } };
    const fresh = new DiffSource(() => undefined);
    await flush();
    fresh.request(DIFF_URL, SHA_B, 'page');
    await flush();
    expect(asked).toEqual([]);
  });

  it('asks once when the head is learned after the first request', async () => {
    const source = new DiffSource(() => undefined);
    await flush();
    source.request(DIFF_URL, null, 'page');
    source.request(DIFF_URL, SHA_A, 'page');
    await flush();
    expect(served).toEqual([SHA_A]);
    const state = source.get(DIFF_URL, SHA_A);
    expect(state.status === 'ready' && state.provisional === true && state.files[0]?.path).toBe('src/aaaa.ts');
  });
});


it.each(['switch off', 'navigate to a new head'])('stops dequeuing and ignores late raw reads after %s', async (action) => {
  const files = Array.from({ length: 6 }, (_, i): FileStats => ({
    path: i + '.ts', additions: 1, deletions: 0, needsImportContext: true,
    importContext: { blob: '1234567', edits: [{ line: 1, added: 1, removed: [] }] },
  }));
  const waiting: ((source: string) => void)[] = [];
  const read = vi.mocked(readFlowFile).mockReset().mockImplementation(() => new Promise(resolve => waiting.push(resolve)));
  const source = new DiffSource(() => undefined);
  await flush();
  vi.mocked(browser.runtime.sendMessage).mockImplementationOnce(async () => ({ ok: true, files }));
  source.request(DIFF_URL, SHA_A, 'page');
  await flush();
  source.checkImportContext(DIFF_URL, 'acme/widgets', SHA_A, files);
  expect(read).toHaveBeenCalledTimes(2);
  if (action === 'switch off') source.cancelImportContext();
  else source.checkImportContext(DIFF_URL, 'acme/widgets', SHA_B, []);
  waiting.splice(0).forEach(resolve => resolve("import './late';"));
  await flush();
  expect(read).toHaveBeenCalledTimes(2);
  const state = source.get(DIFF_URL, SHA_A);
  expect(state.status === 'ready' && state.files).toBe(files);
  source.checkImportContext(DIFF_URL, 'acme/widgets', SHA_A, files);
  expect(read).toHaveBeenCalledTimes(4);
  source.cancelImportContext();
  waiting.forEach(resolve => resolve(''));
});

it('reuses a completed verification batch on a second visit, including failed reads and files past the cap', async () => {
  const url = DIFF_URL.replace('/7.diff', '/12.diff');
  const files = Array.from({ length: 161 }, (_, i): FileStats => ({
    path: i + '.ts', additions: 1, deletions: 0, needsImportContext: true,
    importContext: { blob: '1234567', edits: [{ line: 42, added: 1, removed: [] }] },
  }));
  const read = vi.mocked(readFlowFile).mockReset().mockResolvedValue(null).mockResolvedValueOnce('short file');
  const fetchDiff = vi.mocked(browser.runtime.sendMessage).mockClear().mockImplementationOnce(async () => ({ ok: true, files }));
  const visit = async () => {
    const source = new DiffSource(() => undefined);
    await flush();
    source.request(url, SHA_A, 'page', true);
    await flush();
    const diff = source.get(url, SHA_A);
    if (diff.status !== 'ready') throw new Error('missing diff');
    source.checkImportContext(url, 'acme/widgets', SHA_A, diff.files);
    return source;
  };
  const first = await visit();
  await vi.waitFor(() => expect(disk.value).toHaveProperty('github:acme:widgets:12:' + SHA_A));
  for (const source of [first, await visit()]) {
    const state = source.get(url, SHA_A);
    expect(state.status === 'ready' && state.files.every(file => !file.needsImportContext && !file.importLines && !file.importContext)).toBe(true);
  }
  expect(read).toHaveBeenCalledTimes(160);
  expect(fetchDiff).toHaveBeenCalledTimes(1);
});

it('retries a queued context upgrade while the compact diff stays visible', async () => {
  const url = DIFF_URL.replace('/7.diff', '/13.diff');
  const files: FileStats[] = [{ path: 'a.ts', additions: 1, deletions: 0, needsImportContext: true }];
  const fetchDiff = vi.mocked(browser.runtime.sendMessage).mockClear()
    .mockImplementationOnce(async () => ({ ok: true, files }))
    .mockImplementationOnce(async () => ({ ok: false, reason: 'queued', retryAfterMs: 1 }))
    .mockImplementationOnce(async () => ({ ok: true, files: [] }));
  const source = new DiffSource(() => {
    const current = source.get(url, SHA_A);
    if (current.status === 'ready') source.checkImportContext(url, 'acme/widgets', SHA_A, current.files);
  });
  await flush();
  source.request(url, SHA_A, 'page');
  await vi.waitFor(() => expect(source.get(url, SHA_A)).toMatchObject({ status: 'ready', files: [] }));
  expect(fetchDiff).toHaveBeenCalledTimes(3);
});
