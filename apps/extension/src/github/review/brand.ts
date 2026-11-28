import emblem from '../../../../../assets/brand/geld-logomark-grid.svg?raw';
import emblem100 from '../../../../../assets/brand/digest-emblem/1x.svg?raw';
import emblem125 from '../../../../../assets/brand/digest-emblem/1.25x.svg?raw';
import emblem150 from '../../../../../assets/brand/digest-emblem/1.5x.svg?raw';
import emblem175 from '../../../../../assets/brand/digest-emblem/1.75x.svg?raw';
import emblem200 from '../../../../../assets/brand/digest-emblem/2x.svg?raw';
import emblem225 from '../../../../../assets/brand/digest-emblem/2.25x.svg?raw';
import emblem250 from '../../../../../assets/brand/digest-emblem/2.5x.svg?raw';
import emblem300 from '../../../../../assets/brand/digest-emblem/3x.svg?raw';
import emblem350 from '../../../../../assets/brand/digest-emblem/3.5x.svg?raw';
import emblem400 from '../../../../../assets/brand/digest-emblem/4x.svg?raw';
import { svgFromString } from '../dom';

/** Set while the selection holds the emblem, so the stylesheet can invert it as selected text inverts. */
export const ATTR_BRAND_SELECTED = 'data-geld-selected';

const BRAND_SELECTOR = '[data-geld-brand]';
const ATTR_FITTED = 'data-geld-brand-fitted';

/** One drawing of `assets/brand/digest-emblem/`, its viewBox in device pixels. */
export interface EmblemArt {
  ratio: number;
  width: number;
  height: number;
  svg: string;
}

function art(ratio: number, svg: string): EmblemArt {
  const box = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
  return { ratio, width: Number(box?.[1] ?? 0), height: Number(box?.[2] ?? 0), svg };
}

export const DIGEST_EMBLEMS: readonly EmblemArt[] = [
  art(1, emblem100),
  art(1.25, emblem125),
  art(1.5, emblem150),
  art(1.75, emblem175),
  art(2, emblem200),
  art(2.25, emblem225),
  art(2.5, emblem250),
  art(3, emblem300),
  art(3.5, emblem350),
  art(4, emblem400),
];

/** The height the digest's drawings are made for, in CSS pixels, in the glyph column's 16px box (`.geld-review__brand`). */
const EMBLEM_PX = 18;
const EMBLEM_BOX_PX = 16;
/** Past this from 18px no drawing fits, as when zoomed far out, and the nearest is scaled to 18px instead. */
const EMBLEM_SLACK_PX = 2.5;

export interface EmblemFit {
  art: EmblemArt;
  /** Size and offset from the box's top left corner, in CSS pixels. */
  width: number;
  height: number;
  left: number;
  top: number;
}

/**
 * The drawing whose device pixels come nearest 18 CSS pixels at this ratio, shown at one device pixel per unit, so every
 * straight edge is a whole pixel, and placed on a whole device pixel as near the box's centre as that allows.
 */
export function emblemFit(ratio: number, arts: readonly EmblemArt[] = DIGEST_EMBLEMS): EmblemFit {
  const dpr = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  const off = (candidate: EmblemArt): number => Math.abs(candidate.height / dpr - EMBLEM_PX);
  const best = arts.reduce((nearest, candidate) => (off(candidate) < off(nearest) ? candidate : nearest));
  if (off(best) > EMBLEM_SLACK_PX) {
    const height = EMBLEM_PX;
    const width = (best.width * height) / best.height;
    return { art: best, width, height, left: (EMBLEM_BOX_PX - width) / 2, top: (EMBLEM_BOX_PX - height) / 2 };
  }
  const place = (size: number): number => Math.round((EMBLEM_BOX_PX * dpr - size) / 2) / dpr;
  return { art: best, width: best.width / dpr, height: best.height / dpr, left: place(best.width), top: place(best.height) };
}

interface Point {
  readonly x: number;
  readonly y: number;
}

interface OffsetLine {
  readonly x: number;
  readonly y: number;
  readonly dx: number;
  readonly dy: number;
}

/** How far `geld-logomark-white.svg` sits inside the black logomark, in that file's grid units. A band is 4 units. */
const DARK_INSET_UNITS = 0.2;
const BAND_UNITS = 4;

function emblemPoints(d: string): Point[] {
  const tokens = d.match(/[MHVLZ]|-?\d*\.?\d+/g) ?? [];
  const points: Point[] = [];
  let x = 0;
  let y = 0;
  let index = 0;
  const take = (): number => {
    const token = tokens[index];
    index += 1;
    const value = token === undefined ? Number.NaN : Number(token);
    if (!Number.isFinite(value)) throw new Error('emblem path has a command these drawings do not use');
    return value;
  };
  while (index < tokens.length) {
    const command = tokens[index];
    index += 1;
    if (command === 'M' || command === 'L') {
      x = take();
      y = take();
      points.push({ x, y });
    } else if (command === 'H') {
      x = take();
      points.push({ x, y });
    } else if (command === 'V') {
      y = take();
      points.push({ x, y });
    } else if (command === 'Z') {
      break;
    } else {
      throw new Error('emblem path has a command these drawings do not use');
    }
  }
  return points;
}

function polygonArea(points: readonly Point[]): number {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const start = points[index];
    const end = points[(index + 1) % points.length];
    if (start === undefined || end === undefined) continue;
    sum += start.x * end.y - end.x * start.y;
  }
  return sum / 2;
}

function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function insetPoints(points: readonly Point[], distance: number): Point[] {
  const ccw = polygonArea(points) > 0;
  const lines: OffsetLine[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const start = points[index];
    const end = points[(index + 1) % points.length];
    if (start === undefined || end === undefined) continue;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) throw new Error('emblem path has an empty edge');
    const nx = (ccw ? -dy : dy) / length;
    const ny = (ccw ? dx : -dx) / length;
    lines.push({ x: start.x + nx * distance, y: start.y + ny * distance, dx: dx / length, dy: dy / length });
  }
  const inset: Point[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const previous = lines[(index + lines.length - 1) % lines.length];
    const current = lines[index];
    if (previous === undefined || current === undefined) continue;
    const denom = cross(previous.dx, previous.dy, current.dx, current.dy);
    if (denom === 0) throw new Error('emblem path has a flat corner');
    const along = cross(current.x - previous.x, current.y - previous.y, current.dx, current.dy) / denom;
    inset.push({ x: previous.x + along * previous.dx, y: previous.y + along * previous.dy });
  }
  return inset;
}

function coordinate(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return rounded.toFixed(3).replace(/\.?0+$/, '');
}

function pathOfPoints(points: readonly Point[]): string {
  let path = '';
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    if (point === undefined) continue;
    path += `${index === 0 ? 'M' : 'L'}${coordinate(point.x)} ${coordinate(point.y)}`;
  }
  return `${path}Z`;
}

/**
 * The drawing's dark cut. These spirals start on the outer top-right and end on the inner one, so that span is the
 * band, and every edge moves in by 0.2 of a quarter of it: the white logomark's inset, scaled to this drawing.
 */
export function darkEmblemPath(d: string): string {
  const points = emblemPoints(d);
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined || first.x !== last.x || last.y <= first.y) {
    throw new Error('emblem path does not close across its top band');
  }
  const distance = (DARK_INSET_UNITS * (last.y - first.y)) / BAND_UNITS;
  return pathOfPoints(insetPoints(points, distance));
}

function drawn(source: string): SVGElement {
  const svg = svgFromString(source.replace(/fill="#000000"/, 'fill="currentColor"'));
  for (const name of ['role', 'aria-label']) svg.removeAttribute(name);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  return svg;
}

function placeEmblem(svg: SVGElement, fit: EmblemFit): void {
  svg.style.setProperty('width', `${fit.width}px`);
  svg.style.setProperty('height', `${fit.height}px`);
  svg.style.setProperty('left', `${fit.left}px`);
  svg.style.setProperty('top', `${fit.top}px`);
}

function fittedEmblems(): SVGElement[] {
  const fit = emblemFit(window.devicePixelRatio);
  const light = drawn(fit.art.svg);
  placeEmblem(light, fit);
  light.setAttribute('data-geld-emblem', 'light');
  const dark = drawn(fit.art.svg);
  const path = dark.querySelector('path');
  if (!(path instanceof SVGPathElement)) throw new Error('digest emblem has no path');
  const d = path.getAttribute('d');
  if (d === null) throw new Error('digest emblem has no path');
  path.setAttribute('d', darkEmblemPath(d));
  placeEmblem(dark, fit);
  dark.setAttribute('data-geld-emblem', 'dark');
  return [light, dark];
}

/**
 * The Geld emblem in the text colour around it. `fitted` draws the digest's pixel art for the screen's ratio
 * (`emblemFit`): full weight in light, and the lighter inset cut in dark (`darkEmblemPath`). Otherwise it is the
 * 14-unit grid mark, one weight, which lands on whole pixels at 14px where the 24 × 25 one cannot.
 */
export function brandMark(className: string, options: { fitted?: boolean } = {}): HTMLElement {
  const mark = document.createElement('span');
  mark.className = className;
  mark.setAttribute('data-geld-brand', '');
  if (options.fitted === true) {
    mark.setAttribute(ATTR_FITTED, '');
    mark.append(...fittedEmblems());
  } else {
    mark.append(drawn(emblem));
  }
  return mark;
}

let scaleQuery: MediaQueryList | null = null;

function refitEmblems(): void {
  for (const mark of document.querySelectorAll(`[${ATTR_FITTED}]`)) mark.replaceChildren(...fittedEmblems());
  armScaleQuery();
}

function armScaleQuery(): void {
  scaleQuery?.removeEventListener('change', refitEmblems);
  // Zoom and moving the window to another screen change the ratio; a query for the current one fires when it does.
  scaleQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  scaleQuery.addEventListener('change', refitEmblems);
}

export function watchBrandScale(): void {
  if (scaleQuery === null) armScaleQuery();
}

export function stopWatchingBrandScale(): void {
  scaleQuery?.removeEventListener('change', refitEmblems);
  scaleQuery = null;
}

/**
 * Marks every emblem the current selection reaches; an image is no text, so `::selection` never paints it.
 * Read from the ranges: Chrome's `Selection.containsNode` answers false for a node with no text, an inline SVG.
 */
export function syncBrandSelection(): void {
  const selection = document.getSelection();
  const ranges: Range[] = [];
  if (selection !== null && !selection.isCollapsed) {
    for (let index = 0; index < selection.rangeCount; index += 1) ranges.push(selection.getRangeAt(index));
  }
  selecting = ranges.length > 0;
  for (const mark of document.querySelectorAll(BRAND_SELECTOR)) {
    mark.toggleAttribute(ATTR_BRAND_SELECTED, ranges.some((range) => range.intersectsNode(mark)));
  }
}

/**
 * The same for emblems just mounted, asked only while a selection is held: reading the selection brings layout up to
 * date, and a panel mounted while GitHub renders the page forced a whole-page layout each time.
 */
export function syncNewBrandMarks(): void {
  if (selecting) syncBrandSelection();
}

/** Whether the selection last read was not collapsed; nothing is selected when a page opens. */
let selecting = false;
let watching = false;

export function watchBrandSelection(): void {
  if (watching) return;
  watching = true;
  document.addEventListener('selectionchange', syncBrandSelection);
}

export function stopWatchingBrandSelection(): void {
  if (!watching) return;
  watching = false;
  selecting = false;
  document.removeEventListener('selectionchange', syncBrandSelection);
  for (const mark of document.querySelectorAll(BRAND_SELECTOR)) mark.removeAttribute(ATTR_BRAND_SELECTED);
}
