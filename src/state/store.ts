import { nanoid } from 'nanoid';
import { create } from 'zustand';
import { EditLogRecorder, compressForReplay } from '../engine/editLog';
import { suggestLinePositions } from '../engine/lineSuggestion';
import { buildPresetLanes } from '../engine/presets';
import {
  closestTOnRibbon,
  defaultLanes,
  defaultStretchVector,
  evalEdgeAtS,
  isPointInRibbon,
  pointOnLineAtFrac,
  stretchHandlePosition,
} from '../engine/ribbon';
import type { Axis, EdgeNode, EditLogEntry, PresetName, RibbonState } from '../engine/types';
import { canStartNewUpload, incrementFreeUploadsUsed } from './gate';

export type Step = 'upload' | 'edit' | 'export';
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
  canvasWidth: number;
  canvasHeight: number;
  ribbon: RibbonState;
  suggestion: Suggestion;
  recorder: EditLogRecorder;
  showPaywall: boolean;

  loadImageFromFile: (file: File) => Promise<void>;
  setAxis: (axis: Axis) => void;
  setLinePos: (pos: number) => void;
  setBounds: (start: number, end: number) => void;
  setStretchHandle: (x: number, y: number) => void;
  updateNodePosition: (lane: LaneKey, id: string, x: number, y: number) => void;
  commitInteraction: () => void;
  addCrossSectionAt: (x: number, y: number) => boolean;
  removeLastCrossSection: () => void;
  applyPreset: (name: PresetName) => void;
  goToExport: () => void;
  backToEdit: () => void;
  startOver: () => void;
  dismissPaywall: () => void;
  getCompressedLog: () => EditLogEntry[];
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function buildInitialRibbon(
  axis: Axis,
  linePos: number,
  width: number,
  height: number,
): RibbonState {
  const boundStart = DEFAULT_BOUND_START;
  const boundEnd = DEFAULT_BOUND_END;
  const stretchVector = defaultStretchVector(axis, width, height);
  return {
    axis,
    linePos,
    boundStart,
    boundEnd,
    ...defaultLanes(axis, linePos, boundStart, boundEnd, stretchVector, width, height),
  };
}

const EMPTY_RIBBON: RibbonState = {
  axis: 'row',
  linePos: 0.5,
  boundStart: 0.2,
  boundEnd: 0.8,
  laneA: [],
  laneB: [],
  laneC: [],
  laneD: [],
};

export const usePixelStretchStore = create<PixelStretchState>((set, get) => ({
  step: 'upload',
  image: null,
  canvasWidth: 0,
  canvasHeight: 0,
  ribbon: EMPTY_RIBBON,
  suggestion: { row: 0.5, column: 0.5 },
  recorder: new EditLogRecorder(),
  showPaywall: false,

  async loadImageFromFile(file: File) {
    if (!canStartNewUpload()) {
      set({ showPaywall: true });
      return;
    }

    const url = URL.createObjectURL(file);
    const img = await loadImageElement(url);

    const scale = Math.min(1, MAX_WORKING_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.round(img.naturalWidth * scale);
    const height = Math.round(img.naturalHeight * scale);

    const suggestion = suggestLinePositions(img);
    const axis: Axis = 'row';
    const linePos = suggestion.row;
    const ribbon = buildInitialRibbon(axis, linePos, width, height);

    incrementFreeUploadsUsed();

    const recorder = new EditLogRecorder();
    recorder.start(ribbon);

    set({
      image: img,
      canvasWidth: width,
      canvasHeight: height,
      suggestion,
      ribbon,
      recorder,
      step: 'edit',
    });
  },

  setAxis(axis: Axis) {
    const { canvasWidth, canvasHeight, suggestion, recorder } = get();
    const linePos = axis === 'row' ? suggestion.row : suggestion.column;
    const ribbon = buildInitialRibbon(axis, linePos, canvasWidth, canvasHeight);
    recorder.pushImmediate(ribbon);
    set({ ribbon });
  },

  setLinePos(pos: number) {
    const { ribbon, canvasWidth, canvasHeight, recorder } = get();
    const oldLineCoord = ribbon.linePos * (ribbon.axis === 'row' ? canvasHeight : canvasWidth);
    const newLineCoord = pos * (ribbon.axis === 'row' ? canvasHeight : canvasWidth);
    const delta = newLineCoord - oldLineCoord;
    const translate = (nodes: EdgeNode[]) =>
      nodes.map((n) => (ribbon.axis === 'row' ? { ...n, y: n.y + delta } : { ...n, x: n.x + delta }));
    const next: RibbonState = {
      ...ribbon,
      linePos: pos,
      laneA: translate(ribbon.laneA),
      laneB: translate(ribbon.laneB),
      laneC: translate(ribbon.laneC),
      laneD: translate(ribbon.laneD),
    };
    recorder.push(next);
    set({ ribbon: next });
  },

  setBounds(start: number, end: number) {
    const { ribbon, canvasWidth, canvasHeight, recorder } = get();
    const clampedStart = Math.min(start, end - 0.02);
    const clampedEnd = Math.max(end, start + 0.02);
    const dest = { width: canvasWidth, height: canvasHeight };
    const oldLine = { axis: ribbon.axis, linePos: ribbon.linePos, boundStart: ribbon.boundStart, boundEnd: ribbon.boundEnd };
    const newLine = { ...oldLine, boundStart: clampedStart, boundEnd: clampedEnd };

    const next: RibbonState = { ...ribbon, boundStart: clampedStart, boundEnd: clampedEnd };
    for (const key of LANE_KEYS) {
      const frac = LANE_FRACS[key];
      const oldAnchor = pointOnLineAtFrac(oldLine, dest, frac);
      const newAnchor = pointOnLineAtFrac(newLine, dest, frac);
      const dx = newAnchor.x - oldAnchor.x;
      const dy = newAnchor.y - oldAnchor.y;
      next[key] = ribbon[key].map((n) => ({ ...n, x: n.x + dx, y: n.y + dy }));
    }
    recorder.push(next);
    set({ ribbon: next });
  },

  setStretchHandle(x: number, y: number) {
    const { ribbon, recorder } = get();
    const current = stretchHandlePosition(ribbon);
    const dx = x - current.x;
    const dy = y - current.y;
    const translateFar = (nodes: EdgeNode[]) =>
      nodes.map((n) => (n.s === 0 ? n : { ...n, x: n.x + dx, y: n.y + dy }));
    const next: RibbonState = {
      ...ribbon,
      laneA: translateFar(ribbon.laneA),
      laneB: translateFar(ribbon.laneB),
      laneC: translateFar(ribbon.laneC),
      laneD: translateFar(ribbon.laneD),
    };
    recorder.push(next);
    set({ ribbon: next });
  },

  updateNodePosition(lane: LaneKey, id: string, x: number, y: number) {
    const { ribbon, recorder } = get();
    const nodes = ribbon[lane].map((n) => (n.id === id ? { ...n, x, y } : n));
    const next: RibbonState = { ...ribbon, [lane]: nodes };
    recorder.push(next);
    set({ ribbon: next });
  },

  commitInteraction() {
    const { ribbon, recorder } = get();
    recorder.pushImmediate(ribbon);
  },

  addCrossSectionAt(x: number, y: number) {
    const { ribbon, recorder } = get();
    if (!isPointInRibbon(ribbon, x, y)) return false;
    const t = closestTOnRibbon(ribbon, x, y);
    const groupId = nanoid(6);
    const next: RibbonState = { ...ribbon };
    for (const key of LANE_KEYS) {
      const pos = evalEdgeAtS(ribbon[key], t);
      next[key] = [...ribbon[key], { id: `${groupId}-${key}`, s: t, ...pos }];
    }
    recorder.pushImmediate(next);
    set({ ribbon: next });
    return true;
  },

  removeLastCrossSection() {
    const { ribbon, recorder } = get();
    if (ribbon.laneA.length <= 2) return;
    const next: RibbonState = { ...ribbon };
    for (const key of LANE_KEYS) {
      next[key] = ribbon[key].slice(0, -1);
    }
    recorder.pushImmediate(next);
    set({ ribbon: next });
  },

  applyPreset(name: PresetName) {
    const { ribbon, canvasWidth, canvasHeight, recorder } = get();
    const lanes = buildPresetLanes(
      name,
      ribbon.axis,
      ribbon.linePos,
      ribbon.boundStart,
      ribbon.boundEnd,
      canvasWidth,
      canvasHeight,
    );
    const next: RibbonState = { ...ribbon, ...lanes };
    recorder.pushImmediate(next);
    set({ ribbon: next });
  },

  goToExport() {
    get().commitInteraction();
    set({ step: 'export' });
  },

  backToEdit() {
    set({ step: 'edit' });
  },

  startOver() {
    set({
      step: 'upload',
      image: null,
      canvasWidth: 0,
      canvasHeight: 0,
      ribbon: EMPTY_RIBBON,
    });
  },

  dismissPaywall() {
    set({ showPaywall: false });
  },

  getCompressedLog() {
    return compressForReplay(get().recorder.getEntries());
  },
}));
