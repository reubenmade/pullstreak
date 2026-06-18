import { nanoid } from 'nanoid';
import { pointOnLineAtFrac, TERMINUS_GROUP_ID } from './ribbon';
import type { Axis, EdgeNode, PresetName, RibbonState } from './types';

interface Point2 {
  x: number;
  y: number;
}

const LANE_INFO: Array<[key: 'laneA' | 'laneB' | 'laneC' | 'laneD', frac: number, centerOffset: number]> = [
  ['laneA', 0, -0.5],
  ['laneB', 0.25, -0.25],
  ['laneC', 0.75, 0.25],
  ['laneD', 1, 0.5],
];

/**
 * Builds all 4 lanes for a preset. Each lane bends/tapers in a local frame:
 * "along" = the stretch direction (perpendicular to the line), "perp" = the
 * original line's own direction. `centerOffset` lets outer lanes converge
 * (taper/pinch) or diverge differently from inner ones.
 */
export function buildPresetLanes(
  name: PresetName,
  axis: Axis,
  linePos: number,
  boundStart: number,
  boundEnd: number,
  width: number,
  height: number,
  stretchVector?: Point2,
): Pick<RibbonState, 'laneA' | 'laneB' | 'laneC' | 'laneD'> {
  const scale = Math.min(width, height);
  const dest = { width, height };
  const lineState = { axis, linePos, boundStart, boundEnd };
  const fallbackStretchDir: Point2 = axis === 'row' ? { x: 0, y: 1 } : { x: 1, y: 0 };
  const stretchLen = stretchVector ? Math.hypot(stretchVector.x, stretchVector.y) : 0;
  const baseLen = Math.max(24, stretchLen || scale * 0.35);
  const stretchDir: Point2 =
    stretchLen > 0.001
      ? { x: stretchVector!.x / stretchLen, y: stretchVector!.y / stretchLen }
      : fallbackStretchDir;
  const lineDir: Point2 = axis === 'row' ? { x: 1, y: 0 } : { x: 0, y: 1 };

  const result = {} as Pick<RibbonState, 'laneA' | 'laneB' | 'laneC' | 'laneD'>;

  for (const [key, frac, centerOffset] of LANE_INFO) {
    const onLine = pointOnLineAtFrac(lineState, dest, frac);
    const pt = (along: number, perp: number): Point2 => ({
      x: onLine.x + along * stretchDir.x + perp * lineDir.x,
      y: onLine.y + along * stretchDir.y + perp * lineDir.y,
    });
    const node = (s: number, along: number, perp: number): EdgeNode => ({
      id: nanoid(6),
      s,
      ...pt(along, perp),
    });

    let frames: EdgeNode[];
    switch (name) {
      case 'snap':
        frames = [node(0, 0, 0), node(1, baseLen, 0)];
        break;
      case 'swoosh':
        frames = [
          node(0, 0, 0),
          node(0.5, baseLen * 0.55, centerOffset * scale * 0.15),
          // pull outer lanes back toward center at the far end for a taper/pinch
          node(1, baseLen, centerOffset * -scale * 0.3),
        ];
        break;
      case 'wave':
        frames = [
          node(0, 0, 0),
          node(0.3, baseLen * 0.32, scale * 0.12),
          node(0.6, baseLen * 0.68, -scale * 0.12),
          node(1, baseLen, scale * 0.12),
        ];
        break;
      case 'spiral': {
        const pts: EdgeNode[] = [node(0, 0, 0)];
        const steps = 6;
        const turns = 1.2;
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          const ang = t * turns * Math.PI * 2;
          const rad = scale * 0.05 + t * scale * 0.18;
          pts.push(node(t, t * baseLen + Math.cos(ang) * rad * 0.3, Math.sin(ang) * rad + centerOffset * scale * 0.1));
        }
        frames = pts;
        break;
      }
      default:
        frames = [node(0, 0, 0), node(1, baseLen, 0)];
    }
    frames[frames.length - 1].groupId = TERMINUS_GROUP_ID;
    result[key] = frames;
  }

  return result;
}

export const PRESET_LIST: { name: PresetName; label: string }[] = [
  { name: 'snap', label: 'Snap' },
  { name: 'swoosh', label: 'Swoosh' },
  { name: 'wave', label: 'Wave' },
  { name: 'spiral', label: 'Spiral' },
];
