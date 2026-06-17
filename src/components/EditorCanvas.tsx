import { useEffect, useRef } from 'react';
import { evalEdgeAtS, renderFrame, stretchHandlePosition } from '../engine/ribbon';
import type { EdgeNode, RibbonState } from '../engine/types';
import { usePixelStretchStore, type LaneKey } from '../state/store';

export type EditPhase = 'line' | 'shape';

interface Props {
  phase: EditPhase;
}

interface Handle {
  lane: LaneKey;
  id: string;
  x: number;
  y: number;
  draggable: boolean;
}

function clientToCanvasCoords(
  e: { clientX: number; clientY: number },
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
) {
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / width, rect.height / height);
  const contentWidth = width * scale;
  const contentHeight = height * scale;
  const offsetX = (rect.width - contentWidth) / 2;
  const offsetY = (rect.height - contentHeight) / 2;
  const x = (e.clientX - rect.left - offsetX) / scale;
  const y = (e.clientY - rect.top - offsetY) / scale;
  return { x, y };
}

function getHandles(ribbon: RibbonState): Handle[] {
  const handles: Handle[] = [];
  for (const n of ribbon.laneA) {
    handles.push({ lane: 'laneA', id: n.id, x: n.x, y: n.y, draggable: n.s !== 0 });
  }
  for (const n of ribbon.laneD) {
    handles.push({ lane: 'laneD', id: n.id, x: n.x, y: n.y, draggable: n.s !== 0 });
  }
  for (const n of ribbon.laneB) {
    if (n.s !== 0 && n.s !== 1) handles.push({ lane: 'laneB', id: n.id, x: n.x, y: n.y, draggable: true });
  }
  for (const n of ribbon.laneC) {
    if (n.s !== 0 && n.s !== 1) handles.push({ lane: 'laneC', id: n.id, x: n.x, y: n.y, draggable: true });
  }
  return handles;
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
    } else {
      const x = ribbon.linePos * width;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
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

    // stretch handle: sets the pre-warp length & direction of the ribbon
    const stretchPt = stretchHandlePosition(ribbon);
    ctx.beginPath();
    ctx.moveTo(startPt.x, startPt.y);
    ctx.lineTo(stretchPt.x, stretchPt.y);
    ctx.lineTo(endPt.x, endPt.y);
    ctx.strokeStyle = 'rgba(255,59,107,0.6)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(stretchPt.x, stretchPt.y, draggingId === 'stretch' ? 16 : 13, 0, Math.PI * 2);
    ctx.fillStyle = draggingId === 'stretch' ? '#ffd23b' : '#ff3b6b';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(0,0,0,0.4)';
    ctx.stroke();
  } else {
    drawCurve(ctx, ribbon.laneA, 'rgba(255,255,255,0.4)', 2);
    drawCurve(ctx, ribbon.laneB, 'rgba(255,255,255,0.2)', 1);
    drawCurve(ctx, ribbon.laneC, 'rgba(255,255,255,0.2)', 1);
    drawCurve(ctx, ribbon.laneD, 'rgba(255,255,255,0.7)', 1.5);

    for (const h of getHandles(ribbon)) {
      const isDragging = h.id === draggingId;
      ctx.beginPath();
      const r = !h.draggable ? 6 : isDragging ? 14 : 11;
      ctx.arc(h.x, h.y, r, 0, Math.PI * 2);
      ctx.fillStyle = !h.draggable
        ? 'rgba(255,255,255,0.6)'
        : isDragging
          ? '#ffd23b'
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

  const image = usePixelStretchStore((s) => s.image);
  const canvasWidth = usePixelStretchStore((s) => s.canvasWidth);
  const canvasHeight = usePixelStretchStore((s) => s.canvasHeight);
  const ribbon = usePixelStretchStore((s) => s.ribbon);
  const setLinePos = usePixelStretchStore((s) => s.setLinePos);
  const setBounds = usePixelStretchStore((s) => s.setBounds);
  const setStretchHandle = usePixelStretchStore((s) => s.setStretchHandle);
  const updateNodePosition = usePixelStretchStore((s) => s.updateNodePosition);
  const addCrossSectionAt = usePixelStretchStore((s) => s.addCrossSectionAt);
  const commitInteraction = usePixelStretchStore((s) => s.commitInteraction);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderFrame(ctx, image, ribbon, canvasWidth, canvasHeight);
    drawOverlay(ctx, ribbon, canvasWidth, canvasHeight, phase, draggingRef.current);
  }, [image, ribbon, canvasWidth, canvasHeight, phase]);

  function lineHandleHitTest(x: number, y: number): 'bound-start' | 'bound-end' | 'stretch' | null {
    const radius = Math.max(20, Math.min(canvasWidth, canvasHeight) * 0.045);
    const stretchPt = stretchHandlePosition(ribbon);
    if (Math.hypot(stretchPt.x - x, stretchPt.y - y) <= radius) return 'stretch';
    const startPt = evalEdgeAtS(ribbon.laneA, 0);
    const endPt = evalEdgeAtS(ribbon.laneD, 0);
    if (Math.hypot(startPt.x - x, startPt.y - y) <= radius) return 'bound-start';
    if (Math.hypot(endPt.x - x, endPt.y - y) <= radius) return 'bound-end';
    return null;
  }

  function findNearestHandle(x: number, y: number): { lane: LaneKey; id: string } | null {
    const radius = Math.max(20, Math.min(canvasWidth, canvasHeight) * 0.045);
    let best: { lane: LaneKey; id: string; dist: number } | null = null;
    for (const h of getHandles(ribbon)) {
      if (!h.draggable) continue;
      const dist = Math.hypot(h.x - x, h.y - y);
      if (dist <= radius && (!best || dist < best.dist)) best = { lane: h.lane, id: h.id, dist };
    }
    return best;
  }

  function moveBoundHandle(handle: 'bound-start' | 'bound-end', x: number, y: number) {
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
      if (handle === 'stretch') {
        draggingRef.current = 'stretch';
        setStretchHandle(x, y);
      } else if (handle) {
        draggingRef.current = handle;
        moveBoundHandle(handle, x, y);
      } else {
        draggingRef.current = 'line';
        const pos = ribbon.axis === 'row' ? y / canvasHeight : x / canvasWidth;
        setLinePos(Math.min(1, Math.max(0, pos)));
      }
    } else {
      const hit = findNearestHandle(x, y);
      if (hit) {
        draggingRef.current = hit.id;
        draggingLaneRef.current = hit.lane;
        updateNodePosition(hit.lane, hit.id, x, y);
      } else {
        addCrossSectionAt(x, y);
      }
    }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas || !draggingRef.current) return;
    const { x, y } = clientToCanvasCoords(e, canvas, canvasWidth, canvasHeight);

    if (phase === 'line') {
      if (draggingRef.current === 'stretch') {
        setStretchHandle(x, y);
      } else if (draggingRef.current === 'bound-start' || draggingRef.current === 'bound-end') {
        moveBoundHandle(draggingRef.current, x, y);
      } else if (draggingRef.current === 'line') {
        const pos = ribbon.axis === 'row' ? y / canvasHeight : x / canvasWidth;
        setLinePos(Math.min(1, Math.max(0, pos)));
      }
    } else if (draggingLaneRef.current) {
      updateNodePosition(draggingLaneRef.current, draggingRef.current, x, y);
    }
  }

  function handlePointerUp() {
    if (draggingRef.current) commitInteraction();
    draggingRef.current = null;
    draggingLaneRef.current = null;
  }

  return (
    <div className="editor-canvas-wrap">
      <canvas
        ref={canvasRef}
        width={canvasWidth}
        height={canvasHeight}
        className="editor-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />
    </div>
  );
}
