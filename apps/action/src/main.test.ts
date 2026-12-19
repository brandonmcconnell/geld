import { afterEach, describe, expect, it, vi } from 'vitest';
import { extraBots } from './main';

afterEach(() => vi.restoreAllMocks());

describe('the deprecated extra-bots input', () => {
  it('still reads bare logins and login: check entries, with a deprecation warning', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(extraBots('my-reviewer[bot], other[bot]: Internal review')).toEqual({ logins: ['my-reviewer[bot]'], checks: [{ label: 'other[bot]', check: 'Internal review' }] });
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^::warning title=extra-bots is deprecated::.*customBots/));
  });

  it('leaves a bot the repository declares under customBots to the config', () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const declared = [{ login: 'My-Reviewer[bot]', checks: ['Internal review'], triggers: [] }];
    expect(extraBots('my-reviewer[bot], my-reviewer[bot]: Other check, other[bot]', declared)).toEqual({ logins: ['other[bot]'], checks: [] });
  });

  it('says nothing when the input is unset', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(extraBots('')).toEqual({ logins: [], checks: [] });
    expect(log).not.toHaveBeenCalled();
  });
});
