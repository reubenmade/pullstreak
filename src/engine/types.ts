export type Axis = 'row' | 'column' | 'custom';

/**
 * A control point on one of the ribbon's 4 lanes, in working-canvas px
 * coords. `s` here is the lane's own parametrization: 0 = on the original
 * line, increasing outward along the stretch/warp direction.
 */
export interface EdgeNode {
  id: string;
  s: number;
  x: number;
  y: number;
  /** Set on nodes inserted together by a cross-section click; shared by the matching node in each of the 4 lanes so the rung can be dragged/deleted as a unit. */
  groupId?: string;
}

export interface RibbonState {
  axis: Axis;
  /** fraction 0..1 along the perpendicular dimension of the image - where the line sits */
  linePos: number;
  /** fraction 0..1 along the line itself - start of the sampled segment */
  boundStart: number;
  /** fraction 0..1 along the line itself - end of the sampled segment */
  boundEnd: number;
  /** Only meaningful when axis === 'custom': the line's two endpoints directly, as independent x/y fractions of canvas width/height. Inert (unused) otherwise. */
  customStart: { x: number; y: number };
  customEnd: { x: number; y: number };
  /**
   * 4 lanes, each fixed at a position along the sampled line segment
   * (0%, 25%, 75%, 100% of the way from boundStart to boundEnd) and each
   * tracing its own path outward from the line as it's stretched/warped.
   * A "twist" cross-section (added by clicking the ribbon) inserts one
   * node into all 4 at a shared `s`, so the new points start parallel to
   * the original line and perpendicular to the ribbon's stretch direction.
   */
  laneA: EdgeNode[];
  laneB: EdgeNode[];
  laneC: EdgeNode[];
  laneD: EdgeNode[];
}

/** The line-defining subset of RibbonState, shared by every helper that computes positions/directions along the line. */
export type LineState = Pick<RibbonState, 'axis' | 'linePos' | 'boundStart' | 'boundEnd' | 'customStart' | 'customEnd'>;

export type RibbonLayerMode = 'behindSubject' | 'front';

export interface RenderOptions {
  ribbonOpacity: number;
  ribbonLayerMode: RibbonLayerMode;
  subjectImage?: HTMLImageElement | null;
  secondaryRibbon?: RibbonState | null;
}

export interface EditLogEntry {
  /** ms since editing session started */
  t: number;
  state: RibbonState;
  secondaryState?: RibbonState | null;
}

export type PresetName = 'snap' | 'swoosh' | 'wave' | 'spiral';
