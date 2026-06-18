import { nanoid } from 'nanoid';
import { create } from 'zustand';
import { EditLogRecorder, compressForReplay } from '../engine/editLog';
import { suggestLinePositions } from '../engine/lineSuggestion';
import { buildPresetLanes } from '../engine/presets';
import { createSubjectCutout } from '../engine/subjectCutout';
import { computeSubjectAxisBounds } from '../engine/subjectBounds';
import {
  buildArcTable,
  closestTOnRibbon,
  defaultLanes,
  defaultStretchVector,
  evalArc,
  evalEdgeAtS,
  isPointInRibbon,
  perpDirection,
  pointOnLineAtFrac,
  TERMINUS_GROUP_ID,
} from '../engine/ribbon';
import type {
  Axis,
  EditLogEntry,
  LineState,
  PresetName,
  RibbonLayerMode,
  RibbonState,
} from '../engine/types';
import { bucket, track } from '../lib/analytics';
import {
  DEFAULT_PRICING_CONFIG,
  pricingAnalyticsProperties,
  type PricingConfig,
} from '../lib/pricing';
import {
  canExport,
  canStartNewUpload,
  getIsPaid,
  incrementFreeExportsUsed,
  incrementFreeUploadsUsed,
  setIsPaid,
} from './gate';

export type Step = 'upload' | 'edit' | 'export';
export type RibbonSide = 'primary' | 'secondary';
export type LaneKey = 'laneA' | 'laneB' | 'laneC' | 'laneD';
const LANE_KEYS: LaneKey[] = ['laneA', 'laneB', 'laneC', 'laneD'];
const LANE_FRACS: Record<LaneKey, number> = { laneA: 0, laneB: 0.25, laneC: 0.75, laneD: 1 };

const MAX_WORKING_DIMENSION = 1600;
const DEFAULT_BOUND_START = 0.2;
const DEFAULT_BOUND_END = 0.8;

interface Suggestion {
  row: number;
  column: number;
}

interface PixelStretchState {
  step: Step;
  image: HTMLImageElement | null;
  subjectImage: HTMLImageElement | null;
  subjectStatus: 'idle' | 'processing' | 'ready' | 'error';
  subjectProgress: number | null;
  subjectMessage: string;
  canvasWidth: number;
  canvasHeight: number;
  ribbon: RibbonState;
  secondaryRibbon: RibbonState | null;
  /** True once the user has dragged a bound handle themselves - stops the subject auto-fit from overriding their choice. */
  userAdjustedBounds: boolean;
  /** True once the user has dragged the line itself - stops the subject auto-center from overriding their choice. */
  userAdjustedLinePos: boolean;
  ribbonOpacity: number;
  ribbonLayerMode: RibbonLayerMode;
  suggestion: Suggestion;
  recorder: EditLogRecorder;
  showPaywall: boolean;
  paywallTrigger: 'upload' | 'export' | null;
  isPaid: boolean;
  pricingConfig: PricingConfig;

  markPaid: () => void;
  setPricingConfig: (config: PricingConfig) => void;
  loadImageFromFile: (file: File) => Promise<void>;
  setAxis: (axis: Axis) => void;
  setLinePos: (pos: number) => void;
  setBounds: (start: number, end: number) => void;
  setCustomEndpoint: (which: 'start' | 'end', xFrac: number, yFrac: number) => void;
  translateCustomLine: (dxPx: number, dyPx: number) => void;
  setStretchLength: (rawX: number, rawY: number) => void;
  updateNodePosition: (side: RibbonSide, lane: LaneKey, id: string, x: number, y: number) => void;
  commitInteraction: () => void;
  addCrossSectionAt: (x: number, y: number) => boolean;
  removeLastCrossSection: () => void;
  moveCrossSectionGroup: (side: RibbonSide, groupId: string, dx: number, dy: number) => void;
  removeCrossSectionGroup: (side: RibbonSide, groupId: string) => void;
  applyPreset: (name: PresetName) => void;
  setRibbonOpacity: (opacity: number) => void;
  setRibbonLayerMode: (mode: RibbonLayerMode) => void;
  setMirrorStretchLength: (rawX: number, rawY: number) => void;
  regenerateSubjectCutout: () => Promise<void>;
  cancelSubjectCutout: () => void;
  goToExport: () => void;
  backToEdit: () => void;
  startOver: () => void;
  dismissPaywall: () => void;
  getCompressedLog: () => EditLogEntry[];
  prepareCheckoutSnapshot: () => void;
  restoreCheckoutSnapshot: () => Promise<boolean>;
}

// Checkout is a full top-level redirect to Stripe and back, which wipes all
// in-memory state - there's no bfcache to rely on since Stripe's own
// "back"/cancel control does a real navigation to our cancel_url, not a
// history pop. Snapshotting just enough to rebuild the edit session lets a
// canceled (or completed) checkout land back where the user left off instead
// of dumping them on a blank upload screen. The subject cutout result itself
// isn't snapshotted (would roughly double the payload for a same-resolution
// RGBA PNG) - it's cheap enough to silently recompute on restore.
const CHECKOUT_SNAPSHOT_KEY = 'pixelstretch.checkoutSnapshot';

interface CheckoutSnapshot {
  step: Step;
  imageDataUrl: string;
  canvasWidth: number;
  canvasHeight: number;
  ribbon: RibbonState;
  secondaryRibbon: RibbonState | null;
  ribbonOpacity: number;
  ribbonLayerMode: RibbonLayerMode;
  userAdjustedBounds: boolean;
  userAdjustedLinePos: boolean;
  suggestion: Suggestion;
  subjectStatus: 'idle' | 'processing' | 'ready' | 'error';
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

// Working canvas is always portrait 9:16 (matches the export format), so any
// upload that isn't already that ratio gets a center crop here, up front -
// every downstream consumer (renderFrame, subjectCutout, export) just trusts
// canvasWidth/canvasHeight match the image it's holding.
const CANVAS_ASPECT = 9 / 16;

function cropToCanvasAspect(img: HTMLImageElement): Promise<HTMLImageElement> {
  const naturalAspect = img.naturalWidth / img.naturalHeight;
  if (Math.abs(naturalAspect - CANVAS_ASPECT) < 1e-6) return Promise.resolve(img);

  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  if (naturalAspect > CANVAS_ASPECT) {
    sw = Math.round(img.naturalHeight * CANVAS_ASPECT);
    sx = Math.round((img.naturalWidth - sw) / 2);
  } else {
    sh = Math.round(img.naturalWidth / CANVAS_ASPECT);
    sy = Math.round((img.naturalHeight - sh) / 2);
  }

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(img);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('crop failed'));
        return;
      }
      loadImageElement(URL.createObjectURL(blob)).then(resolve, reject);
    }, 'image/png');
  });
}

const DEFAULT_CUSTOM_START = { x: DEFAULT_BOUND_START, y: 0.5 };
const DEFAULT_CUSTOM_END = { x: DEFAULT_BOUND_END, y: 0.5 };

function buildInitialRibbon(
  axis: Axis,
  linePos: number,
  width: number,
  height: number,
  customStart?: { x: number; y: number },
  customEnd?: { x: number; y: number },
): RibbonState {
  const boundStart = DEFAULT_BOUND_START;
  const boundEnd = DEFAULT_BOUND_END;
  const resolvedCustomStart = customStart ?? { x: boundStart, y: linePos };
  const resolvedCustomEnd = customEnd ?? { x: boundEnd, y: linePos };
  const lineState: LineState = {
    axis,
    linePos,
    boundStart,
    boundEnd,
    customStart: resolvedCustomStart,
    customEnd: resolvedCustomEnd,
  };
  const stretchVector = defaultStretchVector(lineState, width, height);
  return {
    axis,
    linePos,
    boundStart,
    boundEnd,
    customStart: resolvedCustomStart,
    customEnd: resolvedCustomEnd,
    ...defaultLanes(lineState, stretchVector, width, height),
  };
}

type LinePatch = Partial<Pick<RibbonState, 'linePos' | 'boundStart' | 'boundEnd' | 'customStart' | 'customEnd'>>;

/** Applies a patch to the line-defining fields and rigidly shifts every lane's anchor (s=0 point per lane-frac) by however much that lane's point on the line moved. */
function ribbonWithLine(state: RibbonState, dest: { width: number; height: number }, patch: LinePatch): RibbonState {
  const next: RibbonState = { ...state, ...patch };
  for (const key of LANE_KEYS) {
    const frac = LANE_FRACS[key];
    const oldAnchor = pointOnLineAtFrac(state, dest, frac);
    const newAnchor = pointOnLineAtFrac(next, dest, frac);
    const dx = newAnchor.x - oldAnchor.x;
    const dy = newAnchor.y - oldAnchor.y;
    next[key] = state[key].map((n) => ({ ...n, x: n.x + dx, y: n.y + dy }));
  }
  return next;
}

/**
 * Once the subject cutout is ready, default the line to the subject's own
 * extent - centered on it perpendicular to the line, spanning it along the
 * line - unless the user already dragged the line or bound handles themselves.
 */
function autoFitBoundsToSubject(get: () => PixelStretchState, set: (partial: Partial<PixelStretchState>) => void) {
  const { userAdjustedBounds, userAdjustedLinePos, subjectImage, ribbon, secondaryRibbon, canvasWidth, canvasHeight, recorder } =
    get();
  // Diagonal subject-aware auto-fit isn't supported - custom mode opts out
  // entirely, same as if the user had already adjusted things manually.
  if (!subjectImage || ribbon.axis === 'custom') return;
  const dest = { width: canvasWidth, height: canvasHeight };

  let next = ribbon;
  let nextSecondary = secondaryRibbon;
  let changed = false;

  if (!userAdjustedLinePos) {
    const perpendicularAxis: Axis = ribbon.axis === 'row' ? 'column' : 'row';
    const centerFit = computeSubjectAxisBounds(subjectImage, perpendicularAxis);
    if (centerFit) {
      const center = (centerFit.start + centerFit.end) / 2;
      next = ribbonWithLine(next, dest, { linePos: center });
      nextSecondary = nextSecondary ? ribbonWithLine(nextSecondary, dest, { linePos: center }) : null;
      changed = true;
    }
  }

  if (!userAdjustedBounds) {
    const fit = computeSubjectAxisBounds(subjectImage, ribbon.axis);
    if (fit) {
      next = ribbonWithLine(next, dest, { boundStart: fit.start, boundEnd: fit.end });
      nextSecondary = nextSecondary
        ? ribbonWithLine(nextSecondary, dest, { boundStart: fit.start, boundEnd: fit.end })
        : null;
      changed = true;
    }
  }

  if (!changed) return;
  recorder.push(next, nextSecondary);
  set({ ribbon: next, secondaryRibbon: nextSecondary });
}

const EMPTY_RIBBON: RibbonState = {
  axis: 'row',
  linePos: 0.5,
  boundStart: 0.2,
  boundEnd: 0.8,
  customStart: DEFAULT_CUSTOM_START,
  customEnd: DEFAULT_CUSTOM_END,
  laneA: [],
  laneB: [],
  laneC: [],
  laneD: [],
};

let subjectJobId = 0;
let subjectStartTimer: number | null = null;

function clearScheduledSubjectCutout() {
  if (subjectStartTimer != null) {
    window.clearTimeout(subjectStartTimer);
    subjectStartTimer = null;
  }
}

export const usePixelStretchStore = create<PixelStretchState>((set, get) => ({
  step: 'upload',
  image: null,
  subjectImage: null,
  subjectStatus: 'idle',
  subjectProgress: null,
  subjectMessage: '',
  canvasWidth: 0,
  canvasHeight: 0,
  ribbon: EMPTY_RIBBON,
  secondaryRibbon: null,
  userAdjustedBounds: false,
  userAdjustedLinePos: false,
  ribbonOpacity: 1,
  ribbonLayerMode: 'behindSubject',
  suggestion: { row: 0.5, column: 0.5 },
  recorder: new EditLogRecorder(),
  showPaywall: false,
  paywallTrigger: null,
  isPaid: getIsPaid(),
  pricingConfig: DEFAULT_PRICING_CONFIG,

  markPaid() {
    setIsPaid(true);
    set({ isPaid: true });
  },

  setPricingConfig(pricingConfig: PricingConfig) {
    set({ pricingConfig });
  },

  async loadImageFromFile(file: File) {
    track('photo_upload_started', { source: 'file' });
    if (!canStartNewUpload()) {
      track('paywall_viewed', {
        ...pricingAnalyticsProperties(get().pricingConfig),
        paywall_trigger: 'upload',
      });
      set({ showPaywall: true, paywallTrigger: 'upload' });
      return;
    }
    incrementFreeUploadsUsed();

    subjectJobId += 1;
    clearScheduledSubjectCutout();

    const url = URL.createObjectURL(file);
    const rawImg = await loadImageElement(url);
    const img = await cropToCanvasAspect(rawImg);

    const scale = Math.min(1, MAX_WORKING_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.round(img.naturalWidth * scale);
    const height = Math.round(img.naturalHeight * scale);

    track('photo_upload_completed', {
      width_bucket: bucket(width, [480, 960, 1600]),
      height_bucket: bucket(height, [480, 960, 1600]),
      megapixels_bucket: bucket((img.naturalWidth * img.naturalHeight) / 1_000_000, [2, 8, 20]),
      file_type: file.type,
    });

    const suggestion = suggestLinePositions(img);
    const axis: Axis = 'row';
    const linePos = suggestion.row;
    const ribbon = buildInitialRibbon(axis, linePos, width, height);

    const recorder = new EditLogRecorder();
    recorder.start(ribbon, null);

    set({
      image: img,
      subjectImage: null,
      subjectStatus: 'processing',
      subjectProgress: null,
      subjectMessage: 'finding subject',
      canvasWidth: width,
      canvasHeight: height,
      ribbonOpacity: 1,
      ribbonLayerMode: 'behindSubject',
      secondaryRibbon: null,
      userAdjustedBounds: false,
      userAdjustedLinePos: false,
      suggestion,
      ribbon,
      recorder,
      step: 'edit',
    });

    subjectStartTimer = window.setTimeout(() => {
      subjectStartTimer = null;
      void get().regenerateSubjectCutout();
    }, 900);
  },

  async regenerateSubjectCutout() {
    clearScheduledSubjectCutout();
    const jobId = ++subjectJobId;
    const { image } = get();
    if (!image) return;
    track('subject_detection_started', {});
    set({
      subjectImage: null,
      subjectStatus: 'processing',
      subjectProgress: null,
      subjectMessage: 'finding subject',
    });
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 40));
      if (jobId !== subjectJobId) return;
      const blob = await fetch(image.src).then((r) => r.blob());
      if (jobId !== subjectJobId) return;
      const file = new File([blob], 'subject.png', { type: blob.type || 'image/png' });
      const subjectImage = await createSubjectCutout(file, (progress) => {
        if (jobId === subjectJobId) {
          set({ subjectMessage: progress.label, subjectProgress: progress.fraction });
        }
      });
      if (jobId !== subjectJobId) return;
      set({
        subjectImage,
        subjectStatus: 'ready',
        subjectProgress: 1,
        subjectMessage: 'subject ready',
      });
      track('subject_detection_completed', {});
      autoFitBoundsToSubject(get, set);
    } catch (error) {
      if (jobId !== subjectJobId) return;
      console.warn('Subject cutout failed', error);
      track('subject_detection_failed', {
        error_code: error instanceof Error ? error.message : 'unknown',
      });
      set({
        subjectImage: null,
        subjectStatus: 'error',
        subjectProgress: null,
        subjectMessage: 'subject detection unavailable',
        ribbonLayerMode: 'front',
      });
    }
  },

  cancelSubjectCutout() {
    subjectJobId += 1;
    clearScheduledSubjectCutout();
    track('subject_detection_cancelled', {});
    set({
      subjectImage: null,
      subjectStatus: 'idle',
      subjectProgress: null,
      subjectMessage: 'subject detection cancelled',
      ribbonLayerMode: 'front',
    });
  },

  setAxis(axis: Axis) {
    track('editor_axis_selected', { axis });
    const { canvasWidth, canvasHeight, suggestion, recorder, ribbon: currentRibbon } = get();
    const dest = { width: canvasWidth, height: canvasHeight };
    let ribbon: RibbonState;
    if (axis === 'custom') {
      // Seed from the current line's actual current endpoints (whatever
      // axis/bounds were active before switching) so the line doesn't jump -
      // it starts flat/fixed, and the user creates the angle by dragging.
      const startPt = pointOnLineAtFrac(currentRibbon, dest, 0);
      const endPt = pointOnLineAtFrac(currentRibbon, dest, 1);
      ribbon = buildInitialRibbon(
        axis,
        currentRibbon.linePos,
        canvasWidth,
        canvasHeight,
        { x: startPt.x / canvasWidth, y: startPt.y / canvasHeight },
        { x: endPt.x / canvasWidth, y: endPt.y / canvasHeight },
      );
    } else {
      const linePos = axis === 'row' ? suggestion.row : suggestion.column;
      ribbon = buildInitialRibbon(axis, linePos, canvasWidth, canvasHeight);
    }
    recorder.pushImmediate(ribbon, null);
    set({ ribbon, secondaryRibbon: null, userAdjustedBounds: false, userAdjustedLinePos: false });
    if (subjectStartTimer != null) {
      clearScheduledSubjectCutout();
      set({ subjectMessage: 'detecting after line choice' });
      subjectStartTimer = window.setTimeout(() => {
        subjectStartTimer = null;
        void get().regenerateSubjectCutout();
      }, 900);
    } else {
      autoFitBoundsToSubject(get, set);
    }
  },

  setLinePos(pos: number) {
    const { ribbon, secondaryRibbon, canvasWidth, canvasHeight, recorder } = get();
    const dest = { width: canvasWidth, height: canvasHeight };
    const next = ribbonWithLine(ribbon, dest, { linePos: pos });
    const nextSecondary = secondaryRibbon ? ribbonWithLine(secondaryRibbon, dest, { linePos: pos }) : null;
    recorder.push(next, nextSecondary);
    set({ ribbon: next, secondaryRibbon: nextSecondary, userAdjustedLinePos: true });
  },

  setBounds(start: number, end: number) {
    const { ribbon, secondaryRibbon, canvasWidth, canvasHeight, recorder } = get();
    const clampedStart = Math.min(start, end - 0.02);
    const clampedEnd = Math.max(end, start + 0.02);
    const dest = { width: canvasWidth, height: canvasHeight };
    const patch = { boundStart: clampedStart, boundEnd: clampedEnd };
    const next = ribbonWithLine(ribbon, dest, patch);
    const nextSecondary = secondaryRibbon ? ribbonWithLine(secondaryRibbon, dest, patch) : null;
    recorder.push(next, nextSecondary);
    set({ ribbon: next, secondaryRibbon: nextSecondary, userAdjustedBounds: true });
  },

  setCustomEndpoint(which: 'start' | 'end', xFrac: number, yFrac: number) {
    const { ribbon, secondaryRibbon, canvasWidth, canvasHeight, recorder } = get();
    const dest = { width: canvasWidth, height: canvasHeight };
    const point = { x: Math.min(1, Math.max(0, xFrac)), y: Math.min(1, Math.max(0, yFrac)) };
    const patch = which === 'start' ? { customStart: point } : { customEnd: point };
    const next = ribbonWithLine(ribbon, dest, patch);
    const nextSecondary = secondaryRibbon ? ribbonWithLine(secondaryRibbon, dest, patch) : null;
    recorder.push(next, nextSecondary);
    set({ ribbon: next, secondaryRibbon: nextSecondary, userAdjustedBounds: true });
  },

  // Custom mode has no single scalar "position" to set absolutely the way
  // setLinePos does, so dragging the whole line is delta-based instead.
  translateCustomLine(dxPx: number, dyPx: number) {
    const { ribbon, secondaryRibbon, canvasWidth, canvasHeight, recorder } = get();
    const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
    const translate = (state: RibbonState): RibbonState => {
      const customStart = {
        x: clamp01(state.customStart.x + dxPx / canvasWidth),
        y: clamp01(state.customStart.y + dyPx / canvasHeight),
      };
      const customEnd = {
        x: clamp01(state.customEnd.x + dxPx / canvasWidth),
        y: clamp01(state.customEnd.y + dyPx / canvasHeight),
      };
      const next: RibbonState = { ...state, customStart, customEnd };
      for (const key of LANE_KEYS) {
        next[key] = state[key].map((n) => ({ ...n, x: n.x + dxPx, y: n.y + dyPx }));
      }
      return next;
    };
    const next = translate(ribbon);
    const nextSecondary = secondaryRibbon ? translate(secondaryRibbon) : null;
    recorder.push(next, nextSecondary);
    set({ ribbon: next, secondaryRibbon: nextSecondary, userAdjustedLinePos: true });
  },

  // Screen 1 is deliberately 1D for row/column: dragging only changes how
  // far the ribbon reaches out, strictly perpendicular to the line. Custom
  // mode's perpendicular is derived from the line's actual (possibly
  // diagonal) angle. Picking a direction (and independently
  // tapering/twisting) is what the warp screen is for.
  setStretchLength(rawX: number, rawY: number) {
    const { ribbon, secondaryRibbon, canvasWidth, canvasHeight, recorder } = get();
    const dest = { width: canvasWidth, height: canvasHeight };
    const lineState = ribbon;
    const mid = pointOnLineAtFrac(lineState, dest, 0.5);
    const perp =
      ribbon.axis === 'row' ? { x: 0, y: 1 } : ribbon.axis === 'column' ? { x: 1, y: 0 } : perpDirection(ribbon, dest);
    const length = (rawX - mid.x) * perp.x + (rawY - mid.y) * perp.y;

    const next: RibbonState = { ...ribbon };
    for (const key of LANE_KEYS) {
      const onLine = pointOnLineAtFrac(lineState, dest, LANE_FRACS[key]);
      const far = { x: onLine.x + length * perp.x, y: onLine.y + length * perp.y };
      next[key] = ribbon[key].map((n) => (n.s === 1 ? { ...n, ...far } : n));
    }
    recorder.push(next, secondaryRibbon);
    set({ ribbon: next });
  },

  updateNodePosition(side: RibbonSide, lane: LaneKey, id: string, x: number, y: number) {
    const { ribbon, secondaryRibbon, recorder } = get();
    const target = side === 'primary' ? ribbon : secondaryRibbon;
    if (!target) return;
    const movedNode = target[lane].find((n) => n.id === id);
    const nodes = target[lane].map((n) => (n.id === id ? { ...n, x, y } : n));
    const nextTarget: RibbonState = { ...target, [lane]: nodes };

    // Dragging an outer lane's terminus (the basic taper handle) carries the
    // inner lanes' termini along proportionally, so the end of the ribbon
    // stays a connected shape instead of the middle lanes being left behind
    // at their original position. Inner lanes can still be dragged
    // independently afterward - this just sets a sensible default.
    if (movedNode && movedNode.s === 1 && (lane === 'laneA' || lane === 'laneD')) {
      const dx = x - movedNode.x;
      const dy = y - movedNode.y;
      const weights = lane === 'laneA' ? { laneB: 0.75, laneC: 0.25 } : { laneB: 0.25, laneC: 0.75 };
      for (const followKey of ['laneB', 'laneC'] as const) {
        const w = weights[followKey];
        nextTarget[followKey] = target[followKey].map((n) =>
          n.s === 1 ? { ...n, x: n.x + dx * w, y: n.y + dy * w } : n,
        );
      }
    }

    const nextRibbon = side === 'primary' ? nextTarget : ribbon;
    const nextSecondary = side === 'secondary' ? nextTarget : secondaryRibbon;
    recorder.push(nextRibbon, nextSecondary);
    set({ ribbon: nextRibbon, secondaryRibbon: nextSecondary });
  },

  commitInteraction() {
    const { ribbon, secondaryRibbon, recorder } = get();
    recorder.pushImmediate(ribbon, secondaryRibbon);
  },

  addCrossSectionAt(x: number, y: number) {
    const { ribbon, secondaryRibbon, recorder } = get();
    const side: RibbonSide | null = isPointInRibbon(ribbon, x, y)
      ? 'primary'
      : secondaryRibbon && isPointInRibbon(secondaryRibbon, x, y)
        ? 'secondary'
        : null;
    if (!side) return false;
    const target = side === 'primary' ? ribbon : secondaryRibbon!;
    const t = closestTOnRibbon(target, x, y);
    const groupId = nanoid(6);
    const nextTarget: RibbonState = { ...target };
    for (const key of LANE_KEYS) {
      // t was found by searching arc-length-parametrized positions
      // (closestTOnRibbon uses evalArc/buildArcTable) - placing the new
      // node with the raw-parametrized evalEdgeAtS instead would evaluate a
      // different point on a non-uniform-speed lane (e.g. one dragged far
      // off-axis), landing the new cross-section away from the actual
      // click. Use the same arc-length evaluation here so it lands exactly
      // where the search found it.
      const pos = evalArc(buildArcTable(target[key]), t);
      nextTarget[key] = [...target[key], { id: `${groupId}-${key}`, s: t, groupId, ...pos }];
    }
    const nextRibbon = side === 'primary' ? nextTarget : ribbon;
    const nextSecondary = side === 'secondary' ? nextTarget : secondaryRibbon;
    recorder.pushImmediate(nextRibbon, nextSecondary);
    set({ ribbon: nextRibbon, secondaryRibbon: nextSecondary });
    return true;
  },

  removeLastCrossSection() {
    const { ribbon, secondaryRibbon, recorder } = get();
    const targetSide: RibbonSide =
      secondaryRibbon && secondaryRibbon.laneA.length > ribbon.laneA.length ? 'secondary' : 'primary';
    const target = targetSide === 'primary' ? ribbon : secondaryRibbon;
    if (!target || target.laneA.length <= 2) return;
    const nextTarget: RibbonState = { ...target };
    for (const key of LANE_KEYS) {
      nextTarget[key] = target[key].slice(0, -1);
    }
    const nextRibbon = targetSide === 'primary' ? nextTarget : ribbon;
    const nextSecondary = targetSide === 'secondary' ? nextTarget : secondaryRibbon;
    recorder.pushImmediate(nextRibbon, nextSecondary);
    set({ ribbon: nextRibbon, secondaryRibbon: nextSecondary });
  },

  moveCrossSectionGroup(side: RibbonSide, groupId: string, dx: number, dy: number) {
    const { ribbon, secondaryRibbon, recorder } = get();
    const target = side === 'primary' ? ribbon : secondaryRibbon;
    if (!target) return;
    const nextTarget: RibbonState = { ...target };
    for (const key of LANE_KEYS) {
      nextTarget[key] = target[key].map((n) =>
        n.groupId === groupId ? { ...n, x: n.x + dx, y: n.y + dy } : n,
      );
    }
    const nextRibbon = side === 'primary' ? nextTarget : ribbon;
    const nextSecondary = side === 'secondary' ? nextTarget : secondaryRibbon;
    recorder.push(nextRibbon, nextSecondary);
    set({ ribbon: nextRibbon, secondaryRibbon: nextSecondary });
  },

  removeCrossSectionGroup(side: RibbonSide, groupId: string) {
    // The terminus rung shares the cross-section group/rung machinery so it
    // gets the same draggable bar, but it's the lane's required s=1 endpoint
    // (stretch handle position, band far cap) - deleting it would corrupt
    // the ribbon, so double-clicking it is a no-op instead of a delete.
    if (groupId === TERMINUS_GROUP_ID) return;
    const { ribbon, secondaryRibbon, recorder } = get();
    const target = side === 'primary' ? ribbon : secondaryRibbon;
    if (!target) return;
    const nextTarget: RibbonState = { ...target };
    for (const key of LANE_KEYS) {
      nextTarget[key] = target[key].filter((n) => n.groupId !== groupId);
    }
    const nextRibbon = side === 'primary' ? nextTarget : ribbon;
    const nextSecondary = side === 'secondary' ? nextTarget : secondaryRibbon;
    recorder.pushImmediate(nextRibbon, nextSecondary);
    set({ ribbon: nextRibbon, secondaryRibbon: nextSecondary });
  },

  applyPreset(name: PresetName) {
    track('editor_preset_applied', { preset: name });
    const { ribbon, secondaryRibbon, canvasWidth, canvasHeight, recorder } = get();
    const applyTo = (state: RibbonState): RibbonState => {
      const lineMid = pointOnLineAtFrac(state, { width: canvasWidth, height: canvasHeight }, 0.5);
      const farB = evalEdgeAtS(state.laneB, 1);
      const farC = evalEdgeAtS(state.laneC, 1);
      const farMid = { x: (farB.x + farC.x) / 2, y: (farB.y + farC.y) / 2 };
      const stretchVector = { x: farMid.x - lineMid.x, y: farMid.y - lineMid.y };
      const lanes = buildPresetLanes(name, state, canvasWidth, canvasHeight, stretchVector);
      return { ...state, ...lanes };
    };
    const next = applyTo(ribbon);
    const nextSecondary = secondaryRibbon ? applyTo(secondaryRibbon) : null;
    recorder.pushImmediate(next, nextSecondary);
    set({ ribbon: next, secondaryRibbon: nextSecondary });
  },

  setRibbonOpacity(opacity: number) {
    set({ ribbonOpacity: Math.min(1, Math.max(0.05, opacity)) });
  },

  setRibbonLayerMode(mode: RibbonLayerMode) {
    set({ ribbonLayerMode: mode });
  },

  setMirrorStretchLength(rawX: number, rawY: number) {
    const { ribbon, secondaryRibbon, canvasWidth, canvasHeight, recorder } = get();
    const dest = { width: canvasWidth, height: canvasHeight };
    const mid = pointOnLineAtFrac(ribbon, dest, 0.5);
    const perp =
      ribbon.axis === 'row' ? { x: 0, y: 1 } : ribbon.axis === 'column' ? { x: 1, y: 0 } : perpDirection(ribbon, dest);
    // Signed, like setStretchLength's - the mirror handle used to only
    // accept drags in the direction opposite the primary's default, which
    // meant once the primary got pulled across the line to the far side,
    // the mirror couldn't be pulled out into the side the primary had
    // vacated. Letting it go either way keeps the two handles independent
    // regardless of which side either one currently sits on.
    const length = (rawX - mid.x) * perp.x + (rawY - mid.y) * perp.y;
    if (Math.abs(length) <= 1) {
      recorder.push(ribbon, null);
      set({ secondaryRibbon: null });
      return;
    }

    const lineState = ribbon;
    const base = secondaryRibbon ?? {
      ...ribbon,
      ...defaultLanes(ribbon, { x: length * perp.x, y: length * perp.y }, canvasWidth, canvasHeight),
    };
    const nextSecondary: RibbonState = { ...base };
    for (const key of LANE_KEYS) {
      const onLine = pointOnLineAtFrac(lineState, { width: canvasWidth, height: canvasHeight }, LANE_FRACS[key]);
      const far = { x: onLine.x + length * perp.x, y: onLine.y + length * perp.y };
      nextSecondary[key] = base[key].map((n) => (n.s === 1 ? { ...n, ...far } : n));
    }
    recorder.push(ribbon, nextSecondary);
    set({ secondaryRibbon: nextSecondary });
  },

  goToExport() {
    get().commitInteraction();
    track('export_flow_started', {});
    if (!canExport()) {
      track('paywall_viewed', {
        ...pricingAnalyticsProperties(get().pricingConfig),
        paywall_trigger: 'export',
      });
      set({ showPaywall: true, paywallTrigger: 'export' });
      return;
    }
    incrementFreeExportsUsed();
    set({ step: 'export' });
  },

  backToEdit() {
    set({ step: 'edit' });
  },

  startOver() {
    subjectJobId += 1;
    clearScheduledSubjectCutout();
    set({
      step: 'upload',
      image: null,
      subjectImage: null,
      subjectStatus: 'idle',
      subjectProgress: null,
      subjectMessage: '',
      canvasWidth: 0,
      canvasHeight: 0,
      ribbon: EMPTY_RIBBON,
      secondaryRibbon: null,
      userAdjustedBounds: false,
      userAdjustedLinePos: false,
      ribbonOpacity: 1,
      ribbonLayerMode: 'behindSubject',
    });
  },

  dismissPaywall() {
    set({ showPaywall: false, paywallTrigger: null });
  },

  getCompressedLog() {
    return compressForReplay(get().recorder.getEntries());
  },

  prepareCheckoutSnapshot() {
    const {
      step,
      image,
      canvasWidth,
      canvasHeight,
      ribbon,
      secondaryRibbon,
      ribbonOpacity,
      ribbonLayerMode,
      userAdjustedBounds,
      userAdjustedLinePos,
      suggestion,
      subjectStatus,
    } = get();
    if (!image || !canvasWidth || !canvasHeight) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = canvasWidth;
      canvas.height = canvasHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(image, 0, 0, canvasWidth, canvasHeight);
      const snapshot: CheckoutSnapshot = {
        step,
        imageDataUrl: canvas.toDataURL('image/jpeg', 0.85),
        canvasWidth,
        canvasHeight,
        ribbon,
        secondaryRibbon,
        ribbonOpacity,
        ribbonLayerMode,
        userAdjustedBounds,
        userAdjustedLinePos,
        suggestion,
        subjectStatus,
      };
      sessionStorage.setItem(CHECKOUT_SNAPSHOT_KEY, JSON.stringify(snapshot));
    } catch (error) {
      console.warn('Could not snapshot session before checkout', error);
    }
  },

  async restoreCheckoutSnapshot() {
    const raw = sessionStorage.getItem(CHECKOUT_SNAPSHOT_KEY);
    if (!raw) return false;
    sessionStorage.removeItem(CHECKOUT_SNAPSHOT_KEY);
    try {
      const snapshot: CheckoutSnapshot = JSON.parse(raw);
      const image = await loadImageElement(snapshot.imageDataUrl);

      subjectJobId += 1;
      clearScheduledSubjectCutout();
      const recorder = new EditLogRecorder();
      recorder.start(snapshot.ribbon, snapshot.secondaryRibbon);

      const stillDetecting = snapshot.subjectStatus === 'processing' || snapshot.subjectStatus === 'ready';
      set({
        step: snapshot.step,
        image,
        subjectImage: null,
        subjectStatus: stillDetecting ? 'processing' : snapshot.subjectStatus,
        subjectProgress: null,
        subjectMessage: stillDetecting ? 'finding subject' : '',
        canvasWidth: snapshot.canvasWidth,
        canvasHeight: snapshot.canvasHeight,
        ribbon: snapshot.ribbon,
        secondaryRibbon: snapshot.secondaryRibbon,
        ribbonOpacity: snapshot.ribbonOpacity,
        ribbonLayerMode: snapshot.ribbonLayerMode,
        userAdjustedBounds: snapshot.userAdjustedBounds,
        userAdjustedLinePos: snapshot.userAdjustedLinePos,
        suggestion: snapshot.suggestion,
        recorder,
      });

      if (stillDetecting) {
        subjectStartTimer = window.setTimeout(() => {
          subjectStartTimer = null;
          void get().regenerateSubjectCutout();
        }, 300);
      }
      return true;
    } catch (error) {
      console.warn('Could not restore session after checkout', error);
      return false;
    }
  },
}));

// Dev-only escape hatch for driving exact state from automated tests; tree-shaken in production.
if (import.meta.env.DEV) {
  (window as unknown as { __pixelStretchStore: typeof usePixelStretchStore }).__pixelStretchStore =
    usePixelStretchStore;
}
