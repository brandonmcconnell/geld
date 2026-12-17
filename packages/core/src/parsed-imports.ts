import { parser as go } from '@lezer/go';
import { parser as javascript } from '@lezer/javascript';
import { parser as php } from '@lezer/php';
import { parser as python } from '@lezer/python';
import { extensionOf } from './file-flow';

const MODULE_STRING = String.raw`(?:"(?:\\[^\n]|[^"\\\n])*"|'(?:\\[^\n]|[^'\\\n])*')`;
const MODULE_GROUP = String.raw`\{(?:${MODULE_STRING}|[^{}'"])*\}`;
const IMPORT_BINDINGS = String.raw`(?:(?:[\w$]+\s*,\s*)?(?:\*\s+as\s+[\w$]+|${MODULE_GROUP})|[\w$]+)`;
const MODULE_STATEMENT = new RegExp(
  String.raw`^[^\S\r\n]*(?:` +
  String.raw`import\b(?:\s+type\b)?\s*(?:${IMPORT_BINDINGS}\s*\bfrom\s*)?${MODULE_STRING}` +
  String.raw`|export\s+(?:type\s+)?(?:\*\s*(?:as\s+[\w$]+\s*)?|${MODULE_GROUP}\s*)\bfrom\s*${MODULE_STRING}` +
  String.raw`|export\s+(?:type\s+)?${MODULE_GROUP}(?!\s*from\b)` +
  String.raw`)(?:\s+(?:with|assert)\s*${MODULE_GROUP})?(?!\s+(?:with|assert)\b)[^\S\r\n]*;?[^\S\r\n]*$`,
  'my',
);

export const SCRIPT_BINDING = /^\s*(?:type\s+)?[$_\p{ID_Start}][$\p{ID_Continue}]*(?:\s+as\s+[$_\p{ID_Start}][$\p{ID_Continue}]*)?\s*,?\s*$/u;

const isModuleScript = (path: string): boolean => /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(path);

const ts = javascript.configure({ dialect: 'ts' });
const tsx = javascript.configure({ dialect: 'ts jsx' });
const jsx = javascript.configure({ dialect: 'jsx' });

function scriptModuleLines(path: string, text: string, partial: boolean): number[] {
  if (!isModuleScript(path) || !/\b(?:import|export)\b/.test(text)) return [];
  const parser = /\.tsx$/i.test(path) ? tsx : /\.[cm]?ts$/i.test(path) ? ts : jsx;
  const declarations = new Set<number>();
  const comments: { start: number; end: number }[] = [];
  const chunks: string[] = [];
  let cursor = 0;
  parser.parse(text).iterate({
    enter(node) {
      if ((node.name === 'ImportDeclaration' || node.name === 'ExportDeclaration') && node.matchContext(['Script'])) {
        const start = text.lastIndexOf('\n', node.from - 1) + 1;
        if (!text.slice(start, node.from).trim()) declarations.add(start);
      }
      if (node.name === 'TemplateString' || node.name === 'JSXElement' || node.name === 'RegExp') return false;
      if (!node.name.endsWith('Comment')) return true;
      comments.push({ start: node.from, end: node.to });
      chunks.push(text.slice(cursor, node.from), text.slice(node.from, node.to).replace(/[^\r\n]/g, ' '));
      cursor = node.to;
      return false;
    },
  });
  chunks.push(text.slice(cursor));
  const code = chunks.join('');
  let comment = 0;
  const lines: number[] = [];
  let previous = 0;
  let line = 0;
  for (const start of declarations) {
    MODULE_STATEMENT.lastIndex = start;
    const match = MODULE_STATEMENT.exec(code);
    if (!match) continue;
    const end = start + match[0].length;
    line += code.slice(previous, start).split('\n').length - 1;
    const matchedLines = match[0].split('\n');
    let position = start;
    for (const [offset, content] of matchedLines.entries()) {
      const next = position + content.length + 1;
      while (comments[comment] && comments[comment]!.end <= position) comment++;
      if ((comments[comment]?.start ?? Infinity) >= next) lines.push(line + offset);
      position = next;
    }
    line += matchedLines.length - 1;
    previous = end;
  }
  // The closing brace of a named import/export list can lie beyond the hunk.
  if (!partial) return lines;
  const brace = code.lastIndexOf('{');
  if (brace < 0 || code.indexOf('}', brace) >= 0) return lines;
  const start = code.lastIndexOf('\n', brace) + 1;
  if (!declarations.has(start)) return lines;
  const opening = /^[ \t]*(?:import|export)[ \t]+(?:type[ \t]+)?\{[ \t]*\r?$/;
  const tail = text.slice(start).split('\n');
  if (!opening.test(tail[0] ?? '') || !opening.test(code.slice(start).split('\n', 1)[0] ?? '')) return lines;
  const first = code.slice(0, start).split('\n').length - 1;
  lines.push(first);
  for (let i = 1; i < tail.length; i++) {
    if (!SCRIPT_BINDING.test(tail[i] ?? '')) break;
    lines.push(first + i);
  }
  return lines;
}

interface ImportGrammar {
  parser: typeof python;
  declaration: string;
  keyword: RegExp;
  fragment: (line: string, hasKeyword: boolean) => boolean;
}

// A fragment only requests full-file context. The grammar decides which lines may fold.
function importList(line: string, binding: RegExp): boolean {
  const names = line.replace(/[,;{)\\]$/, '').split(',');
  return names.every(name => binding.test(name.trim()));
}

const PYTHON: ImportGrammar = {
  parser: python,
  declaration: 'ImportStatement',
  keyword: /^\s*(?:import|from)\b/m,
  fragment: (line, hasKeyword) => /^(?:import|from)\b/.test(line) || (hasKeyword && line === ')') ||
    ((hasKeyword || /[,\\]|\bas\b/.test(line)) && importList(line, /^[\p{ID_Continue}.*]+(?:\s+as\s+[\p{ID_Continue}]+)?$/u)),
};
const GRAMMARS = new Map<string, ImportGrammar>([
  ['.py', PYTHON],
  ['.pyi', PYTHON],
  ['.go', {
    parser: go,
    declaration: 'ImportDecl',
    keyword: /^\s*import\b/m,
    fragment: (line, hasKeyword) => /^(?:import\b|(?:[\p{ID_Continue}.]+\s+)?(?:"[^"]+"|`[^`]+`)\s*;?$)/u.test(line) || (hasKeyword && /^\)\s*;?$/.test(line)),
  }],
  ['.php', {
    parser: php,
    declaration: 'NamespaceUseDeclaration',
    keyword: /^\s*use\b/im,
    fragment: (line, hasKeyword) => /^use\b/i.test(line) || (hasKeyword && /^}\s*;$/.test(line)) ||
      ((hasKeyword || /[,\\]|\bas\b/i.test(line)) && importList(line, /^(?:(?:function|const)\s+)?[\p{ID_Continue}\\]+(?:\s+as\s+[\p{ID_Continue}]+)?$/iu)),
  }],
]);

export function importGrammar(path: string): ImportGrammar | undefined {
  return GRAMMARS.get(extensionOf(path));
}

export function canFoldImports(path: string): boolean {
  return isModuleScript(path) || importGrammar(path) !== undefined;
}

export function moduleStatementLines(path: string, text: string, partial = false, startLine?: number): number[] {
  if (partial && startLine !== 1) return [];
  const grammar = importGrammar(path);
  if (!grammar) return scriptModuleLines(path, text, partial);
  return parsedImportLines(grammar, text);
}

/** The caller supplies a file or its uninterrupted prefix, so a hunk inside a string or trait cannot become a declaration. */
function parsedImportLines(grammar: ImportGrammar, text: string): number[] {
  if (!/\b(?:import|use)\b/i.test(text)) return [];
  const lines: number[] = [];
  let declarationStart = -1;
  let valid = true;
  let stopped = false;
  let line = 0;
  let lineStart = 0;

  grammar.parser.parse(text).iterate({
    enter(node) {
      if (stopped) return false;
      // Lezer reads __halt_compiler() as a call. PHP treats everything after it as payload data.
      if (grammar.parser === php && node.name === 'CallExpression' && /^__halt_compiler\b/i.test(text.slice(node.from, node.from + 16))) stopped = true;
      if (node.type.isError) stopped = true;
      if (stopped) return false;
      if (node.name === grammar.declaration) {
        declarationStart = node.from;
        valid = true;
      } else if (declarationStart >= 0 && node.name.endsWith('Comment')) {
        valid = false;
      }
      return true;
    },
    leave(node) {
      if (node.name !== grammar.declaration || node.from !== declarationStart) return;
      declarationStart = -1;
      if (!valid || stopped) return;
      const start = text.lastIndexOf('\n', node.from - 1) + 1;
      const next = text.indexOf('\n', node.to);
      const suffix = text.slice(node.to, next < 0 ? text.length : next).trim();
      if (text.slice(start, node.from).trim() || (suffix && suffix !== ';')) return;
      line += text.slice(lineStart, start).split('\n').length - 1;
      lineStart = start;
      const length = text.slice(node.from, node.to).split('\n').length;
      for (let offset = 0; offset < length; offset++) lines.push(line + offset);
    },
  });
  return lines;
}
