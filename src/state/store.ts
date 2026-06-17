import { nanoid } from 'nanoid';
import { create } from 'zustand';
import { EditLogRecorder, compressForReplay } from '../engine/editLog';
import { suggestLinePositions } from '../engine/lineSuggestion';
import { buildPresetFarNodes } from '../engine/presets';
import { defaultFarNodes } from '../engine/ribbon';
import type { Axis, EditLogEntry, PresetName, RibbonState } from '../engine/types';
import { canStartNewUpload, incrementFreeUploadsUsed } from './gate';

export type Step = 'upload' | 'edit' | 'export';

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
  updateFarNodePosition: (id: string, x: number, y: number) => void;
  commitInteraction: () => void;
  addFarNode: () => void;
  removeLastFarNode: () => void;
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
    farNodes: defaultFarNodes(axis, linePos, boundStart, boundEnd, width, height),
  };
}

export const usePixelStretchStore = create<PixelStretchState>((set, get) => ({
  step: 'upload',
  image: null,
  canvasWidth: 0,
  canvasHeight: 0,
  ribbon: { axis: 'row', linePos: 0.5, boundStart: 0.2, boundEnd: 0.8, farNodes: [] },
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
    const farNodes = ribbon.farNodes.map((n) =>
      ribbon.axis === 'row' ? { ...n, y: n.y + delta } : { ...n, x: n.x + delta },
    );
    const next: RibbonState = { ...ribbon, linePos: pos, farNodes };
    recorder.push(next);
    set({ ribbon: next });
  },

  setBounds(start: number, end: number) {
    const { ribbon, canvasWidth, canvasHeight, recorder } = get();
    const clampedStart = Math.min(start, end - 0.02);
    const clampedEnd = Math.max(end, start + 0.02);
    // Re-derive far nodes proportionally so the warp shape stays attached to
    // the segment rather than jumping when bounds change.
    const oldSpan = ribbon.boundEnd - ribbon.boundStart || 1;
    const newSpan = clampedEnd - clampedStart;
    const scaleAlong = newSpan / oldSpan;
    const dest = { width: canvasWidth, height: canvasHeight };
    const farNodes = ribbon.farNodes.map((n) => {
      const oldAlong = ribbon.axis === 'row' ? n.x : n.y;
      const oldLineAlong =
        ribbon.axis === 'row' ? ribbon.boundStart * dest.width : ribbon.boundStart * dest.height;
      const newLineAlong =
        ribbon.axis === 'row' ? clampedStart * dest.width : clampedStart * dest.height;
      const along = newLineAlong + (oldAlong - oldLineAlong) * scaleAlong;
      return ribbon.axis === 'row' ? { ...n, x: along } : { ...n, y: along };
    });
    const next: RibbonState = { ...ribbon, boundStart: clampedStart, boundEnd: clampedEnd, farNodes };
    recorder.push(next);
    set({ ribbon: next });
  },

  updateFarNodePosition(id: string, x: number, y: number) {
    const { ribbon, recorder } = get();
    const farNodes = ribbon.farNodes.map((n) => (n.id === id ? { ...n, x, y } : n));
    const next: RibbonState = { ...ribbon, farNodes };
    recorder.push(next);
    set({ ribbon: next });
  },

  commitInteraction() {
    const { ribbon, recorder } = get();
    recorder.pushImmediate(ribbon);
  },

  addFarNode() {
    const { ribbon, recorder } = get();
    const nodes = [...ribbon.farNodes].sort((a, b) => a.s - b.s);
    let gapIdx = 0;
    let gapSize = -1;
    for (let i = 0; i < nodes.length - 1; i++) {
      const gap = nodes[i + 1].s - nodes[i].s;
      if (gap > gapSize) {
        gapSize = gap;
        gapIdx = i;
      }
    }
    const a = nodes[gapIdx];
    const b = nodes[gapIdx + 1];
    const newS = (a.s + b.s) / 2;
    const newNode = { id: nanoid(6), s: newS, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const farNodes = [...nodes.slice(0, gapIdx + 1), newNode, ...nodes.slice(gapIdx + 1)];
    const next: RibbonState = { ...ribbon, farNodes };
    recorder.pushImmediate(next);
    set({ ribbon: next });
  },

  removeLastFarNode() {
    const { ribbon, recorder } = get();
    if (ribbon.farNodes.length <= 2) return;
    const nodes = [...ribbon.farNodes].sort((a, b) => a.s - b.s);
    // remove an interior node (never the s=0 / s=1 endpoints)
    const interiorIdx = nodes.length - 2;
    const farNodes = nodes.filter((_, i) => i !== interiorIdx);
    const next: RibbonState = { ...ribbon, farNodes };
    recorder.pushImmediate(next);
    set({ ribbon: next });
  },

  applyPreset(name: PresetName) {
    const { ribbon, canvasWidth, canvasHeight, recorder } = get();
    const farNodes = buildPresetFarNodes(
      name,
      ribbon.axis,
      ribbon.linePos,
      ribbon.boundStart,
      ribbon.boundEnd,
      canvasWidth,
      canvasHeight,
    );
    const next: RibbonState = { ...ribbon, farNodes };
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
      ribbon: { axis: 'row', linePos: 0.5, boundStart: 0.2, boundEnd: 0.8, farNodes: [] },
    });
  },

  dismissPaywall() {
    set({ showPaywall: false });
  },

  getCompressedLog() {
    return compressForReplay(get().recorder.getEntries());
  },
}));
