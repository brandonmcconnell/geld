import { commentSyntaxFor } from './comment-lines';
import { MAX_FOLDABLE_LINES, parseUnifiedDiff, type FileStats, type HunkSide, type ImportEdit } from './diff-parse';
import { SCRIPT_BINDING, canFoldImports, importGrammar, moduleStatementLines } from './parsed-imports';

function hasBindingFragment(path: string, sides: HunkSide[], known: number[]): boolean {
  if (!canFoldImports(path)) return false;
  const folded = new Set(known);
  const grammar = importGrammar(path);
  const keyword = grammar?.keyword ?? /^\s*(?:import\b\s*(?=[\w$*{'"])|export\s+(?:type\s+)?[{*]|}\s*from\b)/;
  const binding = (line: string, hasKeyword: boolean) => grammar?.fragment(line, hasKeyword) ?? SCRIPT_BINDING.test(line);
  return sides.some(side => {
    if (!side.changed.size) return false;
    const lines = side.lines.map(line => line.trim());
    const hasKeyword = lines.some(line => keyword.test(line));
    const end = lines.findIndex(line => /^[})]\s*;?$/.test(line) && binding(line, true));
    const list = end < 0 ? lines : lines.slice(0, end);
    const listOnly = !hasKeyword && list.every(line => {
      const member = grammar ? line : line.replace(/\s*\/\/.*$/, '').trimEnd();
      return !member || binding(member, true);
    });
    return [...side.changed].some(offset => {
      const line = lines[offset] ?? '';
      return !folded.has(side.start + offset) && (hasKeyword || (listOnly && offset < list.length)) &&
        (keyword.test(line) || (/[$"'`\p{ID_Continue}]/u.test(line) && binding(line, hasKeyword)));
    });
  });
}

function importEdits(old: HunkSide, next: HunkSide): ImportEdit[] {
  let left = 0;
  let right = 0;
  const edits: ImportEdit[] = [];
  while (left < old.lines.length || right < next.lines.length) {
    const start = right;
    const removed: string[] = [];
    while (old.changed.has(left)) removed.push(old.lines[left++] ?? '');
    while (next.changed.has(right)) right++;
    if (removed.length || right > start) edits.push({ line: next.start + start, added: right - start, removed });
    left++;
    right++;
  }
  return edits;
}

/** Rebuild the before image from the verified head blob and the patch's edits. */
export function fullImportFacts(file: FileStats, text: string): FileStats {
  if (!file.importContext) return file;
  const after = text.split('\n');
  const before: string[] = [];
  const oldChanges: number[] = [];
  const newChanges: number[] = [];
  let cursor = 0;
  for (const edit of file.importContext.edits) {
    const at = edit.line - 1;
    if (at < cursor || at + edit.added > after.length) return file;
    if (file.deletions > 0) {
      for (let line = cursor; line < at; line++) before.push(after[line] ?? '');
    }
    cursor = at;
    for (const removed of edit.removed) {
      before.push(removed);
      oldChanges.push(before.length);
    }
    for (let i = 0; i < edit.added; i++) newChanges.push(++cursor);
  }
  const changed = (path: string, source: string, numbers: number[]) => {
    const modules = new Set(moduleStatementLines(path, source));
    return numbers.filter((line) => modules.has(line - 1));
  };
  const added = newChanges.length ? changed(file.path, text, newChanges) : [];
  const removed = oldChanges.length ? changed(file.importContext.oldPath ?? file.path, before.concat(after.slice(cursor)).join('\n'), oldChanges) : [];
  const { importChange, importLines, importContext, needsImportContext, ...rest } = file;
  return withImportLines(rest, added, removed, file.commentLines?.added ?? [], file.commentLines?.removed ?? [], importContext.oldPath);
}

function withImportLines(file: FileStats, added: number[], removed: number[], commentsAdded: readonly number[], commentsRemoved: readonly number[], oldPath?: string): FileStats {
  const count = added.length + removed.length;
  if (!count) return file;
  const result = count <= MAX_FOLDABLE_LINES ? { ...file, importLines: { added, removed } } : file;
  if (count === file.additions + file.deletions) return { ...result, importChange: 'only' };
  if (oldPath && oldPath !== file.path && commentSyntaxFor(oldPath) !== commentSyntaxFor(file.path)) commentsRemoved = [];
  if (new Set([...added, ...commentsAdded]).size === file.additions && new Set([...removed, ...commentsRemoved]).size === file.deletions) {
    return { ...result, importChange: 'with-comments' };
  }
  return result;
}

function changedModuleLines(path: string, hunks: readonly HunkSide[]): number[] {
  return hunks.flatMap(({ start, lines, changed }) =>
    changed.size === 0 ? [] : moduleStatementLines(path, lines.join('\n'), true, start).filter((offset) => changed.has(offset)).map((offset) => start + offset),
  );
}

export function parseImportDiff(text: string, { includeImportContext = false } = {}): readonly FileStats[] {
  return parseUnifiedDiff(text, {
    supports: canFoldImports,
    classify(file, oldPath, old, next, blob, commentsAdded, commentsRemoved) {
      const added = changedModuleLines(file.path, next);
      const removed = changedModuleLines(oldPath, old);
      const facts = withImportLines(file, added, removed, commentsAdded, commentsRemoved, oldPath);
      if (!blob || file.status === 'added' || file.status === 'deleted' || facts.importChange === 'only' ||
          file.additions + file.deletions > MAX_FOLDABLE_LINES ||
          !(hasBindingFragment(oldPath, old, removed) || hasBindingFragment(file.path, next, added))) return facts;
      if (!includeImportContext) return { ...facts, needsImportContext: true };
      const edits = old.flatMap((side, i) => next[i] ? importEdits(side, next[i]) : []);
      return { ...facts, needsImportContext: true, importContext: { blob, edits, ...(file.path !== oldPath && { oldPath }) } };
    },
  });
}
