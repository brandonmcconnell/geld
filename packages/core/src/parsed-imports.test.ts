import { expect, it } from 'vitest';
import { fullImportFacts, parseImportDiff } from './import-diff';
import { moduleStatementLines } from './parsed-imports';
import { createMatcher } from './matcher';
import { DEFAULT_SETTINGS } from './settings';

it.each([
  ['py', ['import os as system', 'from .client import (', '    Client,', ')', 'sample = """', 'import fake', '"""', 'import sys; run()'], [0, 1, 2, 3]],
  ['pyi', ['import os  # keep this comment', 'from typing import Any'], [1]],
  ['go', ['package client', 'import (', '    "fmt"', '    ioalias "io"', ')', 'const sample = `', 'import "fake"', '`'], [1, 2, 3, 4]],
  ['php', ['<?php', 'namespace App;', 'use App\\{', '    Client,', '    Factory as Make', '};', 'use function App\\make;', 'use const App\\ID;', 'class C {', '    use SomeTrait;', '}', 'require "boot.php";', '$f = function () use ($x) {};', '?>', 'use Fake;'], [2, 3, 4, 5, 6, 7]],
] as const)('finds only standalone import lines in .%s files', (ext, source, expected) => {
  expect(moduleStatementLines('dir/file.' + ext, source.join('\n'))).toEqual(expected);
});

it.each([
  ['x.py', 'from clients import (', '    New,', ')', '    Old,'],
  ['x.go', 'import (', '    "example/new"', ')', '    "example/old"'],
  ['x.php', 'use App\\{', '    NewClient,', '};', '    OldClient,'],
])('folds a middle-only patch in %s after reading the full file', (path, opening, added, closing, removed) => {
  const diff = `diff --git a/${path} b/${path}\nindex 1234567..7654321 100644\n@@ -4 +4 @@\n-${removed}\n+${added}\n`;
  const [file] = parseImportDiff(diff, { includeImportContext: true });
  expect(file?.importLines).toBeUndefined();
  expect(file?.needsImportContext).toBe(true);
  const prefix = path.endsWith('.php') ? '<?php' : path.endsWith('.go') ? 'package example' : '';
  const facts = fullImportFacts(file!, [prefix, '', opening, added, closing].join('\n'));
  expect(facts.importLines).toEqual({ added: [4], removed: [4] });
  const matcher = createMatcher({ ...DEFAULT_SETTINGS, hideImportLines: true, categories: { trivial: true } });
  expect(matcher.categorizeFile(facts)?.id).toBe('trivial');
});

it('keeps a partial PHP trait and Python docstring visible when their opening lines are missing', () => {
  expect(moduleStatementLines('x.php', 'use Client;', true, 100)).toEqual([]);
  expect(moduleStatementLines('x.py', 'import fake', true, 100)).toEqual([]);
});

it('keeps the two languages of a rename separate for both patch and whole-file folding', () => {
  for (const line of [1, 8]) {
    const diff = `diff --git a/capture.sh b/capture.py
similarity index 80%
rename from capture.sh
rename to capture.py
index 1234567..7654321 100644
@@ -${line} +${line} @@
-import capture.png
+import capture
`;
    const file = parseImportDiff(diff, { includeImportContext: true })[0]!;
    const facts = fullImportFacts(file, '\n'.repeat(line - 1) + 'import capture\n');
    expect(facts.importLines).toEqual({ added: [line], removed: [] });
    expect(facts.importChange).toBeUndefined();
  }
});

it('keeps PHP compiler payload data and unknown Python slices visible', () => {
  expect(moduleStatementLines('x.php', '<?php\n// __halt_compiler()\nuse Client;\n__HALT_COMPILER();\nuse Payload;')).toEqual([2]);
  expect(moduleStatementLines('x.py', 'import fake', true)).toEqual([]);
});

it.each([['x.php', 'return true;'], ['x.php', '}'], ['x.py', 'return client()'], ['x.py', ')'], ['x.py', 'pass'], ['x.py', 'self.value'], ['x.php', 'break;'], ['x.php', '};'], ['x.go', ')']])('skips full-file reads for %s executable edits', (path, text) => {
  const [file] = parseImportDiff(`diff --git a/${path} b/${path}\nindex 1234567..7654321 100644\n@@ -9,0 +10 @@\n+${text}\n`);
  expect(file?.needsImportContext).toBeUndefined();
});

it.each([['x.js', 'const text = `', '`;'], ['x.ts', '/*', '*/']])('requires the verified prefix for import-shaped text in %s', (path, open, close) => {
  const patch = `diff --git a/${path} b/${path}\nindex 1234567..7654321 100644\n@@ -4 +4 @@\n-import './old'\n+import './new'\n`;
  const file = parseImportDiff(patch, { includeImportContext: true })[0]!;
  expect(file.needsImportContext).toBe(true);
  expect(file.importChange).toBeUndefined();
  expect(file.importLines).toBeUndefined();
  const source = [open, '', '', "import './new'", close].join('\n');
  expect(fullImportFacts(file, source).importChange).toBeUndefined();
  expect(fullImportFacts(file, source).importLines).toBeUndefined();
  expect(fullImportFacts(file, "\n\n\nimport './new'").importChange).toBe('only');
});

it('leaves inline and multiline comments in named imports to the comment setting', () => {
  const source = ['import {', '  A, // explanation', '  /* start', '', '   * end */ B,', '  C,', "} from './file';"];
  expect(moduleStatementLines('x.js', source.join('\n'))).toEqual([0, 5, 6]);
  const [file] = parseImportDiff("diff --git a/x.ts b/x.ts\n@@ -1,3 +1,3 @@\n import {\n-  // old\n+  // new\n } from './file';");
  expect(file?.importChange).toBeUndefined();
  expect(file?.importLines).toBeUndefined();
  expect(file?.commentLines).toEqual({ added: [2], removed: [2] });
});

it.each(['js', 'mjs', 'cjs'])('keeps import-shaped JSX text in .%s visible', ext => {
  const source = ["import './setup';", 'export const A = () => (', '  <pre>', "    import x from 'y'", '  </pre>', ');'];
  expect(moduleStatementLines('a.' + ext, source.join('\n'))).toEqual([0]);
});

it('keeps import-shaped template text after a regex containing backticks visible', () => {
  const source = ['const fence = /^```(\\w+)?/;', 'const sample = `', "import x from 'y';", '`;', "import './real';"];
  expect(moduleStatementLines('a.ts', source.join('\n'))).toEqual([4]);
});

it('keeps template text following a regex containing a backtick visible', () => {
  const source = ["import './setup';", 'if (enabled) /`/.test(value);', 'const sample = `', "import x from 'y';", '`;'];
  expect(moduleStatementLines('a.ts', source.join('\n'))).toEqual([0]);
});

it.each([
  ['ts', [' doThing(a);', '+', '+doThing(b);']],
  ['ts', ['+if (a) {', '+}']],
  ['ts', [' const names = [', '+  beta,', ' ];']],
  ['py', [' names = [', '+    beta,', ' ]']],
  ['go', [' names := []string{', '+    "beta",', ' }']],
])('skips raw reads for non-import hunks in %s', (ext, body) => {
  const path = 'a.' + ext;
  const patch = ['diff --git a/' + path + ' b/' + path, 'index 1234567..7654321 100644', '@@ -30,2 +30,3 @@', ...body];
  expect(parseImportDiff(patch.join('\n'))[0]?.needsImportContext).toBeUndefined();
});

it('returns edit text only when the diff page requests import context', () => {
  const patch = "diff --git a/a.ts b/a.ts\nindex 1234567..7654321 100644\n@@ -8 +8 @@\n-  Old,\n+  New,";
  const file = parseImportDiff(patch)[0];
  expect(file?.needsImportContext).toBe(true);
  expect(file?.importContext).toBeUndefined();
  expect(parseImportDiff(patch, { includeImportContext: true })[0]?.importContext?.edits).toEqual([{ line: 8, added: 1, removed: ['  Old,'] }]);
});

it.each(["const x = n++ / `\nimport fake from 'data';\n`;", "const x = n++ / /*\nimport fake from 'data';\n*/ 42;"])('keeps import-shaped text after postfix division visible', source => {
  expect(moduleStatementLines('a.js', source)).toEqual([]);
});

it.each([
  ['ts', [' Stable, // keep this explanation', ' // another binding', '- Old,', '+ New,', ' Last,'], ['import {', ' Stable, // keep this explanation', ' // another binding', ' New,', ' Last,', "} from './items';"]],
  ['go', ['   "fmt"', '-  "example/old"', '+  "example/new"', ' )', ' ', ' func run() {}'], ['import (', '  "fmt"', '  "example/new"', ')', '', 'func run() {}']],
] as const)('verifies a clipped import with ordinary context in %s', (ext, body, lines) => {
  const path = 'items.' + ext;
  const patch = ['diff --git a/' + path + ' b/' + path, 'index 1234567..7654321 100644', '@@ -3,5 +3,5 @@', ...body].join('\n');
  const file = parseImportDiff(patch, { includeImportContext: true })[0]!;
  expect(file.needsImportContext).toBe(true);
  expect(fullImportFacts(file, [ext === 'go' ? 'package example' : '', ...lines].join('\n')).importChange).toBe('only');
});

it.each([
  ['#!/usr/bin/env node', "import './cli';"],
  ['const half = width / 2;', 'export { half };'],
  ['const half = (a + b) / 2;', 'export { half };'],
  ['const ratio = a / b / c;', 'export { ratio };'],
  ['const match = /[/\x60]/.test(text);', 'export { match };'],
])('recognizes the declaration after %s', (line, declaration) => {
  expect(moduleStatementLines('cli.js', [line, declaration].join('\n'))).toEqual([1]);
});

it('keeps template text visible after division by a template in TypeScript', () => {
  const source = ["import './setup';", 'const x = size! / `first/path', "import fake from 'data';", '`;'];
  expect(moduleStatementLines('x.ts', source.join('\n'))).toEqual([0]);
});

it.each([
  ['js', "if (!/^['\"]/.test(a)) run();"],
  ['ts', 'a! / 2; // half / done'],
])('continues to the next declaration after %s code containing slashes', (ext, statement) => {
  expect(moduleStatementLines('x.' + ext, statement + '\nexport { a };')).toEqual([1]);
});

it.each([
  'label: {} /`/.test(a);\nconst sample = `',
  'const ratio = function () {} / `first/path',
])('keeps template contents visible after %s', prefix => {
  const source = [...prefix.split('\n'), "import './example';", '`;', "import './real';"];
  expect(moduleStatementLines('x.js', source.join('\n'))).toEqual([source.length - 1]);
});
