// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { describePage } from './page';

const compare = 'https://github.com/Acme/widgets/compare/';
const url = (range: string) => new URL(compare + range);
const full = 'b'.repeat(40);
function permalink(href: string): void {
  document.body.innerHTML = `<a class="js-permalink-shortcut" href="${href}">Permalink</a>`;
}
afterEach(() => { document.body.innerHTML = ''; });

it.each([`main..${full}`, `main...${full}`, `main...fork:${full}`, full])('reads an explicit head from %s', (range) => {
  permalink(compare + 'acme:aaaaaaa...fork:ccccccc');
  expect(describePage(url(range))).toMatchObject({ diffUrl: compare + range + '.diff', compareHead: full });
  expect(describePage(url(range)).comparePinned).toBeUndefined();
});

it('keys a named comparison by both pinned commits as either branch moves', () => {
  const page = url('main...fork:feature/imports');
  for (const [base, head] of [['aaaaaaa', 'bbbbbbb'], ['aaaaaaa', 'ccccccc'], ['ddddddd', 'ccccccc']]) {
    permalink(compare.toLowerCase() + `acme:${base}...fork:${head}`);
    expect(describePage(page)).toMatchObject({ diffUrl: `${compare}${base}...${head}.diff`, compareHead: head, comparePinned: true });
  }
});

it('uses the same diff URL before and after the permalink arrives for two full commits', () => {
  const base = 'a'.repeat(40);
  const page = url(`owner:${base}..fork:${full}`);
  const pinned = { diffUrl: `${compare}${base}..${full}.diff`, comparePinned: true };
  expect(describePage(page)).toMatchObject(pinned);
  permalink(compare + 'owner:aaaaaaa...fork:bbbbbbb');
  expect(describePage(page)).toMatchObject(pinned);
});

it('keeps two-dot semantics and resolves a hex-named fork branch through the permalink', () => {
  permalink(compare + 'acme:aaaaaaa...fork:bbbbbbb');
  expect(describePage(url('main..fork:deadbeef'))).toMatchObject({ diffUrl: compare + 'aaaaaaa..bbbbbbb.diff', compareHead: 'bbbbbbb' });
});

it('leaves an unresolved head alone without a permalink for this repository', () => {
  const page = url('main...feature/abcdef0');
  expect(describePage(page).compareHead).toBeNull();
  for (const prefix of ['https://elsewhere.test/Acme/widgets/compare/', 'https://github.com/Acme/other/compare/']) {
    permalink(prefix + 'aaaaaaa...bbbbbbb');
    expect(describePage(page)).toMatchObject({ diffUrl: page.href + '.diff', compareHead: null });
  }
});
