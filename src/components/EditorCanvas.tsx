import { useEffect, useRef } from 'react';
import {
  defaultStretchVector,
  distToSegment,
  evalEdgeAtS,
  pointOnLineAtFrac,
  renderFrame,
  stretchHandlePosition,
} from '../engine/ribbon';
import type { EdgeNode, RibbonState } from '../engine/types';
import { track } from '../lib/analytics';
import { usePixelStretchStore, type LaneKey, type RibbonSide } from '../state/store';

export type EditPhase = 'line' | 'shape';

interface Props {
  phase: EditPhase;
}

interface Handle {
  side: RibbonSide;
  lane: LaneKey;
  id: string;
  x: number;
  y: number;
  draggable: boolean;
}

function displayScale(canvas: HTMLCanvasElement, width: number, height: number) {
  const rect = canvas.getBoundingClientRect();
  return Math.min(rect.width / width, rect.height / height) || 1;
}

function clientToCanvasCoords(
  e: { clientX: number; clientY: number },
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
) {
  const rect = canvas.getBoundingClientRect();
  const scale = displayScale(canvas, width, height);
  const contentWidth = width * scale;
  const contentHeight = height * scale;
  const offsetX = (rect.width - contentWidth) / 2;
  const offsetY = (rect.height - contentHeight) / 2;
  const x = (e.clientX - rect.left - offsetX) / scale;
  const y = (e.clientY - rect.top - offsetY) / scale;
  return { x, y };
}

// Touch targets are sized in displayed CSS pixels (roughly Apple/Material's
// ~44px minimum), then converted to canvas-space units via the current
// display scale. Sizing this off canvasWidth/canvasHeight instead (the
// internal working resolution, up to 1600px) made targets shrink well below
// any usable size once a high-res photo got scaled down to fit a phone
// screen.
const TOUCH_TARGET_CSS_PX = 28;

function getHandles(ribbon: RibbonState, side: RibbonSide): Handle[] {
  const handles: Handle[] = [];
  for (const n of ribbon.laneA) {
    handles.push({ side, lane: 'laneA', id: n.id, x: n.x, y: n.y, draggable: n.s !== 0 });
  }
  for (const n of ribbon.laneD) {
    handles.push({ side, lane: 'laneD', id: n.id, x: n.x, y: n.y, draggable: n.s !== 0 });
  }
  for (const n of ribbon.laneB) {
    if (n.s !== 0) handles.push({ side, lane: 'laneB', id: n.id, x: n.x, y: n.y, draggable: true });
  }
  for (const n of ribbon.laneC) {
    if (n.s !== 0) handles.push({ side, lane: 'laneC', id: n.id, x: n.x, y: n.y, draggable: true });
  }
  return handles;
}

interface RungPoint {
  lane: LaneKey;
  id: string;
  x: number;
  y: number;
}

interface Rung {
  side: RibbonSide;
  groupId: string;
  pts: RungPoint[];
}

const RUNG_LANE_ORDER: LaneKey[] = ['laneA', 'laneB', 'laneC', 'laneD'];

function getGroupRungs(ribbon: RibbonState, side: RibbonSide): Rung[] {
  const groupIds = new Set<string>();
  for (const n of ribbon.laneA) if (n.groupId) groupIds.add(n.groupId);
  const rungs: Rung[] = [];
  for (const groupId of groupIds) {
    const pts: RungPoint[] = [];
    for (const key of RUNG_LANE_ORDER) {
      const node = ribbon[key].find((n) => n.groupId === groupId);
      if (!node) break;
      pts.push({ lane: key, id: node.id, x: node.x, y: node.y });
    }
    if (pts.length === RUNG_LANE_ORDER.length) rungs.push({ side, groupId, pts });
  }
  return rungs;
}

// Dedicated grab handle for moving an entire cross-section (the rung
// connecting its 4 dots) - extended in line with the rung itself, past
// whichever of its two ends has more clearance from the canvas edges,
// rather than perpendicular to it.
const RUNG_MOVE_GAP = 12;
const RUNG_MOVE_REACH = 40;

function rungMoveHandlePosition(
  rung: Rung,
  width: number,
  height: number,
): { point: { x: number; y: number }; anchor: { x: number; y: number } } {
  const p0 = rung.pts[0];
  const p3 = rung.pts[rung.pts.length - 1];
  const dx = p3.x - p0.x;
  const dy = p3.y - p0.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const reach = RUNG_MOVE_GAP + RUNG_MOVE_REACH;
  const pastEnd = { x: p3.x + ux * reach, y: p3.y + uy * reach };
  const pastStart = { x: p0.x - ux * reach, y: p0.y - uy * reach };
  const clearance = (p: { x: number; y: number }) => Math.min(p.x, width - p.x, p.y, height - p.y);
  return clearance(pastEnd) >= clearance(pastStart) ? { point: pastEnd, anchor: p3 } : { point: pastStart, anchor: p0 };
}

function drawMoveIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = '#0b0b0d';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  for (const [dx, dy] of [
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0],
  ]) {
    const tipX = dx * size;
    const tipY = dy * size;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    const angle = Math.atan2(dy, dx);
    const ah = size * 0.4;
    ctx.beginPath();
    ctx.moveTo(tipX - ah * Math.cos(angle - 0.5), tipY - ah * Math.sin(angle - 0.5));
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(tipX - ah * Math.cos(angle + 0.5), tipY - ah * Math.sin(angle + 0.5));
    ctx.stroke();
  }
  ctx.restore();
}

function drawCurve(ctx: CanvasRenderingContext2D, nodes: EdgeNode[], style: string, width: number) {
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.beginPath();
  for (let i = 0; i <= 60; i++) {
    const s = i / 60;
    const p = evalEdgeAtS(nodes, s);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
}

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  ribbon: RibbonState,
  secondaryRibbon: RibbonState | null,
  width: number,
  height: number,
  phase: EditPhase,
  draggingId: string | null,
) {
  ctx.save();
  if (phase === 'line') {
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    if (ribbon.axis === 'row') {
      const y = ribbon.linePos * height;
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    } else if (ribbon.axis === 'column') {
      const x = ribbon.linePos * width;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    } else {
      // Extrapolate well past the canvas edges along the line's own angle.
      const a = pointOnLineAtFrac(ribbon, { width, height }, -4);
      const b = pointOnLineAtFrac(ribbon, { width, height }, 5);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    const startPt = evalEdgeAtS(ribbon.laneA, 0);
    const endPt = evalEdgeAtS(ribbon.laneD, 0);
    ctx.strokeStyle = '#ffd23b';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(startPt.x, startPt.y);
    ctx.lineTo(endPt.x, endPt.y);
    ctx.stroke();

    for (const [pt, id] of [
      [startPt, 'bound-start'],
      [endPt, 'bound-end'],
    ] as const) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, draggingId === id ? 14 : 11, 0, Math.PI * 2);
      ctx.fillStyle = draggingId === id ? '#ff3b6b' : '#ffd23b';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.stroke();
    }

    // stretch handle: 1D slider, strictly perpendicular to the line - just
    // how far the ribbon reaches, no direction/taper until the warp screen
    const lineMid = pointOnLineAtFrac(ribbon, { width, height }, 0.5);
    const stretchPt = stretchHandlePosition(ribbon);
    // Before a secondary ribbon exists there's nothing real to grab yet, but
    // the handle still needs a default spot to start a drag from. This uses
    // the same fixed default offset the primary handle starts at (mirrored
    // to the opposite side of the line) rather than tracking the primary
    // handle's actual current length - the two are meant to be independently
    // draggable, so pulling one shouldn't visually drag the other's resting
    // position around. Placing it exactly on the line itself (the old
    // behavior) caused a different bug: it became a dead zone that ate
    // clicks meant for dragging the whole line.
    const defaultOffset = defaultStretchVector(ribbon, width, height);
    const mirrorPt = secondaryRibbon
      ? stretchHandlePosition(secondaryRibbon)
      : { x: lineMid.x - defaultOffset.x, y: lineMid.y - defaultOffset.y };
    ctx.beginPath();
    ctx.moveTo(lineMid.x, lineMid.y);
    ctx.lineTo(stretchPt.x, stretchPt.y);
    ctx.moveTo(lineMid.x, lineMid.y);
    ctx.lineTo(mirrorPt.x, mirrorPt.y);
    ctx.strokeStyle = 'rgba(255,59,107,0.6)';
    ctx.lineWidth = 2;
    ctx.stroke();
    const stretchLabel = ribbon.axis === 'row' ? '↓' : ribbon.axis === 'column' ? '→' : '⤢';
    const mirrorLabel = ribbon.axis === 'row' ? '↑' : ribbon.axis === 'column' ? '←' : '⤢';
    const stretchHandles: [{ x: number; y: number }, string, string][] = [
      [stretchPt, 'stretch-primary', stretchLabel],
      [mirrorPt, 'stretch-mirror', mirrorLabel],
    ];
    for (const [pt, id, label] of stretchHandles) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, draggingId === id ? 16 : 13, 0, Math.PI * 2);
      ctx.fillStyle = draggingId === id ? '#ffd23b' : '#ff3b6b';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.stroke();
      ctx.fillStyle = '#0b0b0d';
      ctx.font = 'bold 18px Archivo, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, pt.x, pt.y + 0.5);
    }
  } else {
    if (secondaryRibbon) {
      drawCurve(ctx, secondaryRibbon.laneA, 'rgba(199,251,58,0.32)', 2);
      drawCurve(ctx, secondaryRibbon.laneB, 'rgba(199,251,58,0.18)', 1);
      drawCurve(ctx, secondaryRibbon.laneC, 'rgba(199,251,58,0.18)', 1);
      drawCurve(ctx, secondaryRibbon.laneD, 'rgba(199,251,58,0.46)', 1.5);
    }
    drawCurve(ctx, ribbon.laneA, 'rgba(255,255,255,0.4)', 2);
    drawCurve(ctx, ribbon.laneB, 'rgba(255,255,255,0.2)', 1);
    drawCurve(ctx, ribbon.laneC, 'rgba(255,255,255,0.2)', 1);
    drawCurve(ctx, ribbon.laneD, 'rgba(255,255,255,0.7)', 1.5);

    const rungs = [
      ...(secondaryRibbon ? getGroupRungs(secondaryRibbon, 'secondary') : []),
      ...getGroupRungs(ribbon, 'primary'),
    ];
    for (const rung of rungs) {
      const isDragging = draggingId === `rung:${rung.side}:${rung.groupId}`;
      ctx.beginPath();
      ctx.moveTo(rung.pts[0].x, rung.pts[0].y);
      for (let i = 1; i < rung.pts.length; i++) ctx.lineTo(rung.pts[i].x, rung.pts[i].y);
      ctx.strokeStyle = isDragging ? 'rgba(255,210,59,0.9)' : 'rgba(255,255,255,0.55)';
      ctx.lineWidth = isDragging ? 3 : 2;
      ctx.stroke();

      // Dedicated "move this whole set" handle - dragging the rung line
      // itself already does this, but it's thin and easy to miss between
      // the 4 dots. Extends in line with the rung, past whichever end has
      // more room, rather than crowding the dots perpendicular to it.
      const { point: movePt, anchor } = rungMoveHandlePosition(rung, width, height);
      ctx.beginPath();
      ctx.moveTo(anchor.x, anchor.y);
      ctx.lineTo(movePt.x, movePt.y);
      ctx.strokeStyle = isDragging ? 'rgba(255,210,59,0.6)' : 'rgba(245,245,242,0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(movePt.x, movePt.y, isDragging ? 17 : 14, 0, Math.PI * 2);
      ctx.fillStyle = isDragging ? '#ffd23b' : 'rgba(245,245,242,0.94)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.stroke();
      drawMoveIcon(ctx, movePt.x, movePt.y, isDragging ? 7 : 6);
    }

    const handles = [
      ...(secondaryRibbon ? getHandles(secondaryRibbon, 'secondary') : []),
      ...getHandles(ribbon, 'primary'),
    ];
    for (const h of handles) {
      const handleId = `${h.side}:${h.id}`;
      const isDragging = handleId === draggingId;
      ctx.beginPath();
      const r = !h.draggable ? 6 : isDragging ? 14 : 11;
      ctx.arc(h.x, h.y, r, 0, Math.PI * 2);
      ctx.fillStyle = !h.draggable
        ? 'rgba(255,255,255,0.6)'
        : isDragging
          ? '#ffd23b'
          : h.side === 'secondary'
            ? '#c7fb3a'
            : '#ff3b6b';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function EditorCanvas({ phase }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const draggingRef = useRef<string | null>(null);
  const draggingLaneRef = useRef<LaneKey | null>(null);
  const draggingGroupRef = useRef<{ side: RibbonSide; groupId: string } | null>(null);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const pendingMoveRef = useRef<{ x: number; y: number } | null>(null);
  const rafIdRef = useRef<number | null>(null);

  const image = usePixelStretchStore((s) => s.image);
  const subjectImage = usePixelStretchStore((s) => s.subjectImage);
  const canvasWidth = usePixelStretchStore((s) => s.canvasWidth);
  const canvasHeight = usePixelStretchStore((s) => s.canvasHeight);
  const ribbon = usePixelStretchStore((s) => s.ribbon);
  const secondaryRibbon = usePixelStretchStore((s) => s.secondaryRibbon);
  const ribbonOpacity = usePixelStretchStore((s) => s.ribbonOpacity);
  const ribbonLayerMode = usePixelStretchStore((s) => s.ribbonLayerMode);
  const setLinePos = usePixelStretchStore((s) => s.setLinePos);
  const setBounds = usePixelStretchStore((s) => s.setBounds);
  const setCustomEndpoint = usePixelStretchStore((s) => s.setCustomEndpoint);
  const translateCustomLine = usePixelStretchStore((s) => s.translateCustomLine);
  const setStretchLength = usePixelStretchStore((s) => s.setStretchLength);
  const setMirrorStretchLength = usePixelStretchStore((s) => s.setMirrorStretchLength);
  const updateNodePosition = usePixelStretchStore((s) => s.updateNodePosition);
  const addCrossSectionAt = usePixelStretchStore((s) => s.addCrossSectionAt);
  const moveCrossSectionGroup = usePixelStretchStore((s) => s.moveCrossSectionGroup);
  const removeCrossSectionGroup = usePixelStretchStore((s) => s.removeCrossSectionGroup);
  const commitInteraction = usePixelStretchStore((s) => s.commitInteraction);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderFrame(ctx, image, ribbon, canvasWidth, canvasHeight, {
      ribbonOpacity,
      ribbonLayerMode,
      subjectImage,
      secondaryRibbon,
    });
    drawOverlay(ctx, ribbon, secondaryRibbon, canvasWidth, canvasHeight, phase, draggingRef.current);
  }, [image, ribbon, secondaryRibbon, canvasWidth, canvasHeight, phase, ribbonOpacity, ribbonLayerMode, subjectImage]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current != null) cancelAnimationFrame(rafIdRef.current);
    };
  }, []);

  function hitRadius(): number {
    const canvas = canvasRef.current;
    const scale = canvas ? displayScale(canvas, canvasWidth, canvasHeight) : 1;
    return Math.max(20, TOUCH_TARGET_CSS_PX / scale);
  }

  // Deliberately tighter than hitRadius(): on the line-pick screen, "drag
  // the whole line" should be the default gesture almost everywhere on
  // screen. The touch-target-inflated radius used for shape-phase's many
  // scattered handles is generous enough that, on a short bound segment, it
  // can cover the entire segment from both ends - leaving no room for a
  // whole-line drag to ever win and making every tap near the line grab a
  // dot instead. This radius only needs to cover the drawn dot itself.
  function linePointRadius(): number {
    const canvas = canvasRef.current;
    const scale = canvas ? displayScale(canvas, canvasWidth, canvasHeight) : 1;
    return Math.max(10, 16 / scale);
  }

  function lineHandleHitTest(x: number, y: number): 'bound-start' | 'bound-end' | 'stretch-primary' | 'stretch-mirror' | null {
    const radius = linePointRadius();
    const dest = { width: canvasWidth, height: canvasHeight };
    const lineMid = pointOnLineAtFrac(ribbon, dest, 0.5);
    const stretchPt = stretchHandlePosition(ribbon);
    if (Math.hypot(stretchPt.x - x, stretchPt.y - y) <= radius) return 'stretch-primary';
    // Mirrors drawOverlay's default mirror-handle position when no secondary
    // ribbon exists yet, so there's always something to grab to start one.
    const defaultOffset = defaultStretchVector(ribbon, canvasWidth, canvasHeight);
    const mirrorPt = secondaryRibbon
      ? stretchHandlePosition(secondaryRibbon)
      : { x: lineMid.x - defaultOffset.x, y: lineMid.y - defaultOffset.y };
    if (Math.hypot(mirrorPt.x - x, mirrorPt.y - y) <= radius) return 'stretch-mirror';
    const startPt = evalEdgeAtS(ribbon.laneA, 0);
    const endPt = evalEdgeAtS(ribbon.laneD, 0);
    if (Math.hypot(startPt.x - x, startPt.y - y) <= radius) return 'bound-start';
    if (Math.hypot(endPt.x - x, endPt.y - y) <= radius) return 'bound-end';
    return null;
  }

  function findNearestHandle(x: number, y: number): { side: RibbonSide; lane: LaneKey; id: string } | null {
    const radius = hitRadius();
    let best: { side: RibbonSide; lane: LaneKey; id: string; dist: number } | null = null;
    const handles = [
      ...(secondaryRibbon ? getHandles(secondaryRibbon, 'secondary') : []),
      ...getHandles(ribbon, 'primary'),
    ];
    for (const h of handles) {
      if (!h.draggable) continue;
      const dist = Math.hypot(h.x - x, h.y - y);
      if (dist <= radius && (!best || dist < best.dist)) best = { side: h.side, lane: h.lane, id: h.id, dist };
    }
    return best;
  }

  // findNearestHandle and the rung move-handle both use the same
  // touch-target-inflated hitRadius(), and the move handle sits only
  // ~50 canvas px past the rung's own endpoint dot - well inside that dot's
  // radius on a typically-scaled-down mobile display. Checking dot hits
  // first (as two separate sequential checks) meant the dot always won
  // before the rung handle was ever considered, making it ungrabbable.
  // Comparing every candidate's actual distance and taking the closest one
  // fixes that regardless of how the radius happens to scale.
  type ShapeHit = { kind: 'dot'; side: RibbonSide; lane: LaneKey; id: string } | { kind: 'rung'; side: RibbonSide; groupId: string };

  function findShapeHit(x: number, y: number): ShapeHit | null {
    const radius = hitRadius();
    const candidates: { hit: ShapeHit; dist: number }[] = [];

    const handles = [
      ...(secondaryRibbon ? getHandles(secondaryRibbon, 'secondary') : []),
      ...getHandles(ribbon, 'primary'),
    ];
    for (const h of handles) {
      if (!h.draggable) continue;
      candidates.push({ dist: Math.hypot(h.x - x, h.y - y), hit: { kind: 'dot', side: h.side, lane: h.lane, id: h.id } });
    }

    const rungs = [
      ...(secondaryRibbon ? getGroupRungs(secondaryRibbon, 'secondary') : []),
      ...getGroupRungs(ribbon, 'primary'),
    ];
    for (const rung of rungs) {
      const { point: movePt } = rungMoveHandlePosition(rung, canvasWidth, canvasHeight);
      candidates.push({ dist: Math.hypot(movePt.x - x, movePt.y - y), hit: { kind: 'rung', side: rung.side, groupId: rung.groupId } });
    }
    // The dedicated handle above is the only way to move a whole set now -
    // tapping anywhere else along its connecting line instead snaps to
    // whichever of its 4 dots is actually nearest, rather than grabbing the
    // whole set.
    for (const rung of rungs) {
      const nearLine = rung.pts.some(
        (p, i) => i < rung.pts.length - 1 && distToSegment(x, y, p.x, p.y, rung.pts[i + 1].x, rung.pts[i + 1].y) <= radius,
      );
      if (!nearLine) continue;
      let nearest = rung.pts[0];
      let nearestDist = Math.hypot(nearest.x - x, nearest.y - y);
      for (const p of rung.pts) {
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < nearestDist) {
          nearest = p;
          nearestDist = d;
        }
      }
      candidates.push({ dist: nearestDist, hit: { kind: 'dot', side: rung.side, lane: nearest.lane, id: nearest.id } });
    }

    let best: { hit: ShapeHit; dist: number } | null = null;
    for (const c of candidates) {
      if (c.dist <= radius && (!best || c.dist < best.dist)) best = c;
    }
    return best ? best.hit : null;
  }

  function moveBoundHandle(handle: 'bound-start' | 'bound-end', x: number, y: number) {
    if (ribbon.axis === 'custom') {
      setCustomEndpoint(handle === 'bound-start' ? 'start' : 'end', x / canvasWidth, y / canvasHeight);
      return;
    }
    const pos = ribbon.axis === 'row' ? x / canvasWidth : y / canvasHeight;
    const clamped = Math.min(1, Math.max(0, pos));
    if (handle === 'bound-start') setBounds(clamped, ribbon.boundEnd);
    else setBounds(ribbon.boundStart, clamped);
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    const { x, y } = clientToCanvasCoords(e, canvas, canvasWidth, canvasHeight);

    if (phase === 'line') {
      const handle = lineHandleHitTest(x, y);
      if (handle === 'stretch-primary') {
        draggingRef.current = 'stretch-primary';
        setStretchLength(x, y);
      } else if (handle === 'stretch-mirror') {
        draggingRef.current = 'stretch-mirror';
        setMirrorStretchLength(x, y);
      } else if (handle) {
        draggingRef.current = handle;
        moveBoundHandle(handle, x, y);
      } else {
        draggingRef.current = 'line';
        if (ribbon.axis === 'custom') {
          // Custom has no single scalar position to jump to - the drag is
          // delta-based, so just record the start point and wait for moves.
          lastPointRef.current = { x, y };
        } else {
          const pos = ribbon.axis === 'row' ? y / canvasHeight : x / canvasWidth;
          setLinePos(Math.min(1, Math.max(0, pos)));
        }
      }
    } else {
      const hit = findShapeHit(x, y);
      if (hit?.kind === 'dot') {
        draggingRef.current = `${hit.side}:${hit.id}`;
        draggingLaneRef.current = hit.lane;
        updateNodePosition(hit.side, hit.lane, hit.id, x, y);
      } else if (hit?.kind === 'rung') {
        draggingRef.current = `rung:${hit.side}:${hit.groupId}`;
        draggingGroupRef.current = { side: hit.side, groupId: hit.groupId };
        lastPointRef.current = { x, y };
      } else {
        addCrossSectionAt(x, y);
      }
    }
  }

  function applyMove(x: number, y: number) {
    if (phase === 'line') {
      if (draggingRef.current === 'stretch-primary') {
        setStretchLength(x, y);
      } else if (draggingRef.current === 'stretch-mirror') {
        setMirrorStretchLength(x, y);
      } else if (draggingRef.current === 'bound-start' || draggingRef.current === 'bound-end') {
        moveBoundHandle(draggingRef.current, x, y);
      } else if (draggingRef.current === 'line') {
        if (ribbon.axis === 'custom') {
          const last = lastPointRef.current ?? { x, y };
          translateCustomLine(x - last.x, y - last.y);
          lastPointRef.current = { x, y };
        } else {
          const pos = ribbon.axis === 'row' ? y / canvasHeight : x / canvasWidth;
          setLinePos(Math.min(1, Math.max(0, pos)));
        }
      }
    } else if (draggingGroupRef.current) {
      const last = lastPointRef.current ?? { x, y };
      moveCrossSectionGroup(draggingGroupRef.current.side, draggingGroupRef.current.groupId, x - last.x, y - last.y);
      lastPointRef.current = { x, y };
    } else if (draggingLaneRef.current) {
      const [side, id] = draggingRef.current!.split(':') as [RibbonSide, string];
      updateNodePosition(side, draggingLaneRef.current, id, x, y);
    }
  }

  function handleDoubleClick(e: React.MouseEvent<HTMLCanvasElement>) {
    if (phase !== 'shape') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { x, y } = clientToCanvasCoords(e, canvas, canvasWidth, canvasHeight);
    const hit = findNearestHandle(x, y);
    if (!hit) return;
    const target = hit.side === 'primary' ? ribbon : secondaryRibbon;
    const node = target?.[hit.lane].find((n) => n.id === hit.id);
    if (node?.groupId) removeCrossSectionGroup(hit.side, node.groupId);
  }

  // Native pointermove can fire faster than the display can actually paint
  // (especially the heavy ribbon-mesh redraw). Coalescing to one store
  // update per animation frame means a burst of events between two paints
  // collapses into the single most-recent position instead of recomputing
  // and redrawing the ribbon once per event.
  function flushPendingMove() {
    if (rafIdRef.current != null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    const pending = pendingMoveRef.current;
    if (pending) {
      pendingMoveRef.current = null;
      applyMove(pending.x, pending.y);
    }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas || !draggingRef.current) return;
    pendingMoveRef.current = clientToCanvasCoords(e, canvas, canvasWidth, canvasHeight);
    if (rafIdRef.current == null) {
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        const pending = pendingMoveRef.current;
        pendingMoveRef.current = null;
        if (pending) applyMove(pending.x, pending.y);
      });
    }
  }

  function handlePointerUp() {
    flushPendingMove();
    if (draggingRef.current) {
      if (draggingRef.current === 'stretch-primary' || draggingRef.current === 'stretch-mirror') {
        track('editor_ribbon_stretched', {
          axis: ribbon.axis,
          side: draggingRef.current === 'stretch-primary' ? 'primary' : 'secondary',
          mirrored: Boolean(secondaryRibbon),
        });
      }
      commitInteraction();
    }
    draggingRef.current = null;
    draggingLaneRef.current = null;
    draggingGroupRef.current = null;
    lastPointRef.current = null;
  }

  return (
    <div className={`editor-canvas-wrap${phase === 'shape' ? ' editor-canvas-wrap--shape' : ''}`}>
      <canvas
        ref={canvasRef}
        width={canvasWidth}
        height={canvasHeight}
        className="editor-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
      />
    </div>
  );
}
