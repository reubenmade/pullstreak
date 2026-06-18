/// <reference lib="webworker" />

// Runs @imgly/background-removal's model download + ONNX inference off the
// main thread entirely, regardless of its own internal proxyToWorker option
// (which only ever applies to the WebGPU path) - so dragging dots on the
// canvas stays smooth while a cutout is in flight, and the model can be
// warmed up before the user has even picked a photo.

export type SubjectWorkerRequest =
  | { type: 'preload' }
  | { type: 'run'; jobId: number; file: File };

export type SubjectWorkerResponse =
  | { type: 'preload-done' }
  | { type: 'progress'; jobId: number; label: string; fraction: number | null }
  | { type: 'done'; jobId: number; blob: Blob }
  | { type: 'error'; jobId: number; message: string };

const config = {
  model: 'isnet_quint8' as const,
  publicPath: new URL('/models/', self.location.origin).toString(),
  output: { format: 'image/png' as const, quality: 0.92 },
};

// isnet's alpha matte is unreliable in two ways that both show up as
// artifacts once the subject is drawn on top of the ribbon (`behindSubject`
// mode): it paints disconnected blobs over busy backgrounds (sky/clouds,
// smoke, dust - can be large, not just speckles), and it leaves a ragged,
// flickering band of partial alpha right at the subject's own silhouette
// (worst on reflective/translucent edges like glass). Photos here have
// exactly one subject, so the fix for both is the same: binarize the mask,
// morphologically clean it up, and keep only the single largest connected
// blob - then re-soften the edge so it isn't pixel-stairstepped.
const BIN_ALPHA_THRESHOLD = 96;
// Erode first - before picking the largest blob - so ragged tendrils get
// fully erased (not just shrunk) however they're shaped: a protrusion fused
// flush along the whole edge of the subject has no "neck" a single
// erode+dilate pass can pinch through, but enough erosion passes still eat
// it down to nothing while the (much larger) subject only shrinks a little.
// Dilating back afterward regrows the kept blob's envelope cleanly, instead
// of replaying the noisy edge alpha that was just discarded.
const MORPH_RADIUS_ITERATIONS = 3;
const MORPH_CLOSE_ITERATIONS = 1; // fills small interior holes/punctures (e.g. reflections)
const EDGE_BLUR_RADIUS = 2;

function isLikelyMobileSafariWorker(): boolean {
  const ua = self.navigator?.userAgent ?? '';
  const isAppleMobile = /iPhone|iPad|iPod/i.test(ua);
  const isWebKit = /WebKit/i.test(ua);
  const isOtherBrowserShell = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return isAppleMobile && isWebKit && !isOtherBrowserShell;
}

function erode(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let fg = true;
      for (let dy = -1; dy <= 1 && fg; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) {
          fg = false;
          break;
        }
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width || mask[ny * width + nx] === 0) {
            fg = false;
            break;
          }
        }
      }
      out[y * width + x] = fg ? 1 : 0;
    }
  }
  return out;
}

function dilate(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let fg = false;
      for (let dy = -1; dy <= 1 && !fg; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx >= 0 && nx < width && mask[ny * width + nx] === 1) {
            fg = true;
            break;
          }
        }
      }
      out[y * width + x] = fg ? 1 : 0;
    }
  }
  return out;
}

/** Zeroes every connected blob in `mask` except the single largest one. */
function keepLargestComponent(mask: Uint8Array, width: number, height: number): void {
  const total = width * height;
  const labels = new Int32Array(total).fill(-1);
  const sizes: number[] = [];
  const stack = new Int32Array(total);

  for (let start = 0; start < total; start++) {
    if (labels[start] !== -1) continue;
    if (mask[start] === 0) {
      labels[start] = -2;
      continue;
    }
    const label = sizes.length;
    let size = 0;
    let top = 0;
    stack[top++] = start;
    labels[start] = label;
    while (top > 0) {
      const idx = stack[--top];
      size++;
      const x = idx % width;
      const y = (idx / width) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const nIdx = ny * width + nx;
          if (labels[nIdx] !== -1) continue;
          if (mask[nIdx] === 0) {
            labels[nIdx] = -2;
            continue;
          }
          labels[nIdx] = label;
          stack[top++] = nIdx;
        }
      }
    }
    sizes.push(size);
  }

  if (sizes.length === 0) return;
  let largestLabel = 0;
  for (let i = 1; i < sizes.length; i++) {
    if (sizes[i] > sizes[largestLabel]) largestLabel = i;
  }

  for (let i = 0; i < total; i++) {
    if (labels[i] !== largestLabel) mask[i] = 0;
  }
}

function boxBlur(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const tmp = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  const norm = 1 / (2 * radius + 1);

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        const xx = Math.min(width - 1, Math.max(0, x + k));
        sum += src[rowOff + xx];
      }
      tmp[rowOff + x] = sum * norm;
    }
  }
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        const yy = Math.min(height - 1, Math.max(0, y + k));
        sum += tmp[yy * width + x];
      }
      out[y * width + x] = sum * norm;
    }
  }
  return out;
}

function buildCleanSilhouette(imageData: ImageData): void {
  const { data, width, height } = imageData;
  const total = width * height;

  let mask: Uint8Array = new Uint8Array(total);
  for (let i = 0; i < total; i++) mask[i] = data[i * 4 + 3] > BIN_ALPHA_THRESHOLD ? 1 : 0;

  for (let i = 0; i < MORPH_RADIUS_ITERATIONS; i++) mask = erode(mask, width, height);

  keepLargestComponent(mask, width, height);

  for (let i = 0; i < MORPH_RADIUS_ITERATIONS; i++) mask = dilate(mask, width, height);

  for (let i = 0; i < MORPH_CLOSE_ITERATIONS; i++) mask = dilate(mask, width, height);
  for (let i = 0; i < MORPH_CLOSE_ITERATIONS; i++) mask = erode(mask, width, height);

  const blurred = boxBlur(Float32Array.from(mask, (v) => v * 255), width, height, EDGE_BLUR_RADIUS);
  for (let i = 0; i < total; i++) {
    data[i * 4 + 3] = Math.round(blurred[i]);
  }
}

async function cleanMask(maskBlob: Blob): Promise<Blob> {
  if (isLikelyMobileSafariWorker()) {
    // iPhone/iPad Safari is much more likely to kill the tab during the extra
    // post-processing pass than during the model inference itself. Falling
    // back to the raw mask there trades some edge cleanup for stability.
    return maskBlob;
  }
  const bitmap = await createImageBitmap(maskBlob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('OffscreenCanvas 2D context unavailable');
  ctx.drawImage(bitmap, 0, 0);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  buildCleanSilhouette(imageData);
  ctx.putImageData(imageData, 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

self.onmessage = async (e: MessageEvent<SubjectWorkerRequest>) => {
  const msg = e.data;
  const { preload, segmentForeground, applySegmentationMask } = await import('@imgly/background-removal');

  if (msg.type === 'preload') {
    try {
      await preload(config);
    } catch (error) {
      console.warn('Subject model preload failed', error);
    }
    self.postMessage({ type: 'preload-done' } satisfies SubjectWorkerResponse);
    return;
  }

  try {
    const maskBlob = await segmentForeground(msg.file, {
      ...config,
      progress: (_key, current, total) => {
        self.postMessage({
          type: 'progress',
          jobId: msg.jobId,
          label: 'finding subject',
          fraction: total > 0 ? (current / total) * 0.85 : null,
        } satisfies SubjectWorkerResponse);
      },
    });
    const cleanedMaskBlob = await cleanMask(maskBlob);
    const blob = await applySegmentationMask(msg.file, cleanedMaskBlob, config);
    self.postMessage({ type: 'done', jobId: msg.jobId, blob } satisfies SubjectWorkerResponse);
  } catch (error) {
    self.postMessage({
      type: 'error',
      jobId: msg.jobId,
      message: error instanceof Error ? error.message : String(error),
    } satisfies SubjectWorkerResponse);
  }
};
