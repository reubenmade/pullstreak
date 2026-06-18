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

self.onmessage = async (e: MessageEvent<SubjectWorkerRequest>) => {
  const msg = e.data;
  const { preload, removeBackground } = await import('@imgly/background-removal');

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
    const blob = await removeBackground(msg.file, {
      ...config,
      progress: (_key, current, total) => {
        self.postMessage({
          type: 'progress',
          jobId: msg.jobId,
          label: 'finding subject',
          fraction: total > 0 ? current / total : null,
        } satisfies SubjectWorkerResponse);
      },
    });
    self.postMessage({ type: 'done', jobId: msg.jobId, blob } satisfies SubjectWorkerResponse);
  } catch (error) {
    self.postMessage({
      type: 'error',
      jobId: msg.jobId,
      message: error instanceof Error ? error.message : String(error),
    } satisfies SubjectWorkerResponse);
  }
};
