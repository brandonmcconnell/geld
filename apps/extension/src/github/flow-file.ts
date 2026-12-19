import { looksLikeHtml } from '../lib/http';
import { pageFetch } from './page-fetch';

const MAX_BYTES = 400_000;
const READ_TIMEOUT_MS = 15_000;
type RawFile = { bytes: Uint8Array<ArrayBuffer>; contentType: string | null };
// Up to 32 immutable files per tab, each capped at MAX_BYTES.
const recent = new Map<string, Promise<RawFile | null>>();

export function rawUrl(origin: string, repo: string, revision: string, path: string): string {
  return `${origin}/${repo}/raw/${encodeURIComponent(revision)}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** Flow and line folding share in-flight and recent reads of immutable file revisions. */
export async function readFlowFile(url: string, blob?: string): Promise<string | null> {
  const request = cachedFile(url);
  const file = await request;
  if (file && (blob === undefined || await matchesBlob(file.bytes, blob))) {
    const text = new TextDecoder().decode(file.bytes);
    if (blob !== undefined || !looksLikeHtml(file.contentType, text)) return text;
  }
  if (recent.get(url) === request) recent.delete(url);
  return null;
}

function cachedFile(url: string): Promise<RawFile | null> {
  const hit = recent.get(url);
  if (hit) return hit;
  const result = fetchText(url).catch(() => null);
  recent.set(url, result);
  const oldest = recent.keys().next().value;
  if (recent.size > 32 && oldest !== undefined) recent.delete(oldest);
  return result;
}

/** A read that has not answered by then counts as failed: the diagram waits for every read, so one stalled download must not hold it. */
async function fetchText(url: string): Promise<RawFile | null> {
  let timer = 0;
  const deadline = new Promise<null>((resolve) => {
    timer = window.setTimeout(() => resolve(null), READ_TIMEOUT_MS);
  });
  try {
    return await Promise.race([readText(url), deadline]);
  } finally {
    window.clearTimeout(timer);
  }
}

async function readText(url: string): Promise<RawFile | null> {
  const response = await pageFetch(url, { credentials: 'same-origin', redirect: 'follow' });
  if (!response.ok) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_BYTES) return null;
  return { bytes, contentType: response.headers.get('content-type') };
}

async function matchesBlob(bytes: Uint8Array, prefix: string): Promise<boolean> {
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const object = new Uint8Array(header.length + bytes.length);
  object.set(header);
  object.set(bytes, header.length);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', object));
  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.startsWith(prefix);
}
