import { nanoid } from 'nanoid';
import type { Axis, EdgeNode, PresetName } from './types';

/**
 * Builds rail100 (the far/outer edge) control points in a local frame:
 * "along" = direction along the sampled line segment, "perp" = perpendicular
 * distance from the line (the stretch/warp direction). rail0 stays the
 * default straight line; rail25/rail75 get derived from the two by the
 * caller. Works regardless of where the line sits.
 */
export function buildPresetRail100(
  name: PresetName,
  axis: Axis,
  linePos: number,
  boundStart: number,
  boundEnd: number,
  width: number,
  height: number,
): EdgeNode[] {
  const scale = Math.min(width, height);
  const lineCoord = linePos * (axis === 'row' ? height : width);
  const segStart = (axis === 'row' ? boundStart * width : boundStart * height);
  const segEnd = (axis === 'row' ? boundEnd * width : boundEnd * height);

  const pt = (s: number, perp: number): Point2 => {
    const along = segStart + s * (segEnd - segStart);
    return axis === 'row' ? { x: along, y: lineCoord + perp } : { x: lineCoord + perp, y: along };
  };

  const node = (s: number, perp: number): EdgeNode => ({ id: nanoid(6), s, ...pt(s, perp) });

  switch (name) {
    case 'snap':
      return [node(0, scale * 0.18), node(1, scale * 0.18)];
    case 'swoosh':
      return [
        node(0, scale * 0.16),
        node(0.45, scale * 0.32),
        node(1, scale * 0.55),
      ];
    case 'wave':
      return [
        node(0, scale * 0.15),
        node(0.25, scale * 0.32),
        node(0.5, scale * 0.1),
        node(0.75, scale * 0.32),
        node(1, scale * 0.15),
      ];
    case 'spiral':
      return [
        node(0, scale * 0.12),
        node(0.3, scale * 0.5),
        node(0.55, scale * 0.2),
        node(0.78, scale * 0.45),
        node(1, scale * 0.3),
      ];
    default:
      return [node(0, scale * 0.18), node(1, scale * 0.18)];
  }
}

interface Point2 {
  x: number;
  y: number;
}

export const PRESET_LIST: { name: PresetName; label: string }[] = [
  { name: 'snap', label: 'Snap' },
  { name: 'swoosh', label: 'Swoosh' },
  { name: 'wave', label: 'Wave' },
  { name: 'spiral', label: 'Spiral' },
];
