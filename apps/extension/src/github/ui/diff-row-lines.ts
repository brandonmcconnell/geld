import { rowLines as legacyRowLines } from './test-folds';

export const CODE = '[data-diff-text-inner], .blob-code-inner, .diff-text-inner';

function changeOf(code: Element): 'addition' | 'deletion' | null {
  const type = code.querySelector('[data-diff-type]')?.getAttribute('data-diff-type');
  if (type === 'addition' || type === 'deletion') return type;
  const marker = code.querySelector('[data-code-marker]')?.getAttribute('data-code-marker');
  if (marker === '+') return 'addition';
  if (marker === '-') return 'deletion';
  for (const word of ['addition', 'deletion'] as const) {
    if (code.classList.contains(`blob-code-${word}`) || code.querySelector(`.diff-text.${word}`) !== null) return word;
  }
  return null;
}

const isHunk = (cell: Element): boolean => cell.getAttribute('data-diff-cell') === 'hunk' || /\bhunk\b|-hunk\b|hunk-/.test(cell.className);

/** GitHub’s controls for expanding the unchanged lines between hunks. */
const EXPANDER = 'button[data-direction], .js-expand, button[aria-label^="Expand" i]';

function expanderDirection(control: Element): string | undefined {
  return control.getAttribute('data-direction')?.toLowerCase() ??
    /\bexpand\b.*?\b(up|down|all)\b/i.exec(control.getAttribute('aria-label') ?? '')?.[1]?.toLowerCase();
}

export function isHunkRow(row: HTMLTableRowElement): boolean {
  if ([...row.cells].some(isHunk) || row.querySelector('[data-diff-type="hunk"]')) return true;
  if (row.querySelector('[data-diff-cell="text"], .blob-code-inner')) return false;
  const control = row.querySelector(EXPANDER);
  if (control?.matches('.js-expand, [data-direction]')) return true;
  if (control && expanderDirection(control) && row.textContent?.trim() === control.textContent?.trim()) return true;
  // An unmarked header can be a single plain cell. A discussion can quote the same patch text.
  const cell = row.cells[0];
  return row.cells.length === 1 && cell?.childElementCount === 0 &&
    /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(cell.textContent?.trimStart() ?? '');
}

interface Found {
  readonly key: string;
  readonly side: 'L' | 'R';
  readonly number: number;
  readonly code: Element;
  readonly change: 'addition' | 'deletion' | null;
}

/**
 * The lines one row shows. The React view names both line numbers on each code cell (`data-diff-line-key`
 * `b:10-l:10-r:10`) and which half it is (`data-diff-side`), but anchors a context line by its new number on both
 * halves, so its keys are made here from those numbers: a context cell is both lines in unified view and its own
 * half's line in split view. The classic view's anchors (`id`, on the number cells) say the side truthfully.
 */
export function rowLines(row: HTMLTableRowElement, anchor: string): readonly Found[] {
  const found: Found[] = [];
  const reactCells = [...row.querySelectorAll('[data-diff-line-key]')].filter((cell) => !isHunk(cell) && cell.querySelector(CODE) !== null);
  if (reactCells.length > 0) {
    const split = reactCells.length > 1;
    for (const code of reactCells) {
      const numbers = /l:(\d+)-r:(\d+)/.exec(code.getAttribute('data-diff-line-key') ?? '');
      if (numbers === null) continue;
      const change = changeOf(code);
      const half = code.getAttribute('data-diff-side');
      const sides: readonly ('L' | 'R')[] =
        change === 'deletion' ? ['L'] : change === 'addition' ? ['R'] : split ? [half === 'left' ? 'L' : 'R'] : ['L', 'R'];
      for (const side of sides) {
        const number = Number(side === 'L' ? numbers[1] : numbers[2]);
        found.push({ key: `${side}${number}`, side, number, code, change });
      }
    }
    if (found.length) return found;
  }
  for (const cell of row.querySelectorAll('td[data-line-anchor], td.diff-text-cell, td:has(.diff-text-inner)')) {
    if (isHunk(cell) || !cell.querySelector('.diff-text-inner')) continue;
    const change = changeOf(cell);
    const numbers: string[] = [];
    for (let gutter = cell.previousElementSibling; gutter?.matches('.diff-line-number, .new-diff-line-number'); gutter = gutter.previousElementSibling) {
      numbers.unshift(gutter.getAttribute('data-line-number') || gutter.textContent?.trim() || '');
    }
    const keys: string[] = [];
    if (numbers.length === 2) {
      if (change !== 'addition' && /^\d+$/.test(numbers[0] ?? '')) keys.push('L' + numbers[0]);
      if (change !== 'deletion' && /^\d+$/.test(numbers[1] ?? '')) keys.push('R' + numbers[1]);
    } else if (numbers.length === 1 && /^[1-9]\d*$/.test(numbers[0] ?? '')) {
      const half = cell.getAttribute('data-diff-side');
      if (half === 'left' || change === 'deletion') keys.push('L' + numbers[0]);
      else if (half === 'right' || change === 'addition') keys.push('R' + numbers[0]);
    }
    if (!keys.length) {
      const id = cell.getAttribute('data-line-anchor') ?? '';
      if (id.startsWith(anchor)) keys.push(id.slice(anchor.length));
    }
    for (const key of keys) {
      if (!/^[LR][1-9]\d*$/.test(key)) continue;
      found.push({ key, side: key.startsWith('L') ? 'L' : 'R', number: Number(key.slice(1)), code: cell, change });
    }
  }
  if (found.length) return found;
  return legacyRowLines(row, anchor);
}
