export type Axis = 'row' | 'column';

/** A control point on one of the ribbon's 4 cross-section rails, in working-canvas px coords. */
export interface EdgeNode {
  id: string;
  /** fixed position 0..1 along the sampled line segment - never changes once created */
  s: number;
  x: number;
  y: number;
}

/** The 4 rails spanning the ribbon's cross-section, from the line (0) to the fully stretched edge (1). */
export const RAIL_T = { rail0: 0, rail25: 0.25, rail75: 0.75, rail100: 1 } as const;

export interface RibbonState {
  axis: Axis;
  /** fraction 0..1 along the perpendicular dimension of the image - where the line sits */
  linePos: number;
  /** fraction 0..1 along the line itself - start of the sampled segment */
  boundStart: number;
  /** fraction 0..1 along the line itself - end of the sampled segment */
  boundEnd: number;
  /** pinned to the sampled line; s=0/s=1 never move */
  rail0: EdgeNode[];
  /** quarter-way across the ribbon's width */
  rail25: EdgeNode[];
  /** three-quarter-way across the ribbon's width */
  rail75: EdgeNode[];
  /** the stretched/warped far edge; s=0/s=1 are the drag-to-stretch handles */
  rail100: EdgeNode[];
}

export interface EditLogEntry {
  /** ms since editing session started */
  t: number;
  state: RibbonState;
}

export type PresetName = 'snap' | 'swoosh' | 'wave' | 'spiral';
