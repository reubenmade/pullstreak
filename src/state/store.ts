import { nanoid } from 'nanoid';
import { create } from 'zustand';
import { EditLogRecorder, compressForReplay } from '../engine/editLog';
import { suggestLinePositions } from '../engine/lineSuggestion';
import { buildPresetRail100 } from '../engine/presets';
import { closestSOnRibbon, defaultRails, deriveInnerRail, evalEdgeAtS, isPointInRibbon } from '../engine/ribbon';
import type { Axis, EdgeNode, EditLogEntry, PresetName, RibbonState } from '../engine/types';
import { canStartNewUpload, incrementFreeUploadsUsed } from './gate';

export type Step = 'upload' | 'edit' | 'export';
export type RailKey = 'rail0' | 'rail25' | 'rail75' | 'rail100';
const RAIL_KEYS: RailKey[] = ['rail0', 'rail25', 'rail75', 'rail100'];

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
  updateNodePosition: (rail: RailKey, id: string, x: number, y: number) => void;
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
  return {
    axis,
    linePos,
    boundStart,
    boundEnd,
    ...defaultRails(axis, linePos, boundStart, boundEnd, width, height),
  };
}

const EMPTY_RIBBON: RibbonState = {
  axis: 'row',
  linePos: 0.5,
  boundStart: 0.2,
  boundEnd: 0.8,
  rail0: [],
  rail25: [],
  rail75: [],
  rail100: [],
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
      rail0: translate(ribbon.rail0),
      rail25: translate(ribbon.rail25),
      rail75: translate(ribbon.rail75),
      rail100: translate(ribbon.rail100),
    };
    recorder.push(next);
    set({ ribbon: next });
  },

  setBounds(start: number, end: number) {
    const { ribbon, canvasWidth, canvasHeight, recorder } = get();
    const clampedStart = Math.min(start, end - 0.02);
    const clampedEnd = Math.max(end, start + 0.02);
    const oldSpan = ribbon.boundEnd - ribbon.boundStart || 1;
    const newSpan = clampedEnd - clampedStart;
    const scaleAlong = newSpan / oldSpan;
    const dim = ribbon.axis === 'row' ? canvasWidth : canvasHeight;
    const oldLineAlong = ribbon.boundStart * dim;
    const newLineAlong = clampedStart * dim;

    const rescale = (nodes: EdgeNode[]) =>
      nodes.map((n) => {
        const oldAlong = ribbon.axis === 'row' ? n.x : n.y;
        const along = newLineAlong + (oldAlong - oldLineAlong) * scaleAlong;
        return ribbon.axis === 'row' ? { ...n, x: along } : { ...n, y: along };
      });

    const next: RibbonState = {
      ...ribbon,
      boundStart: clampedStart,
      boundEnd: clampedEnd,
      rail0: rescale(ribbon.rail0),
      rail25: rescale(ribbon.rail25),
      rail75: rescale(ribbon.rail75),
      rail100: rescale(ribbon.rail100),
    };
    recorder.push(next);
    set({ ribbon: next });
  },

  updateNodePosition(rail: RailKey, id: string, x: number, y: number) {
    const { ribbon, recorder } = get();
    const nodes = ribbon[rail].map((n) => (n.id === id ? { ...n, x, y } : n));
    const next: RibbonState = { ...ribbon, [rail]: nodes };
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
    const s = closestSOnRibbon(ribbon, x, y);
    const groupId = nanoid(6);
    const next: RibbonState = { ...ribbon };
    for (const key of RAIL_KEYS) {
      const pos = evalEdgeAtS(ribbon[key], s);
      next[key] = [...ribbon[key], { id: `${groupId}-${key}`, s, ...pos }];
    }
    recorder.pushImmediate(next);
    set({ ribbon: next });
    return true;
  },

  removeLastCrossSection() {
    const { ribbon, recorder } = get();
    if (ribbon.rail0.length <= 2) return;
    const next: RibbonState = { ...ribbon };
    for (const key of RAIL_KEYS) {
      next[key] = ribbon[key].slice(0, -1);
    }
    recorder.pushImmediate(next);
    set({ ribbon: next });
  },

  applyPreset(name: PresetName) {
    const { ribbon, canvasWidth, canvasHeight, recorder } = get();
    const rail100 = buildPresetRail100(
      name,
      ribbon.axis,
      ribbon.linePos,
      ribbon.boundStart,
      ribbon.boundEnd,
      canvasWidth,
      canvasHeight,
    );
    const { rail0 } = defaultRails(
      ribbon.axis,
      ribbon.linePos,
      ribbon.boundStart,
      ribbon.boundEnd,
      canvasWidth,
      canvasHeight,
    );
    const rail25 = deriveInnerRail(rail0, rail100, 0.25, 'r25');
    const rail75 = deriveInnerRail(rail0, rail100, 0.75, 'r75');
    const next: RibbonState = { ...ribbon, rail0, rail25, rail75, rail100 };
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
