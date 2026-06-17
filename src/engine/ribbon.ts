import { evalSplineAtS, type Point } from './spline';
import type { FarNode, RibbonState } from './types';

const S_SEGMENTS = 80;

export interface ImageDims {
  width: number;
  height: number;
}

/** The fixed, un-editable edge: the literal sampled line segment, in destination (working-canvas) px. */
export function nearPointAtS(state: RibbonState, dest: ImageDims, s: number): Point {
  const segS = state.boundStart + s * (state.boundEnd - state.boundStart);
  if (state.axis === 'row') {
    return { x: segS * dest.width, y: state.linePos * dest.height };
  }
  return { x: state.linePos * dest.width, y: segS * dest.height };
}

function farPointAtS(state: RibbonState, s: number): Point {
  return evalSplineAtS(state.farNodes, s);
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
    const sx = state.boundStart * srcW;
    const sy = Math.min(srcH - 1, state.linePos * srcH);
    ctx.drawImage(image, sx, sy, segPx, 1, 0, 0, segPx, 1);
  } else {
    const sx = Math.min(srcW - 1, state.linePos * srcW);
    const sy = state.boundStart * srcH;
    ctx.drawImage(image, sx, sy, 1, segPx, 0, 0, 1, segPx);
  }
  return strip;
}

/** Draws the source image, then the near/far ruled-surface ribbon on top. */
export function renderFrame(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  state: RibbonState,
  destWidth: number,
  destHeight: number,
) {
  ctx.clearRect(0, 0, destWidth, destHeight);
  ctx.drawImage(image, 0, 0, destWidth, destHeight);
  if (state.farNodes.length >= 2) {
    drawRibbon(ctx, image, state, { width: destWidth, height: destHeight });
  }
}

function drawRibbon(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  state: RibbonState,
  dest: ImageDims,
) {
  const strip = extractStrip(image, state);

  // Slightly overlapping segments hide any residual seam between adjacent
  // rotated rectangles; 1 extra "along" unit of overlap is imperceptible at
  // S_SEGMENTS resolution but closes sub-pixel gaps from rounding.
  const overlap = 1 / S_SEGMENTS;

  for (let i = 0; i < S_SEGMENTS; i++) {
    const s0 = Math.max(0, i / S_SEGMENTS - overlap * 0.5);
    const s1 = Math.min(1, (i + 1) / S_SEGMENTS + overlap * 0.5);
    const sMid = (s0 + s1) / 2;

    const near0 = nearPointAtS(state, dest, s0);
    const near1 = nearPointAtS(state, dest, s1);
    const nearMid = nearPointAtS(state, dest, sMid);
    const farMid = farPointAtS(state, sMid);

    const segWidth = Math.hypot(near1.x - near0.x, near1.y - near0.y);
    const rungLen = Math.hypot(farMid.x - nearMid.x, farMid.y - nearMid.y);
    if (rungLen < 0.01) continue;
    const angle = Math.atan2(farMid.y - nearMid.y, farMid.x - nearMid.x);

    const centerX = (nearMid.x + farMid.x) / 2;
    const centerY = (nearMid.y + farMid.y) / 2;

    // drawImage never transposes: the strip's "along segment" pixels live
    // along its width (row axis) or its height (column axis), so the
    // rotation reference and dest width/height pairing must swap to match.
    let sx: number, sy: number, sw: number, sh: number, rotation: number, dw: number, dh: number;
    if (state.axis === 'row') {
      sx = s0 * strip.width;
      sy = 0;
      sw = (s1 - s0) * strip.width;
      sh = strip.height;
      rotation = angle - Math.PI / 2;
      dw = segWidth;
      dh = rungLen;
    } else {
      sx = 0;
      sy = s0 * strip.height;
      sw = strip.width;
      sh = (s1 - s0) * strip.height;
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
}

export function defaultFarNodes(
  axis: RibbonState['axis'],
  linePos: number,
  boundStart: number,
  boundEnd: number,
  width: number,
  height: number,
): FarNode[] {
  const offset = Math.min(width, height) * 0.18;
  const dx = axis === 'column' ? offset : 0;
  const dy = axis === 'row' ? offset : 0;

  const start = axis === 'row' ? boundStart * width : boundStart * height;
  const end = axis === 'row' ? boundEnd * width : boundEnd * height;
  const lineCoord = linePos * (axis === 'row' ? height : width);

  const p0 = axis === 'row' ? { x: start, y: lineCoord } : { x: lineCoord, y: start };
  const p1 = axis === 'row' ? { x: end, y: lineCoord } : { x: lineCoord, y: end };

  return [
    { id: 'far-0', s: 0, x: p0.x + dx, y: p0.y + dy },
    { id: 'far-1', s: 1, x: p1.x + dx, y: p1.y + dy },
  ];
}
