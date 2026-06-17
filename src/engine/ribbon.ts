import { evalSplineAtS, type Point } from './spline';
import type { EdgeNode, RibbonState } from './types';

const S_SEGMENTS = 80;
const EDGE_SAMPLES = 60;

export interface ImageDims {
  width: number;
  height: number;
}

export function evalEdgeAtS(nodes: EdgeNode[], s: number): Point {
  const sorted = [...nodes].sort((a, b) => a.s - b.s);
  return evalSplineAtS(sorted, s);
}

function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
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

function sourceSliceRect(axis: RibbonState['axis'], strip: ImageDims, s0: number, s1: number) {
  if (axis === 'row') {
    return { sx: s0 * strip.width, sy: 0, sw: (s1 - s0) * strip.width, sh: strip.height };
  }
  return { sx: 0, sy: s0 * strip.height, sw: strip.width, sh: (s1 - s0) * strip.height };
}

function drawSegment(
  ctx: CanvasRenderingContext2D,
  strip: HTMLCanvasElement,
  axis: RibbonState['axis'],
  railA: EdgeNode[],
  railB: EdgeNode[],
  s0: number,
  s1: number,
) {
  const sMid = (s0 + s1) / 2;
  const a0 = evalEdgeAtS(railA, s0);
  const a1 = evalEdgeAtS(railA, s1);
  const aMid = evalEdgeAtS(railA, sMid);
  const bMid = evalEdgeAtS(railB, sMid);

  const segWidth = Math.hypot(a1.x - a0.x, a1.y - a0.y);
  const rungLen = Math.hypot(bMid.x - aMid.x, bMid.y - aMid.y);
  if (rungLen < 0.01 || segWidth < 0.01) return;
  const angle = Math.atan2(bMid.y - aMid.y, bMid.x - aMid.x);

  const centerX = (aMid.x + bMid.x) / 2;
  const centerY = (aMid.y + bMid.y) / 2;

  const { sx, sy, sw, sh } = sourceSliceRect(axis, strip, s0, s1);

  // drawImage never transposes: the strip's "along segment" pixels live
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
  ctx.drawImage(strip, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
}

/** Draws the source image, then the ribbon (4 rails, 3 cross-section bands) on top. */
export function renderFrame(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  state: RibbonState,
  destWidth: number,
  destHeight: number,
) {
  ctx.clearRect(0, 0, destWidth, destHeight);
  ctx.drawImage(image, 0, 0, destWidth, destHeight);
  if (state.rail0.length >= 2 && state.rail100.length >= 2) {
    drawRibbon(ctx, image, state);
  }
}

const BANDS: Array<[keyof RibbonState, keyof RibbonState]> = [
  ['rail0', 'rail25'],
  ['rail25', 'rail75'],
  ['rail75', 'rail100'],
];

function stripEdgeColor(strip: HTMLCanvasElement, axis: RibbonState['axis'], boundary: 0 | 1): string {
  const ctx = strip.getContext('2d');
  if (!ctx) return 'rgba(0,0,0,0)';
  const x = axis === 'row' ? (boundary === 1 ? strip.width - 1 : 0) : 0;
  const y = axis === 'row' ? 0 : boundary === 1 ? strip.height - 1 : 0;
  const [r, g, b] = ctx.getImageData(Math.max(0, x), Math.max(0, y), 1, 1).data;
  return `rgb(${r},${g},${b})`;
}

/**
 * The s=0/s=1 end caps aren't covered by an overlapping neighbor segment the
 * way internal seams are, so the rotated rectangle's own edge anti-aliasing
 * shows as a thin line against the background. Patch it with a tiny solid
 * fill sampled from the strip's own edge pixel, extended past the boundary
 * along the local tangent.
 */
function drawEndCap(
  ctx: CanvasRenderingContext2D,
  strip: HTMLCanvasElement,
  axis: RibbonState['axis'],
  railNear: EdgeNode[],
  railFar: EdgeNode[],
  boundary: 0 | 1,
) {
  const sRef = boundary === 1 ? 1 - 0.02 : 0.02;
  const near0 = evalEdgeAtS(railNear, boundary);
  const far0 = evalEdgeAtS(railFar, boundary);
  const nearRef = evalEdgeAtS(railNear, sRef);
  const farRef = evalEdgeAtS(railFar, sRef);

  const ext = 3;
  const extendOut = (p0: Point, pRef: Point): Point => {
    const dx = p0.x - pRef.x;
    const dy = p0.y - pRef.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: p0.x + (dx / len) * ext, y: p0.y + (dy / len) * ext };
  };
  const near1 = extendOut(near0, nearRef);
  const far1 = extendOut(far0, farRef);

  ctx.save();
  ctx.fillStyle = stripEdgeColor(strip, axis, boundary);
  ctx.beginPath();
  ctx.moveTo(near0.x, near0.y);
  ctx.lineTo(near1.x, near1.y);
  ctx.lineTo(far1.x, far1.y);
  ctx.lineTo(far0.x, far0.y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawRibbon(ctx: CanvasRenderingContext2D, image: HTMLImageElement, state: RibbonState) {
  const strip = extractStrip(image, state);

  // Slightly overlapping segments hide any residual seam between adjacent
  // rotated rectangles; imperceptible at S_SEGMENTS resolution but closes
  // sub-pixel gaps from rounding. Clamped to [0,1] so the ribbon's start/end
  // caps stay crisp rather than bleeding past the sampled segment.
  const overlap = 1 / S_SEGMENTS;

  for (const [keyA, keyB] of BANDS) {
    const railA = state[keyA] as EdgeNode[];
    const railB = state[keyB] as EdgeNode[];
    for (let i = 0; i < S_SEGMENTS; i++) {
      const s0 = Math.max(0, i / S_SEGMENTS - overlap * 0.5);
      const s1 = Math.min(1, (i + 1) / S_SEGMENTS + overlap * 0.5);
      drawSegment(ctx, strip, state.axis, railA, railB, s0, s1);
    }
  }

  drawEndCap(ctx, strip, state.axis, state.rail0, state.rail100, 0);
  drawEndCap(ctx, strip, state.axis, state.rail0, state.rail100, 1);
}

function sampleEdge(nodes: EdgeNode[], count: number): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i <= count; i++) pts.push(evalEdgeAtS(nodes, i / count));
  return pts;
}

/** Point-in-polygon test against the ribbon's outer silhouette (rail0 + rail100). */
export function isPointInRibbon(state: RibbonState, x: number, y: number): boolean {
  const outer = [...sampleEdge(state.rail0, EDGE_SAMPLES), ...sampleEdge(state.rail100, EDGE_SAMPLES).reverse()];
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

/** Finds the s-position along the ribbon closest to (x, y), for click-to-add. */
export function closestSOnRibbon(state: RibbonState, x: number, y: number): number {
  let bestS = 0.5;
  let bestDist = Infinity;
  const samples = 100;
  for (let i = 0; i <= samples; i++) {
    const s = i / samples;
    const near = evalEdgeAtS(state.rail0, s);
    const far = evalEdgeAtS(state.rail100, s);
    const mx = (near.x + far.x) / 2;
    const my = (near.y + far.y) / 2;
    const dist = Math.hypot(mx - x, my - y);
    if (dist < bestDist) {
      bestDist = dist;
      bestS = s;
    }
  }
  return bestS;
}

/** Derives an inner rail (e.g. rail25/rail75) by lerping between rail0 and rail100 at rail100's s-keyframes. */
export function deriveInnerRail(rail0: EdgeNode[], rail100: EdgeNode[], t: number, idPrefix: string): EdgeNode[] {
  return rail100.map((node, i) => {
    const a = evalEdgeAtS(rail0, node.s);
    const b = evalEdgeAtS(rail100, node.s);
    return { id: `${idPrefix}-${i}`, s: node.s, ...lerpPoint(a, b, t) };
  });
}

export function defaultRails(
  axis: RibbonState['axis'],
  linePos: number,
  boundStart: number,
  boundEnd: number,
  width: number,
  height: number,
): Pick<RibbonState, 'rail0' | 'rail25' | 'rail75' | 'rail100'> {
  const offset = Math.min(width, height) * 0.18;
  const dx = axis === 'column' ? offset : 0;
  const dy = axis === 'row' ? offset : 0;

  const start = axis === 'row' ? boundStart * width : boundStart * height;
  const end = axis === 'row' ? boundEnd * width : boundEnd * height;
  const lineCoord = linePos * (axis === 'row' ? height : width);

  const near0 = axis === 'row' ? { x: start, y: lineCoord } : { x: lineCoord, y: start };
  const near1 = axis === 'row' ? { x: end, y: lineCoord } : { x: lineCoord, y: end };
  const far0 = { x: near0.x + dx, y: near0.y + dy };
  const far1 = { x: near1.x + dx, y: near1.y + dy };

  return {
    rail0: [
      { id: 'r0-0', s: 0, ...near0 },
      { id: 'r0-1', s: 1, ...near1 },
    ],
    rail25: [
      { id: 'r25-0', s: 0, ...lerpPoint(near0, far0, 0.25) },
      { id: 'r25-1', s: 1, ...lerpPoint(near1, far1, 0.25) },
    ],
    rail75: [
      { id: 'r75-0', s: 0, ...lerpPoint(near0, far0, 0.75) },
      { id: 'r75-1', s: 1, ...lerpPoint(near1, far1, 0.75) },
    ],
    rail100: [
      { id: 'r100-0', s: 0, ...far0 },
      { id: 'r100-1', s: 1, ...far1 },
    ],
  };
}
