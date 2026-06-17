import { nanoid } from 'nanoid';
import { pointOnLineAtFrac } from './ribbon';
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
): Pick<RibbonState, 'laneA' | 'laneB' | 'laneC' | 'laneD'> {
  const scale = Math.min(width, height);
  const dest = { width, height };
  const lineState = { axis, linePos, boundStart, boundEnd };
  const stretchDir: Point2 = axis === 'row' ? { x: 0, y: 1 } : { x: 1, y: 0 };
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
        frames = [node(0, 0, 0), node(1, scale * 0.35, 0)];
        break;
      case 'swoosh':
        frames = [
          node(0, 0, 0),
          node(0.5, scale * 0.25, centerOffset * scale * 0.15),
          // pull outer lanes back toward center at the far end for a taper/pinch
          node(1, scale * 0.55, centerOffset * -scale * 0.3),
        ];
        break;
      case 'wave':
        frames = [
          node(0, 0, 0),
          node(0.3, scale * 0.18, scale * 0.12),
          node(0.6, scale * 0.36, -scale * 0.12),
          node(1, scale * 0.55, scale * 0.12),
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
          pts.push(node(t, t * scale * 0.5 + Math.cos(ang) * rad * 0.3, Math.sin(ang) * rad + centerOffset * scale * 0.1));
        }
        frames = pts;
        break;
      }
      default:
        frames = [node(0, 0, 0), node(1, scale * 0.35, 0)];
    }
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
