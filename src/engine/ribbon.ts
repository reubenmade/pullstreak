import { evalSplineAtS, type Point } from './spline';
import type { EdgeNode, RibbonState } from './types';

const T_SEGMENTS = 80;
const EDGE_SAMPLES = 60;
const CAP_OVERSHOOT_PX = 3;

export interface ImageDims {
  width: number;
  height: number;
}

export function evalEdgeAtS(nodes: EdgeNode[], s: number): Point {
  const sorted = [...nodes].sort((a, b) => a.s - b.s);
  return evalSplineAtS(sorted, s);
}

/** The literal point on the sampled line at relative fraction `frac` (0=boundStart, 1=boundEnd). */
export function pointOnLineAtFrac(
  state: Pick<RibbonState, 'axis' | 'linePos' | 'boundStart' | 'boundEnd'>,
  dest: ImageDims,
  frac: number,
): Point {
  const segS = state.boundStart + frac * (state.boundEnd - state.boundStart);
  if (state.axis === 'row') {
    return { x: segS * dest.width, y: state.linePos * dest.height };
  }
  return { x: state.linePos * dest.width, y: segS * dest.height };
}

/**
 * Extracts just the sampled line segment into its own tiny canvas. Texture-
 * mapping a 1px-thin slice of the FULL source image through a steep
 * transform causes browsers' image minification filtering to blend in
 * unrelated pixels from across the whole photo. Pre-cropping to a clean
 * strip with nothing else in it avoids that.
 */
function extractStrip(image: HTMLImageElement, state: RibbonState): HTMLCanvasElement {
  const srcW = image.naturalWidth;
  const srcH = image.naturalHeight;
  const segPx = Math.max(
    1,
    Math.round((state.boundEnd - state.boundStart) * (state.axis === 'row' ? srcW : srcH)),
  );

  const strip = document.createElement('canvas');
  strip.width = state.axis === 'row' ? segPx : 1;
  strip.height = state.axis === 'row' ? 1 : segPx;
  const ctx = strip.getContext('2d');
  if (!ctx) return strip;

  if (state.axis === 'row') {
    const sx = Math.round(state.boundStart * srcW);
    const sy = Math.min(srcH - 1, Math.round(state.linePos * srcH));
    ctx.drawImage(image, sx, sy, segPx, 1, 0, 0, segPx, 1);
  } else {
    const sx = Math.min(srcW - 1, Math.round(state.linePos * srcW));
    const sy = Math.round(state.boundStart * srcH);
    ctx.drawImage(image, sx, sy, 1, segPx, 0, 0, 1, segPx);
  }
  return strip;
}

/** Fixed per band - covers the band's [fracA, fracB) slice of the strip, constant across the whole T sweep. */
function bandSourceRect(axis: RibbonState['axis'], strip: ImageDims, fracA: number, fracB: number) {
  if (axis === 'row') {
    return { sx: fracA * strip.width, sy: 0, sw: (fracB - fracA) * strip.width, sh: strip.height };
  }
  return { sx: 0, sy: fracA * strip.height, sw: strip.width, sh: (fracB - fracA) * strip.height };
}

interface SourceRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Draws one quad of the ribbon: laneLeft/laneRight are the band's two edges,
 * sweeping from `lengthStart` to `lengthEnd` is along T (the ribbon's
 * stretch/length direction). The source rect is fixed for the whole band -
 * only the destination quad's size/rotation changes per segment, so a
 * widened band always stretches the same proportional source slice to fill
 * it solidly rather than leaving gaps.
 */
function drawLengthSegment(
  ctx: CanvasRenderingContext2D,
  strip: HTMLCanvasElement,
  axis: RibbonState['axis'],
  source: SourceRect,
  leftStart: Point,
  leftEnd: Point,
  leftMid: Point,
  rightMid: Point,
) {
  const rungLen = Math.hypot(leftEnd.x - leftStart.x, leftEnd.y - leftStart.y);
  const segWidth = Math.hypot(rightMid.x - leftMid.x, rightMid.y - leftMid.y);
  if (rungLen < 0.01 || segWidth < 0.01) return;
  const angle = Math.atan2(leftEnd.y - leftStart.y, leftEnd.x - leftStart.x);

  const centerX = (leftMid.x + rightMid.x) / 2;
  const centerY = (leftMid.y + rightMid.y) / 2;

  // drawImage never transposes: the strip's "along the line" pixels live
  // along its width (row axis) or its height (column axis), so the
  // rotation reference and dest width/height pairing must swap to match.
  let rotation: number;
  let dw: number;
  let dh: number;
  if (axis === 'row') {
    rotation = angle - Math.PI / 2;
    dw = segWidth;
    dh = rungLen;
  } else {
    rotation = angle;
    dw = rungLen;
    dh = segWidth;
  }

  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.rotate(rotation);
  ctx.drawImage(strip, source.sx, source.sy, source.sw, source.sh, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
}

function extrapolate(p0: Point, pRef: Point, ext: number): Point {
  const dx = p0.x - pRef.x;
  const dy = p0.y - pRef.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: p0.x + (dx / len) * ext, y: p0.y + (dy / len) * ext };
}

const BAND_KEYS: Array<[keyof RibbonState, keyof RibbonState, number, number]> = [
  ['laneA', 'laneB', 0, 0.25],
  ['laneB', 'laneC', 0.25, 0.75],
  ['laneC', 'laneD', 0.75, 1],
];

function drawBand(
  ctx: CanvasRenderingContext2D,
  strip: HTMLCanvasElement,
  axis: RibbonState['axis'],
  laneLeft: EdgeNode[],
  laneRight: EdgeNode[],
  source: SourceRect,
) {
  // Slightly overlapping segments hide any residual seam between adjacent
  // rotated rectangles; imperceptible at T_SEGMENTS resolution but closes
  // sub-pixel gaps from rounding.
  const overlap = 1 / T_SEGMENTS;

  for (let i = 0; i < T_SEGMENTS; i++) {
    const t0 = Math.max(0, i / T_SEGMENTS - overlap * 0.5);
    const t1 = Math.min(1, (i + 1) / T_SEGMENTS + overlap * 0.5);
    const tMid = (t0 + t1) / 2;
    const leftStart = evalEdgeAtS(laneLeft, t0);
    const leftEnd = evalEdgeAtS(laneLeft, t1);
    const leftMid = evalEdgeAtS(laneLeft, tMid);
    const rightMid = evalEdgeAtS(laneRight, tMid);
    drawLengthSegment(ctx, strip, axis, source, leftStart, leftEnd, leftMid, rightMid);
  }

  // End cap at T=1 (the far tip): not covered by an overlapping neighbor
  // the way internal seams are, so anti-aliasing shows as a thin line
  // against the background there. Overdraw a tiny textured sliver past it.
  // (T=0 sits exactly on the line, where any gap would just reveal the
  // original photo showing the same content, so it's not visible.)
  const left1 = evalEdgeAtS(laneLeft, 1);
  const leftRef = evalEdgeAtS(laneLeft, 0.98);
  const right1 = evalEdgeAtS(laneRight, 1);
  const leftExt = extrapolate(left1, leftRef, CAP_OVERSHOOT_PX);
  drawLengthSegment(ctx, strip, axis, source, left1, leftExt, left1, right1);
}

/** Draws the source image, then the ribbon (4 lanes, 3 side-by-side bands) on top. */
export function renderFrame(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  state: RibbonState,
  destWidth: number,
  destHeight: number,
) {
  ctx.clearRect(0, 0, destWidth, destHeight);
  ctx.drawImage(image, 0, 0, destWidth, destHeight);
  if (state.laneA.length >= 2 && state.laneD.length >= 2) {
    drawRibbon(ctx, image, state);
  }
}

function drawRibbon(ctx: CanvasRenderingContext2D, image: HTMLImageElement, state: RibbonState) {
  const strip = extractStrip(image, state);
  const stripDims: ImageDims = { width: strip.width, height: strip.height };

  for (const [keyLeft, keyRight, fracA, fracB] of BAND_KEYS) {
    const laneLeft = state[keyLeft] as EdgeNode[];
    const laneRight = state[keyRight] as EdgeNode[];
    const source = bandSourceRect(state.axis, stripDims, fracA, fracB);
    drawBand(ctx, strip, state.axis, laneLeft, laneRight, source);
  }
}

function sampleEdge(nodes: EdgeNode[], count: number): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i <= count; i++) pts.push(evalEdgeAtS(nodes, i / count));
  return pts;
}

/** Point-in-polygon test against the ribbon's outer silhouette (laneA + laneD). */
export function isPointInRibbon(state: RibbonState, x: number, y: number): boolean {
  const outer = [...sampleEdge(state.laneA, EDGE_SAMPLES), ...sampleEdge(state.laneD, EDGE_SAMPLES).reverse()];
  let inside = false;
  for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) {
    const pi = outer[i];
    const pj = outer[j];
    const intersects =
      pi.y > y !== pj.y > y &&
      x < ((pj.x - pi.x) * (y - pi.y)) / (pj.y - pi.y) + pi.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

/** Finds the T-position (0=at the line, 1=initial stretch end) closest to (x, y), for click-to-twist. */
export function closestTOnRibbon(state: RibbonState, x: number, y: number): number {
  let bestT = 0.5;
  let bestDist = Infinity;
  const samples = 100;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const left = evalEdgeAtS(state.laneA, t);
    const right = evalEdgeAtS(state.laneD, t);
    const mx = (left.x + right.x) / 2;
    const my = (left.y + right.y) / 2;
    const dist = Math.hypot(mx - x, my - y);
    if (dist < bestDist) {
      bestDist = dist;
      bestT = t;
    }
  }
  return bestT;
}

export function defaultStretchVector(axis: RibbonState['axis'], width: number, height: number): Point {
  const offset = Math.min(width, height) * 0.18;
  return axis === 'row' ? { x: 0, y: offset } : { x: offset, y: 0 };
}

export function defaultLanes(
  axis: RibbonState['axis'],
  linePos: number,
  boundStart: number,
  boundEnd: number,
  stretchVector: Point,
  width: number,
  height: number,
): Pick<RibbonState, 'laneA' | 'laneB' | 'laneC' | 'laneD'> {
  const dest = { width, height };
  const stateForLine = { axis, linePos, boundStart, boundEnd };
  const fracs: Array<[keyof Pick<RibbonState, 'laneA' | 'laneB' | 'laneC' | 'laneD'>, number]> = [
    ['laneA', 0],
    ['laneB', 0.25],
    ['laneC', 0.75],
    ['laneD', 1],
  ];
  const result = {} as Pick<RibbonState, 'laneA' | 'laneB' | 'laneC' | 'laneD'>;
  for (const [key, frac] of fracs) {
    const onLine = pointOnLineAtFrac(stateForLine, dest, frac);
    const far = { x: onLine.x + stretchVector.x, y: onLine.y + stretchVector.y };
    result[key] = [
      { id: `${key}-0`, s: 0, ...onLine },
      { id: `${key}-1`, s: 1, ...far },
    ];
  }
  return result;
}

/** The handle shown on the line-pick screen: midpoint of the far (s=1) ends of the outer lanes. */
export function stretchHandlePosition(state: RibbonState): Point {
  const a = evalEdgeAtS(state.laneA, 1);
  const d = evalEdgeAtS(state.laneD, 1);
  return { x: (a.x + d.x) / 2, y: (a.y + d.y) / 2 };
}
