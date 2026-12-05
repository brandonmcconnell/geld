import { CODE, isHunkRow, rowLines } from './diff-row-lines';
import { applyCommentRows, clearCommentRows, ATTR_LINE, ATTR_LINE_NOTE } from './comment-rows';
import type { CommentLines } from '@geld/core';
import { canFoldImports, moduleStatementLines } from '@geld/core/parsed-imports';
import { formatCount } from '@geld/core';
import type { FoldedLines } from '../breakdown';
import { createElement, OWN_UI_ATTRIBUTE, writeAttribute } from '../dom';

const ATTR_RUN = 'data-geld-run';
const NOTE_CLASS = 'geld-line-note';

/** Cells that identify a line: React puts the anchor in `data-line-anchor`, the classic view in `id`. */
function anchoredCells(row: Element, anchor: string): readonly string[] {
  const keys: string[] = [];
  for (const cell of row.querySelectorAll('[data-line-anchor], [id]')) {
    const key = cell.getAttribute('data-line-anchor') ?? cell.id;
    if (key.startsWith(anchor) && /^[LR]\d+$/.test(key.slice(anchor.length))) keys.push(key);
  }
  return keys;
}

/** When the patch is unavailable, use the same scanner on contiguous lines actually rendered on each side. */
export function renderedImportLines(root: HTMLElement, anchor: string, path: string, foldRemoved = true): CommentLines | undefined {
  if (!canFoldImports(path)) return undefined;
  type Line = { number: number; text: string; changed: boolean };
  const sides: Record<'L' | 'R', Line[]> = { L: [], R: [] };
  for (const row of root.querySelectorAll<HTMLTableRowElement>('tr')) {
    if (row.hasAttribute(OWN_UI_ATTRIBUTE)) continue;
    for (const line of rowLines(row, anchor)) {
      const source = line.code.querySelector(CODE);
      if (source) sides[line.side].push({ number: line.number, text: source.textContent ?? '', changed: line.change !== null });
    }
  }
  function scan(side: Line[]): number[] {
    const found: number[] = [];
    for (let start = 0; start < side.length;) {
      let end = start + 1;
      while (end < side.length && side[end]?.number === (side[end - 1]?.number ?? 0) + 1) end++;
      const run = side.slice(start, end);
      if (run.some((line) => line.changed)) {
        for (const offset of moduleStatementLines(path, run.map((line) => line.text).join('\n'), true, run[0]!.number)) {
          const line = run[offset];
          if (line?.changed) found.push(line.number);
        }
      }
      start = end;
    }
    return found;
  }
  const added = scan(sides.R);
  const removed = foldRemoved ? scan(sides.L) : [];
  return added.length || removed.length ? { added, removed } : undefined;
}

/** Whole hunks whose only edits are imports or bare exports. An unknown row (e.g. a review thread)
 * keeps the hunk open. Each leading expander belongs to the hunk it introduces. */
function importHunks(
  rows: readonly HTMLTableRowElement[],
  imports: ReadonlySet<HTMLTableRowElement>,
  context: ReadonlySet<HTMLTableRowElement>,
  headers: ReadonlySet<HTMLTableRowElement>,
): Map<HTMLTableRowElement, string> {
  const labels = new Map<HTMLTableRowElement, string>();
  let header: HTMLTableRowElement | undefined;
  let hunk: HTMLTableRowElement[] = [];
  function finish(): void {
    if (!hunk.some(row => imports.has(row))) return;
    if (!hunk.every(row => context.has(row) || imports.has(row))) return;
    const first = hunk[0]?.querySelector(CODE)?.textContent?.trimStart() ?? '';
    const keyword = /^(import|export)\b/.exec(first)?.[1];
    const otherKeyword = keyword === 'import' ? /^\s*export\b/ : /^\s*import\b/;
    const label = keyword && !hunk.some(row => [...row.querySelectorAll(CODE)].some(code => otherKeyword.test(code.textContent ?? '')))
      ? keyword : 'import/export';
    if (header) labels.set(header, label);
    for (const row of hunk) labels.set(row, label);
  }
  for (const row of rows) {
    if (headers.has(row)) {
      finish();
      header = row;
      hunk = [];
    } else {
      hunk.push(row);
    }
  }
  finish();
  return labels;
}

export function applyFoldedRows(root: HTMLElement, anchor: string, lines: FoldedLines, shownRuns: Set<string>): void {
  if (!lines.imports) {
    if (lines.comments) applyCommentRows(root, anchor, lines.comments, shownRuns);
    else clearCommentRows(root);
    return;
  }
  const wanted = new Map<string, keyof FoldedLines>();
  for (const kind of ['comments', 'imports'] as const) {
    for (const line of lines[kind]?.added ?? []) wanted.set(`${anchor}R${line}`, kind);
    for (const line of lines[kind]?.removed ?? []) wanted.set(`${anchor}L${line}`, kind);
  }

  // Hiding a split row also hides its other side, so both lines must qualify.
  const collapsible = new Map<HTMLTableRowElement, readonly string[]>();
  const imports = new Set<HTMLTableRowElement>();
  const context = new Set<HTMLTableRowElement>();
  const headers = new Set<HTMLTableRowElement>();
  const hash = window.location.hash.slice(1);
  const link = hash.startsWith(anchor) ? /^([LR])(\d+)(?:-([LR]?)(\d+))?$/.exec(hash.slice(anchor.length)) : null;
  const target = link ? anchor + link[1] + link[2] : null;
  const end = link?.[4] ? anchor + (link[3] || link[1]) + link[4] : null;
  const linkedRows = new Map<HTMLTableRowElement, boolean>();
  for (const row of root.querySelectorAll<HTMLTableRowElement>('tr')) {
    if (row.hasAttribute(OWN_UI_ATTRIBUTE)) continue;
    if (isHunkRow(row)) {
      headers.add(row);
      continue;
    }
    const parsed = rowLines(row, anchor);
    const keys = parsed.length ? parsed.map((line) => anchor + line.key) : anchoredCells(row, anchor);
    if (target && keys.includes(target)) linkedRows.set(row, true);
    else if (end && keys.includes(end)) linkedRows.set(row, false);
    if (keys.length && keys.every((key) => wanted.has(key))) {
      collapsible.set(row, keys);
      if (keys.every(key => wanted.get(key) === 'imports')) imports.add(row);
    } else if (parsed.length && parsed.every(line => line.change === null) && parsed.some(line => line.side === 'L') && parsed.some(line => line.side === 'R')) {
      context.add(row);
    }
  }

  const marked = new Set<HTMLTableRowElement>();
  const validNotes = new Set<HTMLTableRowElement>();
  for (const table of tablesOf(collapsible.keys())) {
    const rows = [...table.rows].filter(row => !row.hasAttribute(OWN_UI_ATTRIBUTE));
    const hunks = imports.size ? importHunks(rows, imports, context, headers) : new Map<HTMLTableRowElement, string>();
    let run: HTMLTableRowElement[] = [];
    const flush = (): void => {
      if (run.length === 0) return;
      const rows = run;
      run = [];
      const first = rows[0];
      const keys = rows.flatMap(row => collapsible.get(row) ?? []);
      const key = keys[0];
      if (!first || !key) return;
      const linked = linkedRows.size ? rows.find(row => linkedRows.get(row)) ?? rows.find(row => linkedRows.has(row)) : undefined;
      if (linked && !shownRuns.has(key)) {
        for (const line of keys) shownRuns.add(line);
        if (linkedRows.get(linked)) window.requestAnimationFrame(() => linked.scrollIntoView({ block: 'center' }));
      }
      const shown = keys.some(line => shownRuns.has(line));
      const state = shown ? 'shown' : 'hidden';
      for (const row of rows) {
        marked.add(row);
        writeAttribute(row, ATTR_LINE, state);
      }
      if (shown) return;
      const wholeHunks = hunks.has(first);
      const labels = new Set(wholeHunks ? rows.map(row => hunks.get(row)) :
        keys.map(key => wanted.get(key) === 'imports' ? 'import/export' : 'comment-only'));
      const label = labels.size === 1 ? [...labels][0] + ' ' : wholeHunks ? 'import/export ' : '';
      const count = keys.length;
      const note = ensureNote(first, `imports-${key}`, `${formatCount(count)} ${label}${count === 1 ? 'line' : 'lines'} hidden`, () => {
        for (const line of keys) shownRuns.add(line);
        for (const row of rows) row.setAttribute(ATTR_LINE, 'shown');
        note.remove();
      });
      validNotes.add(note);
    };
    for (const row of rows) {
      if (run.length && hunks.has(row) !== hunks.has(run[0]!)) flush();
      if (hunks.has(row) || collapsible.has(row)) run.push(row);
      else flush();
    }
    flush();
  }
  for (const row of root.querySelectorAll<HTMLTableRowElement>(`tr[${ATTR_LINE}]`)) {
    if (!marked.has(row)) row.removeAttribute(ATTR_LINE);
  }
  for (const note of root.querySelectorAll<HTMLTableRowElement>(`tr[${ATTR_LINE_NOTE}]`)) {
    if (!validNotes.has(note)) note.remove();
  }
}

function tablesOf(rows: Iterable<HTMLTableRowElement>): ReadonlySet<HTMLTableElement> {
  const tables = new Set<HTMLTableElement>();
  for (const row of rows) {
    const table = row.closest('table');
    if (table !== null) tables.add(table);
  }
  return tables;
}

function ensureNote(first: HTMLTableRowElement, key: string, label: string, onShow: () => void): HTMLTableRowElement {
  const previous = first.parentElement?.querySelector<HTMLTableRowElement>(`[${ATTR_LINE_NOTE}][${ATTR_RUN}="${key}"]`);
  const button = previous?.querySelector('button') ?? createElement('button', { type: 'button', class: `${NOTE_CLASS}__show` }, ['Show']);
  button.onclick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    onShow();
  };
  if (previous !== null && previous !== undefined) {
    const text = previous.querySelector(`.${NOTE_CLASS}__text`);
    if (text !== null && text.textContent !== label) text.textContent = label;
    if (first.previousElementSibling !== previous) first.insertAdjacentElement('beforebegin', previous);
    return previous;
  }
  const cell = createElement('td', { class: `${NOTE_CLASS}__cell`, colspan: String(Math.max(1, [...first.cells].reduce((n, cell) => n + cell.colSpan, 0))) }, [
    createElement('span', { class: `${NOTE_CLASS}__text` }, [label]),
    button,
  ]);
  const note = createElement('tr', { class: NOTE_CLASS, [OWN_UI_ATTRIBUTE]: '', [ATTR_LINE_NOTE]: '', [ATTR_RUN]: key }, [cell]);
  first.insertAdjacentElement('beforebegin', note);
  return note;
}
