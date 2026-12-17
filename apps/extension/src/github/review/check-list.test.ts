// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { renderCheckList } from './check-list';
import type { CrawledCheckRun } from './crawler';

function run(name: string, conclusion: string): CrawledCheckRun {
  return { name, status: 'completed', conclusion, sha: 'abc', detailsUrl: `https://github.com/o/r/actions/runs/${name}` };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('renderCheckList', () => {
  it('gives focus back to the check name it was on when the checks change', () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    renderCheckList(slot, [run('lint', 'success'), run('test', 'success')], () => {});
    const link = [...slot.querySelectorAll<HTMLAnchorElement>('a')].find((anchor) => anchor.textContent === 'test');
    link?.focus();
    expect(document.activeElement).toBe(link);
    renderCheckList(slot, [run('lint', 'failure'), run('test', 'success')], () => {});
    const again = document.activeElement;
    expect(again).not.toBe(link);
    expect(again instanceof HTMLAnchorElement && again.textContent === 'test' && slot.contains(again)).toBe(true);
  });
});
