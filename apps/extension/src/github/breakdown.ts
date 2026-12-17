import type { HiddenCategory } from '@geld/core';
import { CATEGORY_IDS } from '@geld/core';
import type { CommentLines, FileStats, GeldSettings } from '@geld/core';
import type { ChangeTotals } from '@geld/core';
import { addTotals, EMPTY_TOTALS, formatCount, pluralize, subtractTotals } from '@geld/core';
import type { PathMatcher } from '@geld/core';

export interface CategoryTotals {
  readonly category: HiddenCategory;
  readonly totals: ChangeTotals;
  readonly paths: readonly string[];
}

/** Changed lines collapsed inside files that stay visible. */
export interface HiddenLines {
  readonly hasImports?: boolean;
  readonly additions: number;
  readonly deletions: number;
}

export const NO_LINES: HiddenLines = { additions: 0, deletions: 0 };

/** Everything hidden on a page, in total and per category. */
export interface HiddenBreakdown {
  /** Hidden files (`files`) and every hidden line, including {@link lines}. */
  readonly totals: ChangeTotals;
  readonly categories: readonly CategoryTotals[];
  /** Some hidden files could not report their line counts (binary files). */
  readonly incomplete: boolean;
  /** The part of `totals` that is folded inside visible files. */
  readonly lines: HiddenLines;
  /**
   * Files GitHub's own file filter took off the page (not in `totals`: they
   * are not Geld's doing and never appear in "N hidden", but the visible
   * numbers leave them out, which GitHub's header does not).
   */
  readonly filtered: ChangeTotals;
}

export const EMPTY_BREAKDOWN: HiddenBreakdown = { totals: EMPTY_TOTALS, categories: [], incomplete: false, lines: NO_LINES, filtered: EMPTY_TOTALS };

/** Whether a breakdown changes any number on the page. */
export function hidesAnything(breakdown: HiddenBreakdown): boolean {
  return breakdown.totals.files > 0 || breakdown.lines.additions + breakdown.lines.deletions > 0 || breakdown.filtered.files > 0;
}

export interface Classified {
  readonly path: string;
  readonly category: HiddenCategory | null;
  readonly stats: { readonly additions: number; readonly deletions: number } | null;
  readonly foldedLines?: FoldedLines | undefined;
  /** GitHub's file filter hides this file; it counts as neither visible nor Geld-hidden. */
  readonly filtered?: boolean;
}

export type LineFoldingSettings = Pick<GeldSettings, 'hideCommentLines' | 'hideImportLines'>;

export interface FoldedLines {
  readonly comments?: CommentLines | undefined;
  readonly imports?: CommentLines | undefined;
}

export function foldedLinesFor(file: FileStats | undefined, settings: LineFoldingSettings): FoldedLines | undefined {
  const comments = settings.hideCommentLines ? file?.commentLines : undefined;
  const imports = settings.hideImportLines ? file?.importLines : undefined;
  return comments === undefined && imports === undefined ? undefined : { comments, imports };
}

/** Aggregate already-classified files into a breakdown. */
export function buildBreakdown(items: readonly Classified[]): HiddenBreakdown {
  let totals: ChangeTotals = EMPTY_TOTALS;
  let incomplete = false;
  let lines: HiddenLines = NO_LINES;
  let filtered: ChangeTotals = EMPTY_TOTALS;
  const perCategory = new Map<HiddenCategory, { totals: ChangeTotals; paths: string[] }>();
  for (const item of items) {
    if (item.filtered === true) {
      filtered = addTotals(filtered, { files: 1, additions: item.stats?.additions ?? 0, deletions: item.stats?.deletions ?? 0 });
      continue;
    }
    if (item.category === null) {
      if (item.foldedLines !== undefined) {
        const { comments, imports } = item.foldedLines;
        const delta = {
          files: 0,
          additions: new Set([...(comments?.added ?? []), ...(imports?.added ?? [])]).size,
          deletions: new Set([...(comments?.removed ?? []), ...(imports?.removed ?? [])]).size,
        };
        totals = addTotals(totals, delta);
        lines = { additions: lines.additions + delta.additions, deletions: lines.deletions + delta.deletions, ...(lines.hasImports || imports ? { hasImports: true } : {}) };
      }
      continue;
    }
    if (item.stats === null) incomplete = true;
    const delta = { files: 1, additions: item.stats?.additions ?? 0, deletions: item.stats?.deletions ?? 0 };
    totals = addTotals(totals, delta);
    const bucket = perCategory.get(item.category) ?? { totals: EMPTY_TOTALS, paths: [] };
    bucket.totals = addTotals(bucket.totals, delta);
    bucket.paths.push(item.path);
    perCategory.set(item.category, bucket);
  }
  const categories = Array.from(perCategory, ([category, bucket]) => ({ category, totals: bucket.totals, paths: bucket.paths }));
  // Built-ins keep their fixed order (the same in every catalog, since a fetched
  // one cannot add or reorder categories); custom categories sort first, as they match first.
  const order = (category: HiddenCategory): number => CATEGORY_IDS.findIndex((id) => id === category.id);
  categories.sort((a, b) => order(a.category) - order(b.category));
  return { totals, incomplete, categories, lines, filtered };
}

export function withoutWhitespace(file: FileStats): FileStats {
  if (!file.ignoringWhitespace) return file;
  if (!file.whitespaceLines) return { ...file, ...file.ignoringWhitespace };
  const { commentLines, importLines, ...rest } = file;
  const omittedAdded = new Set(file.whitespaceLines.added);
  const omittedRemoved = new Set(file.whitespaceLines.removed);
  const visible = (lines: CommentLines | undefined) => {
    if (!lines) return undefined;
    const added = lines.added.filter(line => !omittedAdded.has(line));
    const removed = lines.removed.filter(line => !omittedRemoved.has(line));
    return added.length || removed.length ? { added, removed } : undefined;
  };
  const imports = visible(importLines);
  const comments = visible(commentLines);
  return { ...rest, ...file.ignoringWhitespace, ...(imports && { importLines: imports }), ...(comments && { commentLines: comments }) };
}

/**
 * The diff's files counted as GitHub's own totals count them. While GitHub hides whitespace changes (`?w=1`, or the
 * reader's saved preference) its numbers leave whitespace-only edits out and the `.diff` never does, so what Geld hides
 * must be read the same way before it is taken from those numbers: whichever reading adds up to them, else the nearer.
 */
export function filesCountedLike(files: readonly FileStats[], totals: ChangeTotals | null): readonly FileStats[] {
  if (totals === null || !files.some((file) => file.ignoringWhitespace !== undefined)) return files;
  const ignoring = files.map(withoutWhitespace);
  const off = (list: readonly FileStats[]): number => {
    const sum = list.reduce((acc, file) => ({ additions: acc.additions + file.additions, deletions: acc.deletions + file.deletions }), { additions: 0, deletions: 0 });
    return Math.abs(sum.additions - totals.additions) + Math.abs(sum.deletions - totals.deletions);
  };
  return off(ignoring) < off(files) ? ignoring : files;
}

/** Classify raw diff statistics (from a `.diff`) with a matcher. */
export function breakdownFromFiles(
  files: readonly FileStats[],
  matcher: PathMatcher,
  settings: LineFoldingSettings,
  filteredPaths: ReadonlySet<string> | null = null,
): { readonly all: ChangeTotals; readonly hidden: HiddenBreakdown } {
  let all: ChangeTotals = EMPTY_TOTALS;
  const classified: Classified[] = [];
  for (const file of files) {
    all = addTotals(all, { files: 1, additions: file.additions, deletions: file.deletions });
    if (filteredPaths?.has(file.path) === true) {
      classified.push({ path: file.path, category: null, stats: file, filtered: true });
      continue;
    }
    const category = matcher.categorizeFile(file);
    classified.push({ path: file.path, category, stats: file, foldedLines: category === null ? foldedLinesFor(file, settings) : undefined });
  }
  return { all, hidden: buildBreakdown(classified) };
}

/**
 * The one category that describes every hidden file, if there is one: the only
 * category present in the breakdown, or the only one that can hide anything.
 * With Tests and Generated both on but only generated files in a PR, the
 * wording is "3 generated", not "3 hidden".
 */
export function onlyCategory(activeCategories: readonly HiddenCategory[], breakdown: HiddenBreakdown | null = null): HiddenCategory | undefined {
  if (breakdown !== null && breakdown.categories.length === 1) return breakdown.categories[0]?.category;
  return activeCategories.length === 1 ? activeCategories[0] : undefined;
}

/**
 * Wording for a set of hidden files: "6 tests" when one category describes
 * them all, otherwise "9 hidden" (the tooltip carries the per-category split).
 */
export function hiddenLabel(breakdown: HiddenBreakdown, activeCategories: readonly HiddenCategory[]): string {
  const only = onlyCategory(activeCategories, breakdown);
  if (only !== undefined) return pluralize(breakdown.totals.files, only.shortNoun, only.shortNounPlural);
  return `${formatCount(breakdown.totals.files)} hidden`;
}

/** Long-form noun for sentences ("test files" vs "hidden files"). */
export function hiddenNounPlural(activeCategories: readonly HiddenCategory[], breakdown: HiddenBreakdown | null = null): string {
  const only = onlyCategory(activeCategories, breakdown);
  return only === undefined ? 'hidden files' : only.nounPlural;
}

export function hiddenNoun(activeCategories: readonly HiddenCategory[], breakdown: HiddenBreakdown | null = null): string {
  const only = onlyCategory(activeCategories, breakdown);
  return only === undefined ? 'hidden file' : only.noun;
}

/** "6 tests · 3 generated" for the chips row; empty when only one category is present. */
export function categoryChips(breakdown: HiddenBreakdown): string {
  if (breakdown.categories.length <= 1) return '';
  return breakdown.categories
    .map((entry) => pluralize(entry.totals.files, entry.category.shortNoun, entry.category.shortNounPlural))
    .join(' \u00b7 ');
}

export interface StatsBreakdown {
  readonly visible: ChangeTotals;
  readonly hidden: ChangeTotals;
  readonly all: ChangeTotals;
  /** Changed lines collapsed inside visible files (part of `hidden`'s line counts). */
  readonly lines: HiddenLines;
  /** Files GitHub's own filter hides (not part of `hidden`). */
  readonly filtered: ChangeTotals;
  /** Long noun for the hidden set ("test files" / "hidden files"). */
  readonly nounPlural: string;
  /** One row per active category with hidden files, in catalog order. */
  readonly categories: readonly CategoryTotals[];
  /** Row title when nothing is hidden: the one active category's ("Tests"), else "Hidden". */
  readonly emptyTitle: string;
}

export function statsBreakdown(all: ChangeTotals, hidden: HiddenBreakdown, nounPlural: string, activeCategories: readonly HiddenCategory[] = []): StatsBreakdown {
  return {
    all,
    hidden: hidden.totals,
    visible: subtractTotals(subtractTotals(all, hidden.totals), hidden.filtered),
    lines: hidden.lines,
    filtered: hidden.filtered,
    nounPlural,
    categories: hidden.categories,
    emptyTitle: onlyCategory(activeCategories, hidden)?.title ?? 'Hidden',
  };
}
