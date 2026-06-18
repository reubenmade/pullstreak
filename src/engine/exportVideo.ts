import { renderFrame } from './ribbon';
import { makeStateSampler } from './editLog';
import type { EditLogEntry, RenderOptions, RibbonState } from './types';

export function pickSupportedMimeType(preferMp4: boolean = false): string {
  const candidates = preferMp4
    ? ['video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
  for (const c of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c)) return c;
  }
  return '';
}

export async function exportStillBlob(
  image: HTMLImageElement,
  state: RibbonState,
  width: number,
  height: number,
  options?: RenderOptions,
  mime: string = 'image/png',
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  renderFrame(ctx, image, state, width, height, options);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))), mime);
  });
}

export interface ReplayProgress {
  fraction: number;
}

/**
 * Plays back a compressed edit log on an offscreen canvas in real time and
 * captures it directly via canvas.captureStream + MediaRecorder. No screen
 * capture permission is ever requested - this records the canvas itself.
 */
export async function recordReplayVideo(
  image: HTMLImageElement,
  compressedLog: EditLogEntry[],
  width: number,
  height: number,
  options?: RenderOptions,
  onProgress?: (p: ReplayProgress) => void,
  preferMp4: boolean = false,
): Promise<Blob> {
  if (compressedLog.length === 0) throw new Error('Nothing to replay');
  const mimeType = pickSupportedMimeType(preferMp4);
  if (!mimeType) throw new Error('Video recording is not supported in this browser.');

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const totalDuration = compressedLog[compressedLog.length - 1].t;
  const sampler = makeStateSampler(compressedLog);
  const finalEntry = compressedLog[compressedLog.length - 1];

  return new Promise((resolve, reject) => {
    recorder.onerror = (e) => reject(e);
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));

    recorder.start();
    const startedAt = performance.now();

    function tick() {
      const elapsed = performance.now() - startedAt;
      const entry = sampler(Math.min(elapsed, totalDuration));
      renderFrame(ctx!, image, entry.state, width, height, {
        ribbonOpacity: options?.ribbonOpacity ?? 1,
        ribbonLayerMode: options?.ribbonLayerMode ?? 'front',
        subjectImage: options?.subjectImage,
        secondaryRibbon: entry.secondaryState,
      });
      onProgress?.({ fraction: Math.min(1, elapsed / Math.max(1, totalDuration)) });

      if (elapsed < totalDuration) {
        requestAnimationFrame(tick);
      } else {
        renderFrame(ctx!, image, finalEntry.state, width, height, {
          ribbonOpacity: options?.ribbonOpacity ?? 1,
          ribbonLayerMode: options?.ribbonLayerMode ?? 'front',
          subjectImage: options?.subjectImage,
          secondaryRibbon: finalEntry.secondaryState,
        });
        // hold the final frame briefly so the finished result reads clearly
        setTimeout(() => recorder.stop(), 500);
      }
    }
    requestAnimationFrame(tick);
  });
}
