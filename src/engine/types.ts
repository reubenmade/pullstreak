export type Axis = 'row' | 'column';

/** A control point on the far (stretched/warped) edge, in working-canvas px coords. */
export interface FarNode {
  id: string;
  /** fixed position 0..1 along the sampled line segment - never changes once created */
  s: number;
  x: number;
  y: number;
}

export interface RibbonState {
  axis: Axis;
  /** fraction 0..1 along the perpendicular dimension of the image - where the line sits */
  linePos: number;
  /** fraction 0..1 along the line itself - start of the sampled segment */
  boundStart: number;
  /** fraction 0..1 along the line itself - end of the sampled segment */
  boundEnd: number;
  /** far edge control points, sorted by s, always includes s=0 and s=1 */
  farNodes: FarNode[];
}

export interface EditLogEntry {
  /** ms since editing session started */
  t: number;
  state: RibbonState;
}

export type PresetName = 'snap' | 'swoosh' | 'wave' | 'spiral';
