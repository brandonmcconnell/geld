import { describe, expect, it } from 'vitest';
import logomark from '../../../../../assets/brand/geld-logomark.svg?raw';
import logomarkWhite from '../../../../../assets/brand/geld-logomark-white.svg?raw';
import { DIGEST_EMBLEMS, darkEmblemPath, emblemFit } from './brand';

const whole = (n: number): boolean => Math.abs(n - Math.round(n)) < 1e-9;
const pathOf = (svg: string): string => /<path d="([^"]+)"/.exec(svg)?.[1] ?? '';

describe('digest emblems', () => {
  it('draws every edge on whole units inside its viewBox', () => {
    for (const art of DIGEST_EMBLEMS) {
      expect(art.width).toBeGreaterThan(0);
      const numbers = pathOf(art.svg).match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
      expect(numbers.length).toBeGreaterThan(20);
      for (const n of numbers) {
        expect(Number.isInteger(n)).toBe(true);
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThanOrEqual(Math.max(art.width, art.height));
      }
    }
  });

  it('is the logomark itself at 1.5x', () => {
    const art = DIGEST_EMBLEMS.find((candidate) => candidate.ratio === 1.5);
    expect(art && pathOf(art.svg)).toBe(pathOf(logomark));
  });
});

describe('emblemFit', () => {
  it('shows each drawing at its own ratio, one device pixel per unit, near 18px', () => {
    for (const art of DIGEST_EMBLEMS) {
      const fit = emblemFit(art.ratio);
      expect(fit.art).toBe(art);
      expect(fit.width).toBeCloseTo(art.width / art.ratio, 9);
      expect(fit.height).toBeCloseTo(art.height / art.ratio, 9);
      expect(Math.abs(fit.height - 18)).toBeLessThanOrEqual(1.4);
    }
  });

  it('keeps any ratio sharp and on whole device pixels, as near centred as that allows', () => {
    for (let ratio = 0.9; ratio <= 4.3; ratio += 0.05) {
      const fit = emblemFit(ratio);
      expect(whole(fit.width * ratio) && whole(fit.height * ratio)).toBe(true);
      expect(whole(fit.left * ratio) && whole(fit.top * ratio)).toBe(true);
      expect(Math.abs(fit.left + fit.width / 2 - 8)).toBeLessThanOrEqual(0.5 / ratio + 1e-9);
      expect(Math.abs(fit.top + fit.height / 2 - 8)).toBeLessThanOrEqual(0.5 / ratio + 1e-9);
      expect(Math.abs(fit.height - 18)).toBeLessThanOrEqual(2.5);
    }
  });

  it('centres the 18px drawing exactly at 1x', () => {
    expect(emblemFit(1)).toMatchObject({ width: 18, height: 18, left: -1, top: -1 });
  });

  it('scales the nearest drawing to 18px when none fits, as zoomed far out', () => {
    const fit = emblemFit(0.5);
    expect(fit.height).toBe(18);
    expect(fit.top).toBe(-1);
  });

  it('treats a missing ratio as 1x', () => {
    expect(emblemFit(Number.NaN).art.ratio).toBe(1);
  });
});

describe('dark cut', () => {
  it('is the white logomark, every edge 0.2 grid units in', () => {
    expect(darkEmblemPath(pathOf(logomark))).toBe(pathOf(logomarkWhite));
  });

  it('insets each digest drawing by 0.2 of its own band quarter', () => {
    const start = (ratio: number): string => {
      const art = DIGEST_EMBLEMS.find((candidate) => candidate.ratio === ratio);
      const path = art === undefined ? '' : darkEmblemPath(pathOf(art.svg));
      return /^M[\d.]+ [\d.]+/.exec(path)?.[0] ?? '';
    };
    // Band 3, 4, 6 and 12: a quarter of the band is the logomark's grid unit, and the inset is 0.2 of that unit.
    expect(start(1)).toBe('M17.85 0.15');
    expect(start(1.5)).toBe('M23.8 0.2');
    expect(start(2)).toBe('M34.7 0.3');
    expect(start(4)).toBe('M69.4 0.6');
  });

  it('keeps every density inside its own box', () => {
    for (const art of DIGEST_EMBLEMS) {
      const numbers = darkEmblemPath(pathOf(art.svg)).match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
      expect(numbers.length).toBeGreaterThan(20);
      expect(numbers.length % 2).toBe(0);
      for (let index = 0; index < numbers.length; index += 2) {
        const x = numbers[index];
        const y = numbers[index + 1];
        if (x === undefined || y === undefined) throw new Error('dark path has an unpaired coordinate');
        expect(x).toBeGreaterThan(0);
        expect(y).toBeGreaterThan(0);
        expect(x).toBeLessThan(art.width);
        expect(y).toBeLessThan(art.height);
      }
    }
  });

  it('refuses a path that does not close across its top band', () => {
    expect(() => darkEmblemPath('M0 0H4V4H0V0Z')).toThrow(/top band/);
  });
});
