import { useEffect, useRef, useState } from 'react';
import { exportStillBlob, recordReplayVideo } from '../engine/exportVideo';
import { bucket, track } from '../lib/analytics';
import { usePixelStretchStore } from '../state/store';

const SHARE_CAPTION = 'I just did the pixel stretch trend in seconds 🤯 #pixelstretch';

function extensionFor(mime: string) {
  if (mime.includes('mp4')) return 'mp4';
  return 'webm';
}

function isMobileDevice() {
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (nav.userAgentData?.mobile !== undefined) return nav.userAgentData.mobile;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

export function ExportScreen() {
  const image = usePixelStretchStore((s) => s.image);
  const subjectImage = usePixelStretchStore((s) => s.subjectImage);
  const ribbon = usePixelStretchStore((s) => s.ribbon);
  const secondaryRibbon = usePixelStretchStore((s) => s.secondaryRibbon);
  const ribbonOpacity = usePixelStretchStore((s) => s.ribbonOpacity);
  const ribbonLayerMode = usePixelStretchStore((s) => s.ribbonLayerMode);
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

    const renderOptions = { ribbonOpacity, ribbonLayerMode, subjectImage, secondaryRibbon };
    const startedAt = performance.now();

    track('export_render_started', { asset_type: 'photo' });
    exportStillBlob(image, ribbon, canvasWidth, canvasHeight, renderOptions)
      .then((blob) => {
        setStillUrl(URL.createObjectURL(blob));
        track('export_render_completed', {
          asset_type: 'photo',
          duration_bucket: bucket(performance.now() - startedAt, [200, 1000, 3000]),
        });
      })
      .catch(() => {
        track('export_render_failed', {
          asset_type: 'photo',
          browser: navigator.userAgent,
          error_code: 'still_render_failed',
        });
      });

    const log = getCompressedLog();
    track('export_render_started', { asset_type: 'video' });
    recordReplayVideo(
      image,
      log,
      canvasWidth,
      canvasHeight,
      renderOptions,
      (p) => setProgress(p.fraction),
      isMobileDevice(),
    )
      .then((blob) => {
        setVideoBlob(blob);
        setVideoUrl(URL.createObjectURL(blob));
        track('export_render_completed', {
          asset_type: 'video',
          duration_bucket: bucket(performance.now() - startedAt, [1000, 4000, 10000]),
        });
      })
      .catch((e) => {
        setVideoError(e instanceof Error ? e.message : 'Video export failed');
        track('export_render_failed', {
          asset_type: 'video',
          browser: navigator.userAgent,
          error_code: e instanceof Error ? e.message : 'unknown',
        });
      })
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

  // A plain <a download> save on iOS/iPadOS Safari lands in the Files app,
  // not Camera Roll - there's no web API that writes to Photos directly.
  // The only way to reach the "Save Image"/"Save Video" Camera Roll option
  // is the native share sheet via the Web Share API with a file attached,
  // so that's tried first on mobile. Desktop always goes straight to a
  // download (Downloads is the expected destination there) - some desktop
  // browsers now support navigator.share too, so we gate on device type
  // rather than feature support to avoid surprising desktop users with an
  // OS share sheet.
  async function saveAsset(blob: Blob, filename: string, assetType: 'photo' | 'video') {
    const file = new File([blob], filename, { type: blob.type });
    const nav = navigator as Navigator & {
      canShare?: (data: { files: File[] }) => boolean;
      share?: (data: { files?: File[]; text?: string }) => Promise<void>;
    };
    const canUseShare = isMobileDevice() && Boolean(nav.canShare?.({ files: [file] }) && nav.share);
    if (canUseShare) {
      try {
        await nav.share!({ files: [file], text: SHARE_CAPTION });
        track('export_shared', { asset_type: assetType, method: 'native_share' });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          // User deliberately dismissed the share sheet - don't surprise
          // them with a download they didn't ask for.
          return;
        }
        // Real failure (e.g. share rejected the file) - fall back to download.
      }
    }
    track('export_downloaded', { asset_type: assetType, method: canUseShare ? 'share_failed_download' : 'direct_download' });
    downloadBlob(blob, filename);
  }

  async function handleShareVideo() {
    if (!videoBlob) return;
    await saveAsset(videoBlob, `pixel-stretch.${extensionFor(videoBlob.type)}`, 'video');
  }

  return (
    <div className="export-screen">
      <div className="editor-topbar">
        <button className="icon-btn" onClick={backToEdit} aria-label="Back to editor">
          ‹
        </button>
        <span className="editor-step-label">PULLSTREAK</span>
        <span className="editor-topbar-spacer" />
      </div>

      <div className="export-preview">
        <h1 className="export-title">{generating ? 'Rendering replay…' : videoError ? 'Looking good' : "It's ready"}</h1>
        <div className="export-media-shell">
          {videoUrl ? (
            <video src={videoUrl} className="export-media" controls loop playsInline />
          ) : stillUrl ? (
            <img src={stillUrl} className="export-media" alt="Pixel stretch result" />
          ) : (
            <div className="export-placeholder">Rendering…</div>
          )}
          <div className="export-format-tag">9:16 · 1080p</div>
        </div>
        {generating && (
          <div className="export-progress">
            <div className="export-progress-track">
              <div className="export-progress-bar" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <span>stitching your stretch + warp</span>
          </div>
        )}
        {videoError && <p className="export-error">Video export isn't supported on this browser — you can still save the image below.</p>}
      </div>

      <div className="export-controls">
        {videoBlob && (
          <button className="primary-btn" onClick={handleShareVideo}>
            Share Replay Video
          </button>
        )}
        <div className="export-secondary-row">
          {stillUrl && (
            <button
              className="secondary-btn"
              onClick={() =>
                fetch(stillUrl)
                  .then((r) => r.blob())
                  .then((b) => saveAsset(b, 'pixel-stretch.png', 'photo'))
              }
            >
              Save photo
            </button>
          )}
          {videoBlob && (
            <button
              className="secondary-btn"
              onClick={() => saveAsset(videoBlob, `pixel-stretch.${extensionFor(videoBlob.type)}`, 'video')}
            >
              Save video
            </button>
          )}
        </div>
        <button className="tertiary-btn" onClick={startOver}>
          ↻ Make another
        </button>
      </div>
    </div>
  );
}
