// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { readFlowFile } from './flow-file';

afterEach(() => vi.unstubAllGlobals());

it('retries an HTML error and accepts an HTML-first PHP template only for the matching blob', async () => {
  const source = '<!doctype html>\n<?php\nuse App\\Client;\n';
  const blob = createHash('sha1').update(`blob ${Buffer.byteLength(source)}\0${source}`).digest('hex');
  const url = 'https://github.com/o/r/raw/head/view.php';
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response('<html>Sign in</html>'))
    .mockImplementation(async () => new Response(source));
  vi.stubGlobal('fetch', fetch);
  expect(await readFlowFile(url, blob)).toBeNull();
  expect(await readFlowFile(url, blob)).toBe(source);
  expect(await readFlowFile(url)).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each(['fetch', 'content.fetch'])('verifies the original UTF-8 BOM bytes through %s', async (api) => {
  const text = "import { café } from './lib';";
  const bytes = new TextEncoder().encode('\uFEFF' + text);
  const blob = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  const fetch = vi.fn(async () => new Response(bytes));
  if (api === 'fetch') vi.stubGlobal('fetch', fetch);
  else vi.stubGlobal('content', { fetch });
  expect(await readFlowFile(location.origin + '/raw/' + api, blob)).toBe(text);
  expect(fetch).toHaveBeenCalledTimes(1);
});
