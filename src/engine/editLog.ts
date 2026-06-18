import type { EditLogEntry, RibbonState } from './types';

export function cloneRibbonState(state: RibbonState): RibbonState {
  return {
    axis: state.axis,
    linePos: state.linePos,
    boundStart: state.boundStart,
    boundEnd: state.boundEnd,
    customStart: { ...state.customStart },
    customEnd: { ...state.customEnd },
    laneA: state.laneA.map((n) => ({ ...n })),
    laneB: state.laneB.map((n) => ({ ...n })),
    laneC: state.laneC.map((n) => ({ ...n })),
    laneD: state.laneD.map((n) => ({ ...n })),
  };
}

/** Records timestamped state snapshots throughout an editing session. */
export class EditLogRecorder {
  private entries: EditLogEntry[] = [];
  private startedAt: number | null = null;
  private lastPushAt = -Infinity;
  private readonly minIntervalMs = 33; // ~30Hz while dragging

  start(initial: RibbonState, secondary?: RibbonState | null) {
    this.startedAt = performance.now();
    this.entries = [
      {
        t: 0,
        state: cloneRibbonState(initial),
        secondaryState: secondary ? cloneRibbonState(secondary) : null,
      },
    ];
    this.lastPushAt = 0;
  }

  /** Force-push regardless of throttle, e.g. for discrete events (axis change, preset tap). */
  pushImmediate(state: RibbonState, secondary?: RibbonState | null) {
    if (this.startedAt == null) this.start(state, secondary);
    const t = performance.now() - this.startedAt!;
    this.entries.push({
      t,
      state: cloneRibbonState(state),
      secondaryState: secondary ? cloneRibbonState(secondary) : null,
    });
    this.lastPushAt = t;
  }

  /** Throttled push, intended to be called every animation frame while interacting. */
  push(state: RibbonState, secondary?: RibbonState | null) {
    if (this.startedAt == null) {
      this.start(state, secondary);
      return;
    }
    const t = performance.now() - this.startedAt;
    if (t - this.lastPushAt < this.minIntervalMs) return;
    this.entries.push({
      t,
      state: cloneRibbonState(state),
      secondaryState: secondary ? cloneRibbonState(secondary) : null,
    });
    this.lastPushAt = t;
  }

  getEntries(): EditLogEntry[] {
    return this.entries;
  }

  reset() {
    this.entries = [];
    this.startedAt = null;
    this.lastPushAt = -Infinity;
  }
}

export interface CompressOptions {
  /** gaps longer than this (ms, real time) are treated as a "pause" and squashed */
  idleThresholdMs?: number;
  /** how much of a squashed pause to keep, so cuts don't feel instantaneous */
  idleKeepMs?: number;
  /** desired final replay duration range */
  minDurationMs?: number;
  maxDurationMs?: number;
}

/**
 * Cuts dead time out of a raw edit log and rescales it into a punchy, fixed
 * duration range so a replay always feels intentional regardless of how long
 * the real editing session took.
 */
export function compressForReplay(
  entries: EditLogEntry[],
  opts: CompressOptions = {},
): EditLogEntry[] {
  const { idleThresholdMs = 500, idleKeepMs = 120, minDurationMs = 2500, maxDurationMs = 9000 } =
    opts;
  if (entries.length === 0) return entries;
  if (entries.length === 1) {
    return [{ t: 0, state: entries[0].state, secondaryState: entries[0].secondaryState }];
  }

  const squashed: EditLogEntry[] = [
    { t: 0, state: entries[0].state, secondaryState: entries[0].secondaryState },
  ];
  let cursor = 0;
  for (let i = 1; i < entries.length; i++) {
    const rawGap = entries[i].t - entries[i - 1].t;
    const gap = rawGap > idleThresholdMs ? idleKeepMs : Math.max(0, rawGap);
    cursor += gap;
    squashed.push({ t: cursor, state: entries[i].state, secondaryState: entries[i].secondaryState });
  }

  const naturalDuration = squashed[squashed.length - 1].t || 1;
  let scale = 1;
  if (naturalDuration > maxDurationMs) scale = maxDurationMs / naturalDuration;
  else if (naturalDuration < minDurationMs) scale = Math.min(3, minDurationMs / naturalDuration);

  return squashed.map((e) => ({
    t: e.t * scale,
    state: e.state,
    secondaryState: e.secondaryState,
  }));
}

/** Returns the state that was active at playback time `t` (ms), with a running cursor for perf. */
export function makeStateSampler(entries: EditLogEntry[]) {
  let i = 0;
  return (t: number): EditLogEntry => {
    while (i < entries.length - 1 && entries[i + 1].t <= t) i++;
    return entries[i];
  };
}
