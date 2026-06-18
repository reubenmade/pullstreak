import { evalSplineAtS, type Point } from './spline';
import type { EdgeNode, LineState, RenderOptions, RibbonState } from './types';

const EDGE_SAMPLES = 120;
const CAP_OVERSHOOT_PX = 3;

/** Shared groupId tagging the far (s=1) terminus node in every lane, so it gets a draggable rung bar just like a click-added cross-section. Reserved (longer than any nanoid(6) groupId) so it can never collide with one. */
export const TERMINUS_GROUP_ID = 'ribbon-terminus';

export function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export interface ImageDims {
  width: number;
  height: number;
}

export function evalEdgeAtS(nodes: EdgeNode[], s: number): Point {
  const sorted = [...nodes].sort((a, b) => a.s - b.s);
  return evalSplineAtS(sorted, s);
}

export interface ArcTable {
  nodes: EdgeNode[];
  rawS: number[];
  cumLen: number[];
  totalLen: number;
}

/**
 * A lane's raw Catmull-Rom parameter ("s" on its control nodes) does NOT
 * move at constant speed along the curve - dragging a control point far
 * off-axis makes the spline linger near it. Two lanes in the same band
 * almost always have different speed profiles (e.g. one stays a straight,
 * constant-speed line while the other gets dragged into a tight bend), so
 * evaluating both at the same raw `s` does not give "the same point along
 * each lane" - it can give wildly mismatched cross-sections near a sharp
 * bend, which is what was actually producing fan-shaped gaps (not
 * insufficient subdivision). Re-parametrizing by arc length makes "t=0.5"
 * consistently mean "halfway along this lane's actual path" for every lane.
 */
export function buildArcTable(nodes: EdgeNode[], samples = 260): ArcTable {
  const rawS: number[] = [];
  const pts: Point[] = [];
  for (let i = 0; i <= samples; i++) {
    const s = i / samples;
    rawS.push(s);
    pts.push(evalEdgeAtS(nodes, s));
  }
  const cumLen = [0];
  for (let i = 1; i < pts.length; i++) {
    cumLen.push(cumLen[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  return { nodes, rawS, cumLen, totalLen: cumLen[cumLen.length - 1] || 1 };
}

export function evalArc(table: ArcTable, frac: number): Point {
  const target = Math.min(1, Math.max(0, frac)) * table.totalLen;
  let i = 0;
  while (i < table.cumLen.length - 2 && table.cumLen[i + 1] < target) i++;
  const len0 = table.cumLen[i];
  const len1 = table.cumLen[i + 1];
  const segFrac = len1 > len0 ? (target - len0) / (len1 - len0) : 0;
  const raw0 = table.rawS[i];
  const raw1 = table.rawS[i + 1];
  return evalEdgeAtS(table.nodes, raw0 + (raw1 - raw0) * segFrac);
}

/** Where the line's two ends actually are, in destination px. The single source of truth all line-position math derives from. */
export function lineEndpoints(state: LineState, dest: ImageDims): { start: Point; end: Point } {
  if (state.axis === 'custom') {
    return {
      start: { x: state.customStart.x * dest.width, y: state.customStart.y * dest.height },
      end: { x: state.customEnd.x * dest.width, y: state.customEnd.y * dest.height },
    };
  }
  if (state.axis === 'row') {
    return {
      start: { x: state.boundStart * dest.width, y: state.linePos * dest.height },
      end: { x: state.boundEnd * dest.width, y: state.linePos * dest.height },
    };
  }
  return {
    start: { x: state.linePos * dest.width, y: state.boundStart * dest.height },
    end: { x: state.linePos * dest.width, y: state.boundEnd * dest.height },
  };
}

/** The literal point on the sampled line at relative fraction `frac` (0=start, 1=end). `frac` outside [0,1] extrapolates along the line. */
export function pointOnLineAtFrac(state: LineState, dest: ImageDims, frac: number): Point {
  const { start, end } = lineEndpoints(state, dest);
  return { x: start.x + frac * (end.x - start.x), y: start.y + frac * (end.y - start.y) };
}

/** Unit vector from the line's start to its end. */
export function lineDirection(state: LineState, dest: ImageDims): Point {
  const { start, end } = lineEndpoints(state, dest);
  const len = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  return { x: (end.x - start.x) / len, y: (end.y - start.y) / len };
}

/** Unit vector perpendicular to the line. Only used for custom-angle lines - row/column call sites keep their own established direction literals (some are sign-sensitive). */
export function perpDirection(state: LineState, dest: ImageDims): Point {
  const dir = lineDirection(state, dest);
  return { x: -dir.y, y: dir.x };
}

// Source-space "thickness" the line gets duplicated into. Color never
// varies along T (the stretch direction) - only along the line itself - but
// an affine triangle map needs 3 non-collinear source points, so the T axis
// needs *some* real extent in source space. A few duplicate rows give that
// without inventing any actual color variation.
const STRIP_THICKNESS = 6;

/**
 * Extracts just the sampled line segment into its own tiny canvas. Texture-
 * mapping a 1px-thin slice of the FULL source image through a steep
 * transform causes browsers' image minification filtering to blend in
 * unrelated pixels from across the whole photo. Pre-cropping to a clean
 * strip with nothing else in it avoids that. The strip is stretched to
 * STRIP_THICKNESS rows/cols (identical content, just duplicated) so later
 * triangle mapping has a non-degenerate source rect to work with.
 */
function extractStrip(image: HTMLImageElement, state: RibbonState): HTMLCanvasElement {
  const srcW = image.naturalWidth;
  const srcH = image.naturalHeight;
  const strip = document.createElement('canvas');

  if (state.axis === 'custom') {
    const p0 = { x: state.customStart.x * srcW, y: state.customStart.y * srcH };
    const p1 = { x: state.customEnd.x * srcW, y: state.customEnd.y * srcH };
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const segPx = Math.max(1, Math.round(Math.hypot(dx, dy)));
    const angle = Math.atan2(dy, dx);
    strip.width = segPx;
    strip.height = STRIP_THICKNESS;
    const ctx = strip.getContext('2d');
    if (!ctx) return strip;
    // Standard rotate-about-a-point idiom: p0 lands at the strip's
    // left-center, p1 at the right-center, with the line itself flattened
    // onto the strip's horizontal centerline - giving free bilinear
    // sampling along the diagonal via the rotated drawImage.
    ctx.translate(0, STRIP_THICKNESS / 2);
    ctx.rotate(-angle);
    ctx.translate(-p0.x, -p0.y);
    ctx.drawImage(image, 0, 0);
    return strip;
  }

  const segPx = Math.max(
    1,
    Math.round((state.boundEnd - state.boundStart) * (state.axis === 'row' ? srcW : srcH)),
  );
  strip.width = state.axis === 'row' ? segPx : STRIP_THICKNESS;
  strip.height = state.axis === 'row' ? STRIP_THICKNESS : segPx;
  const ctx = strip.getContext('2d');
  if (!ctx) return strip;

  if (state.axis === 'row') {
    const sx = Math.round(state.boundStart * srcW);
    const sy = Math.min(srcH - 1, Math.round(state.linePos * srcH));
    ctx.drawImage(image, sx, sy, segPx, 1, 0, 0, segPx, STRIP_THICKNESS);
  } else {
    const sx = Math.min(srcW - 1, Math.round(state.linePos * srcW));
    const sy = Math.round(state.boundStart * srcH);
    ctx.drawImage(image, sx, sy, 1, segPx, 0, 0, STRIP_THICKNESS, segPx);
  }
  return strip;
}

/** Source corner for a band edge at relative line-position `frac`, on the "start" (0) or "end" (1) side of the thickness axis. */
function stripCorner(axis: RibbonState['axis'], strip: ImageDims, frac: number, edge: 0 | 1): Point {
  // custom strips are always built width-major in extractStrip, same layout as row.
  if (axis !== 'column') {
    return { x: frac * strip.width, y: edge === 0 ? 0 : strip.height - 1 };
  }
  return { x: edge === 0 ? 0 : strip.width - 1, y: frac * strip.height };
}

function solveAffine(src: [Point, Point, Point], dst: [Point, Point, Point]) {
  const [p0, p1, p2] = src;
  const [q0, q1, q2] = dst;
  const det =
    p0.x * (p1.y - p2.y) - p0.y * (p1.x - p2.x) + (p1.x * p2.y - p1.y * p2.x);
  if (Math.abs(det) < 1e-9) return null;
  const invDet = 1 / det;
  const inv = [
    [(p1.y - p2.y) * invDet, (p2.x - p1.x) * invDet, (p1.x * p2.y - p2.x * p1.y) * invDet],
    [(p2.y - p0.y) * invDet, (p0.x - p2.x) * invDet, (p2.x * p0.y - p0.x * p2.y) * invDet],
    [(p0.y - p1.y) * invDet, (p1.x - p0.x) * invDet, (p0.x * p1.y - p1.x * p0.y) * invDet],
  ];
  const X = [q0.x, q1.x, q2.x];
  const Y = [q0.y, q1.y, q2.y];
  const a = inv[0][0] * X[0] + inv[1][0] * X[1] + inv[2][0] * X[2];
  const c = inv[0][1] * X[0] + inv[1][1] * X[1] + inv[2][1] * X[2];
  const e = inv[0][2] * X[0] + inv[1][2] * X[1] + inv[2][2] * X[2];
  const b = inv[0][0] * Y[0] + inv[1][0] * Y[1] + inv[2][0] * Y[2];
  const d = inv[0][1] * Y[0] + inv[1][1] * Y[1] + inv[2][1] * Y[2];
  const f = inv[0][2] * Y[0] + inv[1][2] * Y[1] + inv[2][2] * Y[2];
  return { a, b, c, d, e, f };
}

/** Pushes each vertex slightly outward from the triangle's centroid, in destination space only. */
function dilateTriangle(pts: [Point, Point, Point], amount: number): [Point, Point, Point] {
  const cx = (pts[0].x + pts[1].x + pts[2].x) / 3;
  const cy = (pts[0].y + pts[1].y + pts[2].y) / 3;
  return pts.map((p) => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const len = Math.hypot(dx, dy) || 1;
    return { x: p.x + (dx / len) * amount, y: p.y + (dy / len) * amount };
  }) as [Point, Point, Point];
}

/**
 * Draws one source triangle mapped onto one destination triangle via an
 * affine transform + clip. The clip region is dilated slightly beyond the
 * true triangle so neighboring triangles overlap a hair instead of exactly
 * abutting - exact abutment is where canvas's own edge anti-aliasing leaves
 * a faint seam (the background bleeding through a sub-pixel gap); a small
 * overlap of same-ish-colored content hides that completely.
 */
function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  strip: HTMLCanvasElement,
  srcTri: [Point, Point, Point],
  dstTri: [Point, Point, Point],
) {
  const affine = solveAffine(srcTri, dstTri);
  if (!affine) return;
  const clipTri = dilateTriangle(dstTri, 1.5);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(clipTri[0].x, clipTri[0].y);
  ctx.lineTo(clipTri[1].x, clipTri[1].y);
  ctx.lineTo(clipTri[2].x, clipTri[2].y);
  ctx.closePath();
  ctx.clip();
  ctx.transform(affine.a, affine.b, affine.c, affine.d, affine.e, affine.f);
  const previousSmoothing = ctx.imageSmoothingEnabled;
  const previousQuality = ctx.imageSmoothingQuality;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(strip, 0, 0);
  ctx.imageSmoothingEnabled = previousSmoothing;
  ctx.imageSmoothingQuality = previousQuality;
  ctx.restore();
}

/** Draws one quad of the band (left/right edges at t0 and t1) as two triangles sharing the diagonal. */
function drawQuad(
  ctx: CanvasRenderingContext2D,
  strip: HTMLCanvasElement,
  axis: RibbonState['axis'],
  stripDims: ImageDims,
  fracLeft: number,
  fracRight: number,
  left0: Point,
  left1: Point,
  right0: Point,
  right1: Point,
) {
  const sLeft0 = stripCorner(axis, stripDims, fracLeft, 0);
  const sLeft1 = stripCorner(axis, stripDims, fracLeft, 1);
  const sRight0 = stripCorner(axis, stripDims, fracRight, 0);
  const sRight1 = stripCorner(axis, stripDims, fracRight, 1);

  drawTexturedTriangle(ctx, strip, [sLeft0, sLeft1, sRight1], [left0, left1, right1]);
  drawTexturedTriangle(ctx, strip, [sLeft0, sRight1, sRight0], [left0, right1, right0]);
}

function extrapolate(p0: Point, pRef: Point, ext: number): Point {
  const dx = p0.x - pRef.x;
  const dy = p0.y - pRef.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: p0.x + (dx / len) * ext, y: p0.y + (dy / len) * ext };
}

type LaneKey = 'laneA' | 'laneB' | 'laneC' | 'laneD';

const BAND_KEYS: Array<[LaneKey, LaneKey, number, number]> = [
  ['laneA', 'laneB', 0, 0.25],
  ['laneB', 'laneC', 0.25, 0.75],
  ['laneC', 'laneD', 0.75, 1],
];

// Resolution along T. Gaps are no longer a function of this (shared quad
// vertices make them structurally impossible) - this only affects how
// smoothly a curved lane is approximated, so a fixed count is enough.
const T_STEPS = 180;

// A lane with only its s=0/s=1 endpoints is a straight Catmull-Rom segment -
// subdividing it into T_STEPS quads produces pixel-identical output to a
// single quad, just 180x slower. This is the common case while picking the
// line (step 1) and right after starting step 2, before any cross-section
// has been dragged into a curve, so it's worth special-casing for that
// interactive redraw-on-every-pointermove path.
function stepsFor(leftTable: ArcTable, rightTable: ArcTable): number {
  return leftTable.nodes.length <= 2 && rightTable.nodes.length <= 2 ? 1 : T_STEPS;
}

function drawBand(
  ctx: CanvasRenderingContext2D,
  strip: HTMLCanvasElement,
  axis: RibbonState['axis'],
  stripDims: ImageDims,
  leftTable: ArcTable,
  rightTable: ArcTable,
  fracLeft: number,
  fracRight: number,
) {
  // Adjacent quads share exact vertices, so they can't structurally leave a
  // gap - but canvas still anti-aliases each quad's own clip edge, which on
  // its own leaves a faint seam line at every quad boundary (visible as
  // fine crosshatching across the whole ribbon). Extending each quad's T
  // range slightly past its nominal step makes neighbors genuinely overlap
  // - since color is constant along T, the redundant overdraw is invisible,
  // but it reliably closes the seam where dilation alone didn't.
  const steps = stepsFor(leftTable, rightTable);
  const overlap = steps === 1 ? 0 : 1.2 / steps;
  for (let i = 0; i < steps; i++) {
    const t0 = Math.max(0, i / steps - overlap);
    const t1 = Math.min(1, (i + 1) / steps + overlap);
    const left0 = evalArc(leftTable, t0);
    const left1 = evalArc(leftTable, t1);
    const right0 = evalArc(rightTable, t0);
    const right1 = evalArc(rightTable, t1);
    drawQuad(ctx, strip, axis, stripDims, fracLeft, fracRight, left0, left1, right0, right1);
  }

  // End cap at T=1 (the far tip): not covered by an overlapping neighbor
  // the way internal seams are, so anti-aliasing shows as a thin line
  // against the background there. Overdraw a tiny textured sliver past it.
  // (T=0 sits exactly on the line, where any gap would just reveal the
  // original photo showing the same content, so it's not visible.)
  const left1 = evalArc(leftTable, 1);
  const leftRef = evalArc(leftTable, 0.98);
  const right1 = evalArc(rightTable, 1);
  const rightRef = evalArc(rightTable, 0.98);
  const leftExt = extrapolate(left1, leftRef, CAP_OVERSHOOT_PX);
  const rightExt = extrapolate(right1, rightRef, CAP_OVERSHOOT_PX);
  drawQuad(ctx, strip, axis, stripDims, fracLeft, fracRight, left1, leftExt, right1, rightExt);
}

/** Draws the source image, then the ribbon (4 lanes, 3 side-by-side bands) on top. */
export function renderFrame(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  state: RibbonState,
  destWidth: number,
  destHeight: number,
  options: RenderOptions = { ribbonOpacity: 1, ribbonLayerMode: 'front' },
) {
  ctx.clearRect(0, 0, destWidth, destHeight);
  ctx.drawImage(image, 0, 0, destWidth, destHeight);
  if (state.laneA.length >= 2 && state.laneD.length >= 2) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0, options.ribbonOpacity));
    if (options.secondaryRibbon?.laneA.length && options.secondaryRibbon.laneD.length) {
      drawRibbon(ctx, image, options.secondaryRibbon);
    }
    drawRibbon(ctx, image, state);
    ctx.restore();
  }
  if (options.ribbonLayerMode === 'behindSubject' && options.subjectImage) {
    ctx.drawImage(options.subjectImage, 0, 0, destWidth, destHeight);
  }
}

function drawRibbon(ctx: CanvasRenderingContext2D, image: HTMLImageElement, state: RibbonState) {
  const strip = extractStrip(image, state);
  const stripDims: ImageDims = { width: strip.width, height: strip.height };

  const tables: Record<LaneKey, ArcTable> = {
    laneA: buildArcTable(state.laneA),
    laneB: buildArcTable(state.laneB),
    laneC: buildArcTable(state.laneC),
    laneD: buildArcTable(state.laneD),
  };

  for (const [keyLeft, keyRight, fracA, fracB] of BAND_KEYS) {
    drawBand(ctx, strip, state.axis, stripDims, tables[keyLeft], tables[keyRight], fracA, fracB);
  }
}

function sampleArcEdge(table: ArcTable, count: number): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i <= count; i++) pts.push(evalArc(table, i / count));
  return pts;
}

/** Point-in-polygon test against the ribbon's outer silhouette (laneA + laneD). */
export function isPointInRibbon(state: RibbonState, x: number, y: number): boolean {
  const tableA = buildArcTable(state.laneA);
  const tableD = buildArcTable(state.laneD);
  const outer = [...sampleArcEdge(tableA, EDGE_SAMPLES), ...sampleArcEdge(tableD, EDGE_SAMPLES).reverse()];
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

/**
 * Finds the T-position (0=at the line, 1=initial stretch end) closest to
 * (x, y), for click-to-twist. Measures against the actual laneA-laneD
 * segment at each T (not just its midpoint), so a click anywhere across the
 * band's width - not only dead-center - still finds the T directly under it.
 */
export function closestTOnRibbon(state: RibbonState, x: number, y: number): number {
  const tableA = buildArcTable(state.laneA);
  const tableD = buildArcTable(state.laneD);
  let bestT = 0.5;
  let bestDist = Infinity;
  const samples = 100;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const left = evalArc(tableA, t);
    const right = evalArc(tableD, t);
    const dist = distToSegment(x, y, left.x, left.y, right.x, right.y);
    if (dist < bestDist) {
      bestDist = dist;
      bestT = t;
    }
  }
  return bestT;
}

export function defaultStretchVector(state: LineState, width: number, height: number): Point {
  const offset = Math.min(width, height) * 0.18;
  if (state.axis === 'row') return { x: 0, y: offset };
  if (state.axis === 'column') return { x: offset, y: 0 };
  const perp = perpDirection(state, { width, height });
  return { x: perp.x * offset, y: perp.y * offset };
}

export function defaultLanes(
  state: LineState,
  stretchVector: Point,
  width: number,
  height: number,
): Pick<RibbonState, 'laneA' | 'laneB' | 'laneC' | 'laneD'> {
  const dest = { width, height };
  const fracs: Array<[keyof Pick<RibbonState, 'laneA' | 'laneB' | 'laneC' | 'laneD'>, number]> = [
    ['laneA', 0],
    ['laneB', 0.25],
    ['laneC', 0.75],
    ['laneD', 1],
  ];
  const result = {} as Pick<RibbonState, 'laneA' | 'laneB' | 'laneC' | 'laneD'>;
  for (const [key, frac] of fracs) {
    const onLine = pointOnLineAtFrac(state, dest, frac);
    const far = { x: onLine.x + stretchVector.x, y: onLine.y + stretchVector.y };
    result[key] = [
      { id: `${key}-0`, s: 0, ...onLine },
      { id: `${key}-1`, s: 1, groupId: TERMINUS_GROUP_ID, ...far },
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
