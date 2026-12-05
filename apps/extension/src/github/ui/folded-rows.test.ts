// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { applyFoldedRows, renderedImportLines } from './folded-rows';

it('switches between mixed folding and the comment-only control on the same row', () => {
  const root = document.createElement('div');
  root.innerHTML = `<table><tbody>
    <tr><td id="diff-fileR1">1</td><td>// comment</td></tr>
    <tr><td id="diff-fileR2">2</td><td>import 'lib';</td></tr>
  </tbody></table>`;
  const rows = [...root.querySelectorAll('tr')];
  const comments = { added: [1], removed: [] };
  const imports = { added: [2], removed: [] };
  const shown = new Set<string>();
  const labels = () => [...root.querySelectorAll('.geld-line-note__text')].map(node => node.textContent);
  applyFoldedRows(root, 'diff-file', { comments, imports }, shown);
  expect(labels()).toEqual(['2 lines hidden']);
  applyFoldedRows(root, 'diff-file', { comments }, shown);
  expect(labels()).toEqual(['1 comment-only line hidden']);
  expect(rows.map(row => row.getAttribute('data-geld-line'))).toEqual(['hidden', null]);
  applyFoldedRows(root, 'diff-file', { comments, imports }, shown);
  expect(labels()).toEqual(['2 lines hidden']);
  root.querySelector('button')!.click();
  expect(rows.map(row => row.getAttribute('data-geld-line'))).toEqual(['shown', 'shown']);
});

it('folds imports in the rendered prefix and keeps later hunks open until verified', () => {
  const root = document.createElement('div');
  const table = document.createElement('table');
  root.append(table);
  function line(left: number | null, right: number, text: string) {
    const row = table.insertRow();
    for (const number of [left, right]) {
      const cell = row.insertCell();
      cell.className = 'diff-line-number';
      cell.textContent = number === null ? '' : String(number);
    }
    const code = row.insertCell();
    code.className = 'diff-text-cell';
    code.innerHTML = '<code class="diff-text"><span class="diff-text-inner"></span></code>';
    if (left === null) code.firstElementChild?.classList.add('addition');
    const inner = code.querySelector('.diff-text-inner');
    if (inner) inner.textContent = text;
    return row;
  }
  line(1, 1, 'import {');
  line(2, 2, '  resolve,');
  const first = line(null, 3, '  parse,');
  line(3, 4, '  type Provider,');
  line(13, 14, 'import {');
  const second = line(null, 15, '  search,');
  line(14, 16, "} from './providers';");
  const code = line(null, 92, '  options: Options & { exact?: true } = {},');
  const imports = renderedImportLines(root, 'diff-file', 'resolver.ts');
  expect(imports).toEqual({ added: [3], removed: [] });
  applyFoldedRows(root, 'diff-file', { imports }, new Set());
  expect(first.getAttribute('data-geld-line')).toBe('hidden');
  expect(second.hasAttribute('data-geld-line')).toBe(false);
  expect(code.hasAttribute('data-geld-line')).toBe(false);
  root.querySelector('button')?.click();
  expect(first.getAttribute('data-geld-line')).toBe('shown');
});

it('reads GitHub’s data attributes for old and new lines in a unified diff', () => {
  const root = document.createElement('div');
  root.innerHTML = '<table><tbody></tbody></table>';
  const table = root.querySelector('table')!;
  function row(left: number, right: number, type: 'context' | 'addition' | 'deletion', text: string) {
    const side = type === 'deletion' ? 'left' : 'right';
    const key = `b:${right}-l:${left}-r:${right}`;
    const anchor = side === 'left' ? `diff-fileL${left}` : `diff-fileR${right}`;
    const tr = table.insertRow();
    tr.innerHTML = `<td data-diff-cell="line-number" data-diff-line-key="${key}"></td>
      <td data-diff-cell="text" data-diff-side="${side}" data-line-anchor="${anchor}" data-diff-line-key="${key}">
        <code data-diff-type="${type}"><span data-diff-text-marker="true"></span><div data-diff-text-inner="true"><span></span></div></code>
      </td>`;
    tr.querySelector('[data-diff-text-inner] span')!.textContent = text;
    return tr;
  }
  row(1, 1, 'context', 'import {');
  const removed = row(2, 1, 'deletion', '  oldName,');
  const added = row(2, 2, 'addition', '  newName,');
  row(3, 3, 'context', '  anotherName,');
  const substantive = row(90, 92, 'addition', 'export const size = 2;');
  const imports = renderedImportLines(root, 'diff-file', 'example.ts');
  expect(imports).toEqual({ added: [2], removed: [2] });
  applyFoldedRows(root, 'diff-file', { imports }, new Set());
  expect([removed, added, substantive].map(tr => tr.getAttribute('data-geld-line'))).toEqual(['hidden', 'hidden', null]);
});

it('counts both sides of a modified import in a mixed split-view hunk', () => {
  const root = document.createElement('div');
  root.innerHTML = `<table><tbody>
    <tr><td data-diff-cell="hunk">@@</td></tr>
    <tr><td data-diff-line-key="b:1-l:1-r:1" data-diff-side="left"><code data-diff-type="deletion"><span data-diff-text-inner>import 'a';</span></code></td>
        <td data-diff-line-key="b:1-l:1-r:1" data-diff-side="right"><code data-diff-type="addition"><span data-diff-text-inner>import 'b';</span></code></td></tr>
    <tr><td data-diff-line-key="b:2-l:1-r:2" data-diff-side="right"><code data-diff-type="addition"><span data-diff-text-inner>run();</span></code></td></tr>
  </tbody></table>`;
  applyFoldedRows(root, 'diff-file', { imports: { added: [1], removed: [1] } }, new Set());
  expect(root.querySelector('.geld-line-note__text')?.textContent).toBe('2 import/export lines hidden');
});

it('replaces adjacent import-only hunks with one note before the next expander', () => {
  const root = document.createElement('div');
  const table = root.appendChild(document.createElement('table'));
  function header() {
    const row = table.insertRow();
    row.innerHTML = '<td data-diff-cell="hunk" colspan="3"><button>Expand lines</button></td>';
    return row;
  }
  function line(n: number, text: string, changed = false) {
    const row = table.insertRow();
    row.innerHTML = `<td data-diff-line-key="b:${n}-l:${n}-r:${n}" data-diff-side="right">
      <code data-diff-type="${changed ? 'addition' : 'context'}"><span data-diff-text-inner></span></code></td>`;
    row.querySelector('span')!.textContent = text;
    return row;
  }
  const first = header();
  first.cells[0]!.setAttribute('data-line-anchor', 'diff-fileR3');
  line(1, 'import {');
  line(3, '  first,', true);
  header();
  line(14, 'import {');
  line(17, '  second,', true);
  line(18, "} from './lib';");
  const next = header();
  line(89, 'function example() {');
  line(92, '  return 2;', true);
  const last = header();
  line(99, "export * from './api';", true);
  const opened = new Set<string>();
  const facts = { imports: { added: [3, 17, 99], removed: [] } };
  const apply = () => applyFoldedRows(root, 'diff-file', facts, opened);
  const visible = () => [...table.rows].filter(row => row.getAttribute('data-geld-line') !== 'hidden');
  apply();
  apply();
  const note = visible()[0]!;
  expect(note.textContent).toBe('2 import lines hiddenShow');
  expect(note.cells[0]?.colSpan).toBe(3);
  expect(visible()[1]).toBe(next);
  expect(last.previousElementSibling?.textContent).toBe('1 export line hiddenShow');
  note.querySelector('button')!.click();
  apply();
  expect(visible()[0]).toBe(first);
  expect(visible()).toContain(next);
  expect(visible()).not.toContain(last);
  // A thread inserted between the context lines keeps the expander and discussion visible.
  const thread = table.insertRow(last.rowIndex + 1);
  thread.insertCell().innerHTML = '<blockquote>@@ -1,2 +1,3 @@</blockquote><button aria-label="Expand discussion"></button>';
  apply();
  expect(visible()).toContain(thread);
  expect(visible()).toContain(last);
  applyFoldedRows(root, 'diff-file', {}, opened);
  expect(root.querySelector('[data-geld-line], [data-geld-line-note]')).toBeNull();
});

it('opens a linked import or its hidden context and leaves the other hunk folded', () => {
  const root = document.createElement('div');
  root.innerHTML = '<table><tbody></tbody></table>';
  const table = root.querySelector('table')!;
  const add = (n: number, type: string) => {
    const row = table.insertRow();
    row.innerHTML = `<td data-diff-line-key="b:${n}-l:${n}-r:${n}" data-diff-side="right"><code data-diff-type="${type}"><span data-diff-text-inner>import "x";</span></code></td>`;
    return row;
  };
  const first = add(1, 'addition');
  add(2, 'addition');
  table.insertRow().insertCell().setAttribute('data-diff-cell', 'hunk');
  const context = add(9, 'context');
  const last = add(10, 'addition');
  const opened = new Set<string>();
  const apply = () => applyFoldedRows(root, 'diff-abc', { imports: { added: [1, 10], removed: [] } }, opened);
  try {
    window.location.hash = 'diff-abcR9-R10';
    apply();
    expect([context, last, first].map(row => row.getAttribute('data-geld-line'))).toEqual(['shown', 'shown', 'hidden']);
    window.location.hash = 'diff-abcR1';
    apply();
    expect(first.getAttribute('data-geld-line')).toBe('shown');
  } finally {
    window.location.hash = '';
  }
});
