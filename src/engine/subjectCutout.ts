import type { SubjectWorkerRequest, SubjectWorkerResponse } from './subjectWorker';

export interface SubjectCutoutProgress {
  label: string;
  fraction: number | null;
}

let worker: Worker | null = null;
let nextJobId = 0;
const pending = new Map<
  number,
  { resolve: (image: HTMLImageElement) => void; reject: (error: Error) => void; onProgress?: (p: SubjectCutoutProgress) => void }
>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./subjectWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<SubjectWorkerResponse>) => {
    const msg = e.data;
    if (msg.type === 'preload-done') return;
    const job = pending.get(msg.jobId);
    if (!job) return;
    if (msg.type === 'progress') {
      job.onProgress?.({ label: msg.label, fraction: msg.fraction });
      return;
    }
    pending.delete(msg.jobId);
    if (msg.type === 'done') {
      const url = URL.createObjectURL(msg.blob);
      const image = new Image();
      image.onload = () => job.resolve(image);
      image.onerror = () => job.reject(new Error('Failed to decode subject cutout'));
      image.src = url;
    } else {
      job.reject(new Error(msg.message));
    }
  };
  return worker;
}

/** Kicks off the model download + ONNX session setup in the background worker, well before any image is uploaded. */
export function preloadSubjectModel() {
  getWorker().postMessage({ type: 'preload' } satisfies SubjectWorkerRequest);
}

export function createSubjectCutout(
  file: File,
  onProgress?: (progress: SubjectCutoutProgress) => void,
): Promise<HTMLImageElement> {
  onProgress?.({ label: 'loading subject model', fraction: null });
  const jobId = ++nextJobId;
  return new Promise((resolve, reject) => {
    pending.set(jobId, { resolve, reject, onProgress });
    getWorker().postMessage({ type: 'run', jobId, file } satisfies SubjectWorkerRequest);
  });
}
