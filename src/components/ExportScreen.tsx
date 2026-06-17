import { useEffect, useRef, useState } from 'react';
import { exportStillBlob, recordReplayVideo } from '../engine/exportVideo';
import { usePixelStretchStore } from '../state/store';

const SHARE_CAPTION = 'I just did the pixel stretch trend in seconds 🤯 #pixelstretch';

function extensionFor(mime: string) {
  if (mime.includes('mp4')) return 'mp4';
  return 'webm';
}

export function ExportScreen() {
  const image = usePixelStretchStore((s) => s.image);
  const ribbon = usePixelStretchStore((s) => s.ribbon);
  const canvasWidth = usePixelStretchStore((s) => s.canvasWidth);
  const canvasHeight = usePixelStretchStore((s) => s.canvasHeight);
  const getCompressedLog = usePixelStretchStore((s) => s.getCompressedLog);
  const backToEdit = usePixelStretchStore((s) => s.backToEdit);
  const startOver = usePixelStretchStore((s) => s.startOver);

  const [stillUrl, setStillUrl] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoBlob, setVideoBlob] = useState<Blob | null>(null);
  const [progress, setProgress] = useState(0);
  const [generating, setGenerating] = useState(true);
  const [videoError, setVideoError] = useState<string | null>(null);
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return; // guard against double-run in dev StrictMode
    startedRef.current = true;
    if (!image) return;

    exportStillBlob(image, ribbon, canvasWidth, canvasHeight)
      .then((blob) => setStillUrl(URL.createObjectURL(blob)))
      .catch(() => {});

    const log = getCompressedLog();
    recordReplayVideo(image, log, canvasWidth, canvasHeight, (p) => setProgress(p.fraction))
      .then((blob) => {
        setVideoBlob(blob);
        setVideoUrl(URL.createObjectURL(blob));
      })
      .catch((e) => setVideoError(e instanceof Error ? e.message : 'Video export failed'))
      .finally(() => setGenerating(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleShareVideo() {
    if (!videoBlob) return;
    const ext = extensionFor(videoBlob.type);
    const file = new File([videoBlob], `pixel-stretch.${ext}`, { type: videoBlob.type });
    const nav = navigator as Navigator & {
      canShare?: (data: { files: File[] }) => boolean;
      share?: (data: { files?: File[]; text?: string }) => Promise<void>;
    };
    if (nav.canShare?.({ files: [file] }) && nav.share) {
      try {
        await nav.share({ files: [file], text: SHARE_CAPTION });
        return;
      } catch {
        // fall through to download
      }
    }
    downloadBlob(videoBlob, file.name);
  }

  return (
    <div className="export-screen">
      <div className="editor-topbar">
        <button className="icon-btn" onClick={backToEdit} aria-label="Back to editor">
          ‹
        </button>
        <span className="editor-step-label">Your stretch</span>
        <span className="editor-topbar-spacer" />
      </div>

      <div className="export-preview">
        {videoUrl ? (
          <video src={videoUrl} className="export-media" controls loop playsInline />
        ) : stillUrl ? (
          <img src={stillUrl} className="export-media" alt="Pixel stretch result" />
        ) : (
          <div className="export-placeholder">Rendering…</div>
        )}
        {generating && (
          <div className="export-progress">
            <div className="export-progress-track">
              <div className="export-progress-bar" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <span>Generating replay video…</span>
          </div>
        )}
        {videoError && <p className="export-error">Video export isn't supported on this browser — you can still save the image below.</p>}
      </div>

      <div className="export-controls">
        {videoBlob && (
          <button className="primary-btn" onClick={handleShareVideo}>
            Share Video
          </button>
        )}
        <div className="export-secondary-row">
          {stillUrl && (
            <button
              className="secondary-btn"
              onClick={() =>
                fetch(stillUrl)
                  .then((r) => r.blob())
                  .then((b) => downloadBlob(b, 'pixel-stretch.png'))
              }
            >
              Save Image
            </button>
          )}
          {videoBlob && (
            <button
              className="secondary-btn"
              onClick={() => downloadBlob(videoBlob, `pixel-stretch.${extensionFor(videoBlob.type)}`)}
            >
              Save Video
            </button>
          )}
        </div>
        <button className="tertiary-btn" onClick={startOver}>
          Make Another
        </button>
      </div>
    </div>
  );
}
