import type { EditLogEntry, RibbonState } from './types';

function cloneState(state: RibbonState): RibbonState {
  return {
    axis: state.axis,
    linePos: state.linePos,
    boundStart: state.boundStart,
    boundEnd: state.boundEnd,
    rail0: state.rail0.map((n) => ({ ...n })),
    rail25: state.rail25.map((n) => ({ ...n })),
    rail75: state.rail75.map((n) => ({ ...n })),
    rail100: state.rail100.map((n) => ({ ...n })),
  };
}

/** Records timestamped state snapshots throughout an editing session. */
export class EditLogRecorder {
  private entries: EditLogEntry[] = [];
  private startedAt: number | null = null;
  private lastPushAt = -Infinity;
  private readonly minIntervalMs = 33; // ~30Hz while dragging

  start(initial: RibbonState) {
    this.startedAt = performance.now();
    this.entries = [{ t: 0, state: cloneState(initial) }];
    this.lastPushAt = 0;
  }

  /** Force-push regardless of throttle, e.g. for discrete events (axis change, preset tap). */
  pushImmediate(state: RibbonState) {
    if (this.startedAt == null) this.start(state);
    const t = performance.now() - this.startedAt!;
    this.entries.push({ t, state: cloneState(state) });
    this.lastPushAt = t;
  }

  /** Throttled push, intended to be called every animation frame while interacting. */
  push(state: RibbonState) {
    if (this.startedAt == null) {
      this.start(state);
      return;
    }
    const t = performance.now() - this.startedAt;
    if (t - this.lastPushAt < this.minIntervalMs) return;
    this.entries.push({ t, state: cloneState(state) });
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
  if (entries.length === 1) return [{ t: 0, state: entries[0].state }];

  const squashed: EditLogEntry[] = [{ t: 0, state: entries[0].state }];
  let cursor = 0;
  for (let i = 1; i < entries.length; i++) {
    const rawGap = entries[i].t - entries[i - 1].t;
    const gap = rawGap > idleThresholdMs ? idleKeepMs : Math.max(0, rawGap);
    cursor += gap;
    squashed.push({ t: cursor, state: entries[i].state });
  }

  const naturalDuration = squashed[squashed.length - 1].t || 1;
  let scale = 1;
  if (naturalDuration > maxDurationMs) scale = maxDurationMs / naturalDuration;
  else if (naturalDuration < minDurationMs) scale = Math.min(3, minDurationMs / naturalDuration);

  return squashed.map((e) => ({ t: e.t * scale, state: e.state }));
}

/** Returns the state that was active at playback time `t` (ms), with a running cursor for perf. */
export function makeStateSampler(entries: EditLogEntry[]) {
  let i = 0;
  return (t: number): RibbonState => {
    while (i < entries.length - 1 && entries[i + 1].t <= t) i++;
    return entries[i].state;
  };
}
