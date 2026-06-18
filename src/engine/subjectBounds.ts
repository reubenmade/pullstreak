import type { Axis } from './types';

const SAMPLE_DIM = 200;
const ALPHA_THRESHOLD = 24;
const PADDING = 0.04;
const MIN_SPAN = 0.05;

/**
 * Finds where the cut-out subject sits along the line's own axis (x-fraction
 * for a horizontal line, y-fraction for a vertical one), so the sampled
 * segment can default to "covering the subject" instead of a fixed 20-80%.
 */
export function computeSubjectAxisBounds(image: HTMLImageElement, axis: Axis): { start: number; end: number } | null {
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  if (!w || !h) return null;

  const sampleW = Math.min(SAMPLE_DIM, w);
  const sampleH = Math.min(SAMPLE_DIM, h);
  const canvas = document.createElement('canvas');
  canvas.width = sampleW;
  canvas.height = sampleH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, sampleW, sampleH);

  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, sampleW, sampleH).data;
  } catch {
    return null;
  }

  let min = Infinity;
  let max = -Infinity;
  for (let y = 0; y < sampleH; y++) {
    for (let x = 0; x < sampleW; x++) {
      const alpha = data[(y * sampleW + x) * 4 + 3];
      if (alpha < ALPHA_THRESHOLD) continue;
      const coord = axis === 'row' ? x / sampleW : y / sampleH;
      if (coord < min) min = coord;
      if (coord > max) max = coord;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || max - min < MIN_SPAN) return null;

  return { start: Math.max(0, min - PADDING), end: Math.min(1, max + PADDING) };
}
