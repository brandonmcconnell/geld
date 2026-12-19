export type PageKind = 'pull-files' | 'pull-conversation' | 'pull-other' | 'commit' | 'compare' | 'other';

export interface PageInfo {
  readonly kind: PageKind;
  /** Same-origin URL of the raw unified diff for this page, when one exists. */
  readonly diffUrl: string | null;
  /** Key used to remember per-page UI state (expanded/collapsed) across tab switches. */
  readonly stateKey: string;
  /**
   * The commits a pull request's Files tab is narrowed to (`/changes/<sha>`, `/files/<base>..<head>`): its diff is
   * that commit's or that range's, not the whole pull request's.
   */
  readonly commits?: string;
  readonly comparePinned?: true;
  readonly compareHead?: string | null;
}

const PULL = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/([^/]+)(?:\/([^/?#]+))?)?/;
const ONE_COMMIT = /^[0-9a-f]{7,64}$/i;
const COMMIT_RANGE = /^([0-9a-f]{7,64})\.{2,3}([0-9a-f]{7,64})$/i;

/** The newest commit a narrowed Files tab shows: the commit itself, or a range's head. */
export function narrowedHead(commits: string): string {
  return COMMIT_RANGE.exec(commits)?.[2] ?? commits;
}
const COMMIT = /^\/([^/]+)\/([^/]+)\/commit\/([0-9a-f]{7,64})/i;
const COMPARE = /^\/([^/]+)\/([^/]+)\/compare\/([^?#]+)/;

function compareCommit(ref: string | undefined): string | undefined {
  return /^(?:[^/:]+:){0,2}([0-9a-f]{7,40})$/i.exec(ref ?? '')?.[1]?.toLowerCase();
}

function pinnedCommit(ref: string | undefined, pin: string | undefined): string | undefined {
  const sha = compareCommit(pin);
  if (ref?.length === 40) return sha && ref.startsWith(sha) ? ref : undefined;
  return sha;
}

function comparePage(url: URL, prefix: string, range: string): PageInfo {
  const stateKey = prefix + range;
  const [base, dots, head] = range.split(/(\.{2,3})/);
  const explicitHead = compareCommit(head ?? base);
  const explicitBase = dots ? compareCommit(base) : undefined;
  if (explicitBase?.length === 40 && explicitHead?.length === 40) {
    const diffUrl = `${url.origin}${prefix}${explicitBase}${dots}${explicitHead}.diff`;
    return { kind: 'compare', stateKey, diffUrl, compareHead: explicitHead, comparePinned: true };
  }
  const link = globalThis.document?.querySelector<HTMLAnchorElement>('a.js-permalink-shortcut[href]');
  if (link?.origin === url.origin && link.pathname.toLowerCase().startsWith(prefix.toLowerCase())) {
    const [left, right] = link.pathname.slice(prefix.length).split(/\.{2,3}/);
    const baseSha = pinnedCommit(explicitBase, left);
    const headSha = pinnedCommit(explicitHead, right);
    if (baseSha && headSha) {
      // GitHub's permalink pins both moving refs but uses three dots even for a two-dot comparison.
      const diffUrl = `${url.origin}${prefix}${baseSha}${dots ?? '...'}${headSha}.diff`;
      return { kind: 'compare', stateKey, diffUrl, compareHead: headSha, comparePinned: true };
    }
  }
  return { kind: 'compare', stateKey, diffUrl: `${url.origin}${stateKey}.diff`, compareHead: explicitHead ?? null };
}

export function describePage(url: URL): PageInfo {
  const path = url.pathname;

  const pull = PULL.exec(path);
  if (pull !== null) {
    const [, owner, repo, number, tab, spec] = pull;
    const base = `/${owner}/${repo}/pull/${number}`;
    // `/files` is the classic tab; `/changes` is the newer React experience.
    const kind: PageKind =
      tab === 'files' || tab === 'changes' ? 'pull-files' : tab === undefined || tab === 'conversation' ? 'pull-conversation' : 'pull-other';
    // Narrowed to one commit or a range of them: GitHub's header counts that commit or range, and so does Geld. A range
    // in a pull request (`<before>..<head>`) is the direct comparison of its two ends, as `compare/a..b` is.
    if (kind === 'pull-files' && spec !== undefined) {
      if (ONE_COMMIT.test(spec)) return { kind, diffUrl: `${url.origin}/${owner}/${repo}/commit/${spec}.diff`, stateKey: base, commits: spec };
      const range = COMMIT_RANGE.exec(spec);
      if (range !== null) return { kind, diffUrl: `${url.origin}/${owner}/${repo}/compare/${range[1]}..${range[2]}.diff`, stateKey: base, commits: spec };
    }
    return { kind, diffUrl: `${url.origin}${base}.diff`, stateKey: base };
  }

  const commit = COMMIT.exec(path);
  if (commit !== null) {
    const [, owner, repo, sha] = commit;
    const base = `/${owner}/${repo}/commit/${sha}`;
    return { kind: 'commit', diffUrl: `${url.origin}${base}.diff`, stateKey: base };
  }

  const compare = COMPARE.exec(path);
  if (compare !== null) {
    const [, owner, repo, range] = compare;
    return comparePage(url, `/${owner}/${repo}/compare/`, (range ?? '').replace(/\.diff$|\.patch$|\/$/, ''));
  }

  return { kind: 'other', diffUrl: null, stateKey: path };
}

/**
 * GitHub answered a repository URL with a sign-in page: the login form, an
 * organisation's single sign-on prompt ("Single sign-on to Mintlify"), or a
 * two-factor check. The URL still reads as a pull request, so without this
 * the pass would ask for the page's JSON (the files-tab summaries, the
 * Commits tab, the repository's directory listing) and every one would
 * answer 401 — a red console error on a page Geld has nothing to do on.
 * GitHub marks those pages with `session-authentication` on `<body>`; a
 * repository page never carries it. Before `<body>` exists nothing is known,
 * and nothing is fetched that early either.
 */
export function isSignInInterstitial(doc: Document = document): boolean {
  return doc.body?.classList.contains('session-authentication') === true;
}

/**
 * The pull request's state as the header's label says it ("Status: Draft",
 * "Open", "Merged"): the React header's `[data-component="StateLabel"]`, the
 * classic `.State`. GitHub rewrites it in place when the pull request is
 * converted to a draft, marked ready, merged, closed or reopened.
 */
export function pullRequestStateWords(doc: Document = document): string {
  const label = doc.querySelector('[data-component="StateLabel"], .gh-header-meta .State, .State[title]');
  return (label?.getAttribute('title') ?? label?.textContent ?? '').replace(/\s+/g, ' ').trim();
}
