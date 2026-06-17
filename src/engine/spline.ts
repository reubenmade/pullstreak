export interface Point {
  x: number;
  y: number;
}

export interface PathSample {
  x: number;
  y: number;
  angle: number;
  /** 0..1 distance along the full path */
  s: number;
}

function catmullRom(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

/**
 * Samples a smooth Catmull-Rom spline through `nodes` at `count` evenly-spaced
 * (by arc length) points, returning position + tangent angle for each.
 * Falls back to a straight line if fewer than 2 nodes.
 */
export function sampleSplinePath(nodes: Point[], count: number): PathSample[] {
  if (nodes.length < 2) return [];
  if (nodes.length === 2) {
    const [a, b] = nodes;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const samples: PathSample[] = [];
    for (let i = 0; i < count; i++) {
      const s = i / (count - 1);
      samples.push({ x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s, angle, s });
    }
    return samples;
  }

  // Dense raw sampling across segments first, then resample by arc length.
  const segs = nodes.length - 1;
  const rawPerSeg = 24;
  const raw: Point[] = [];
  for (let seg = 0; seg < segs; seg++) {
    const p0 = nodes[Math.max(0, seg - 1)];
    const p1 = nodes[seg];
    const p2 = nodes[seg + 1];
    const p3 = nodes[Math.min(nodes.length - 1, seg + 2)];
    const steps = seg === segs - 1 ? rawPerSeg + 1 : rawPerSeg;
    for (let i = 0; i < steps; i++) {
      const t = i / rawPerSeg;
      raw.push(catmullRom(p0, p1, p2, p3, t));
    }
  }

  const cumLen: number[] = [0];
  for (let i = 1; i < raw.length; i++) {
    const dx = raw[i].x - raw[i - 1].x;
    const dy = raw[i].y - raw[i - 1].y;
    cumLen.push(cumLen[i - 1] + Math.hypot(dx, dy));
  }
  const total = cumLen[cumLen.length - 1] || 1;

  const samples: PathSample[] = [];
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    const target = (i / (count - 1)) * total;
    while (cursor < cumLen.length - 2 && cumLen[cursor + 1] < target) cursor++;
    const segStart = cumLen[cursor];
    const segEnd = cumLen[cursor + 1] ?? segStart;
    const segT = segEnd > segStart ? (target - segStart) / (segEnd - segStart) : 0;
    const a = raw[cursor];
    const b = raw[Math.min(cursor + 1, raw.length - 1)];
    const x = a.x + (b.x - a.x) * segT;
    const y = a.y + (b.y - a.y) * segT;
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    samples.push({ x, y, angle, s: i / (count - 1) });
  }
  return samples;
}

export interface SNode extends Point {
  s: number;
}

/**
 * Evaluates a Catmull-Rom spline through nodes that carry their own fixed
 * parametric position `s` (rather than being evenly spaced). Nodes must be
 * sorted by `s` ascending and cover the full 0..1 range.
 */
export function evalSplineAtS(nodes: SNode[], queryS: number): Point {
  if (nodes.length === 0) return { x: 0, y: 0 };
  if (nodes.length === 1) return { x: nodes[0].x, y: nodes[0].y };
  if (nodes.length === 2) {
    // Plain lerp - Catmull-Rom with a duplicated tangent at both ends eases
    // in/out (zero speed at the endpoints) instead of moving at constant
    // speed, which desyncs from the near edge's uniform parametrization and
    // makes the perpendicular connectors fan instead of staying parallel.
    const [a, b] = nodes;
    const t = Math.min(1, Math.max(0, queryS));
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }

  let i = 0;
  while (i < nodes.length - 2 && nodes[i + 1].s <= queryS) i++;
  const p1 = nodes[i];
  const p2 = nodes[i + 1] ?? p1;
  const p0 = nodes[i - 1] ?? p1;
  const p3 = nodes[i + 2] ?? p2;

  const span = p2.s - p1.s;
  const t = span > 0 ? (queryS - p1.s) / span : 0;
  return catmullRom(p0, p1, p2, p3, Math.min(1, Math.max(0, t)));
}
