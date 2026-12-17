import { parseUnifiedDiff } from './diff-parse';
import { fullImportFacts, parseImportDiff } from './import-diff';
import { createMatcher } from './matcher';
import { DEFAULT_SETTINGS } from './settings';

const SAMPLE = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
 export {};
@@ -10,2 +11,2 @@
-old
+new
diff --git a/src/a.test.ts b/src/a.test.ts
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/src/a.test.ts
@@ -0,0 +1,2 @@
+it('works', () => {});
+-- not a header, a real added line starting with dashes
diff --git a/docs/old.md b/docs/new.md
similarity index 100%
rename from docs/old.md
rename to docs/new.md
diff --git a/img.png b/img.png
new file mode 100644
index 0000000..4444444
Binary files /dev/null and b/img.png differ
diff --git "a/with space.ts" "b/with space.ts"
deleted file mode 100644
index 5555555..0000000
--- "a/with space.ts"
+++ /dev/null
@@ -1,2 +0,0 @@
-gone
-gone too
diff --git a/scripts/run.sh b/scripts/run.sh
old mode 100644
new mode 100755
diff --git a/src/indent.ts b/src/indent.ts
index 6666666..7777777 100644
--- a/src/indent.ts
+++ b/src/indent.ts
@@ -1,3 +1,3 @@
 function f() {
-  return 1;
+    return 1;
 }
@@ -8,2 +8,2 @@
-const x = [1, 2];
+const x = [1,2];
`;

describe('import and export changes', () => {
  const files = parseImportDiff(`diff --git a/src/mixed.tsx b/src/mixed.tsx
@@ -1,4 +1,9 @@
 import type {
-  OldType,
+  NewType,
 } from './types';
-export { old } from './old';
+import './effects';
+export { replacement };
+export * as shared from './shared';
+export type { Model } from './models';
+export const value = 42;
+void import('./lazy');
diff --git a/src/barrel.ts b/src/barrel.ts
@@ -1 +1 @@
-export * from './old'
+export * from './new'
diff --git a/src/notes.ts b/src/notes.ts
@@ -1,0 +1,4 @@
+import data from './data.json'
+  with { type: 'json' };
+
+// Follow the type definitions.
`);

  it('recovers changes in the middle of a list on each side, even when an earlier edit shifts it', () => {
    const [file] = parseImportDiff(`diff --git a/library.ts b/library.ts
index 1234567..7654321 100644
@@ -1,1 +0,0 @@
-// old heading
@@ -6,2 +5,3 @@
-  Old,
+  First,
+  Second,
   Unchanged,
`, { includeImportContext: true });
    if (!file) throw new Error('missing file');
    expect(file.importLines).toBeUndefined();
    const head = ["export type {", '  A,', '  B,', '  C,', '  First,', '  Second,', '  Unchanged,', "} from './types'"].join('\n');
    const facts = fullImportFacts(file, head);
    expect(facts.importLines).toEqual({ added: [5, 6], removed: [6] });
    expect(facts.importChange).toBe('with-comments');
    expect(fullImportFacts(file, head.replace('export type {', 'const record = {')).importChange).toBeUndefined();
  });

  it('maps only changed lines in complete statements, using context from each side', () => {
    expect(files[0]?.importLines).toEqual({ added: [2, 4, 5, 6, 7], removed: [2, 4] });
    expect(files[0]?.importChange).toBeUndefined();
    expect(files[0]?.removedImports).toEqual(['./old']);
    expect(files[2]?.importLines).toEqual({ added: [1, 2], removed: [] });
  });

  it('uses Trivial changes when the active line folds cover every change', () => {
    const settings = { ...DEFAULT_SETTINGS, hideImportLines: true, categories: { trivial: true } };
    const categories = (options: typeof settings) => files.map((file) => createMatcher(options).categorizeFile(file)?.id);
    expect(categories(settings)).toEqual([undefined, 'trivial', undefined]);
    expect(categories({ ...settings, hideCommentLines: true })).toEqual([undefined, 'trivial', 'trivial']);
    expect(categories({ ...settings, hideImportLines: false })).toEqual([undefined, undefined, undefined]);
    expect(categories({ ...settings, categories: { trivial: false } })).toEqual([undefined, undefined, undefined]);
  });

  it('keeps dynamic or inline code, JSX text, comments and templates outside import folds', () => {
    const [file] = parseImportDiff(`diff --git a/src/code.tsx b/src/code.tsx
@@ -0,0 +1,14 @@
+import './one'; handleChange();
+import './two'; // side effect
+const snippet = \`
+export * from './snippet';
+\`;
+/*
+import './example';
+*/
+const view = <pre>
+import './jsx-text';
+</pre>;
+const library = require('./library');
+export default () => import('./dynamic');
+export const count = 1;
`);
    expect(file?.importLines).toBeUndefined();
    expect(file?.importChange).toBeUndefined();
  });
});

describe('parseUnifiedDiff', () => {
  const files = parseUnifiedDiff(SAMPLE);

  it('finds every file including renames and binaries', () => {
    expect(files.map((file) => file.path)).toEqual([
      'src/a.ts',
      'src/a.test.ts',
      'docs/new.md',
      'img.png',
      'with space.ts',
      'scripts/run.sh',
      'src/indent.ts',
    ]);
  });

  it('counts additions and deletions across multiple hunks', () => {
    expect(files[0]).toMatchObject({ path: 'src/a.ts', additions: 3, deletions: 2, status: 'modified' });
  });

  it('does not mistake in-hunk lines for file headers', () => {
    expect(files[1]).toEqual({ path: 'src/a.test.ts', additions: 2, deletions: 0, status: 'added' });
  });

  it('reports zero lines for pure renames and binary files, and says which kind they are', () => {
    expect(files[2]).toEqual({ path: 'docs/new.md', additions: 0, deletions: 0, status: 'renamed', kinds: ['renames'] });
    expect(files[3]).toEqual({ path: 'img.png', additions: 0, deletions: 0, status: 'added', kinds: ['binary'] });
  });

  it('handles quoted paths and deletions', () => {
    expect(files[4]).toEqual({ path: 'with space.ts', additions: 0, deletions: 2, status: 'deleted', kinds: ['deleted'] });
  });

  it('spots mode-only and whitespace-only changes', () => {
    expect(files[5]).toEqual({ path: 'scripts/run.sh', additions: 0, deletions: 0, status: 'modified', kinds: ['modes'] });
    expect(files[6]).toEqual({ path: 'src/indent.ts', additions: 2, deletions: 2, status: 'modified', kinds: ['whitespace'], ignoringWhitespace: { additions: 0, deletions: 0 } });
  });

  it('counts each file as `git diff -w` would, beside the raw counts, only when they differ', () => {
    // A block moved into a new wrapper: re-indented lines are no change with whitespace ignored, the wrapper is.
    const diff = [
      'diff --git a/src/config.ts b/src/config.ts',
      'index 1111111..2222222 100644',
      '--- a/src/config.ts',
      '+++ b/src/config.ts',
      '@@ -1,6 +1,8 @@',
      ' export default {',
      '-  projects: [',
      '-    { name: "a" },',
      '-  ],',
      '+  projects: run',
      '+    ? [',
      '+        { name: "a" },',
      '+      ]',
      '+    : [],',
      ' };',
      '@@ -20,2 +22,2 @@',
      '-const x = 1;',
      '+const x = 2;',
      'diff --git a/src/plain.ts b/src/plain.ts',
      'index 3333333..4444444 100644',
      '--- a/src/plain.ts',
      '+++ b/src/plain.ts',
      '@@ -1,2 +1,2 @@',
      '-old',
      '+new',
      '',
    ].join('\n');
    const [config, plain] = parseUnifiedDiff(diff);
    expect(config).toMatchObject({ additions: 6, deletions: 4, ignoringWhitespace: { additions: 5, deletions: 3 } });
    expect(plain?.ignoringWhitespace).toBeUndefined();
  });

  it('leaves ordinary edits without kinds', () => {
    expect(files[0]?.kinds).toBeUndefined();
    expect(files[1]?.kinds).toBeUndefined();
  });

  it('returns an empty list for empty input', () => {
    expect(parseUnifiedDiff('')).toEqual([]);
  });
});

describe('parseUnifiedDiff removedImports', () => {
  it('reads the imports a surviving file dropped and every import of a deleted one', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1111111..2222222 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,3 +1,2 @@',
      " import { c } from './c';",
      "-import { b } from './b';",
      '-const x = 1;',
      '+const x = 2;',
      'diff --git a/src/gone.ts b/src/gone.ts',
      'deleted file mode 100644',
      'index 3333333..0000000',
      '--- a/src/gone.ts',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
      "-import { a } from './a';",
      "-export * from './c';",
      'diff --git a/README.md b/README.md',
      'index 4444444..5555555 100644',
      '--- a/README.md',
      '+++ b/README.md',
      '@@ -1 +1 @@',
      "-import x from './nope'",
      '+text',
    ].join('\n');
    const files = parseUnifiedDiff(diff);
    expect(files.find((file) => file.path === 'src/a.ts')?.removedImports).toEqual(['./b']);
    expect(files.find((file) => file.path === 'src/gone.ts')?.removedImports).toEqual(['./a', './c']);
    expect(files.find((file) => file.path === 'README.md')?.removedImports).toBeUndefined();
  });

  it('reads a removed line with the context around it, so a line inside a kept comment is no import', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1111111..2222222 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,5 +1,4 @@',
      ' /*',
      "-import './b';",
      ' */',
      "-import { c } from './c';",
      "+import { c } from './c.js';",
      " import { d } from './d';",
    ].join('\n');
    expect(parseUnifiedDiff(diff)[0]?.removedImports).toEqual(['./c']);
  });

  it('reads each hunk on its own, so a comment one hunk opens does not hide a removed import in the next', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1111111..2222222 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,2 +1,1 @@',
      ' /*',
      '- * old note',
      '@@ -40,2 +39,1 @@',
      ' const x = 1;',
      "-import { b } from './b';",
    ].join('\n');
    expect(parseUnifiedDiff(diff)[0]?.removedImports).toEqual(['./b']);
  });
});
