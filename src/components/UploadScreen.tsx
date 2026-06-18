import { useRef, useState } from 'react';
import { usePixelStretchStore } from '../state/store';

export function UploadScreen() {
  const loadImageFromFile = usePixelStretchStore((s) => s.loadImageFromFile);
  const unlimitedBadgeCopy = usePixelStretchStore((s) => s.pricingConfig.unlimited_badge_copy);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function handleFiles(files: FileList | null) {
    const file = files?.[0];
    if (file && file.type.startsWith('image/')) {
      void loadImageFromFile(file);
    }
  }

  return (
    <div
      className="upload-screen"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        handleFiles(e.dataTransfer.files);
      }}
    >
      <video
        className="upload-bg-video"
        src="/example.mp4"
        autoPlay
        muted
        loop
        playsInline
      />
      <div className="upload-scrim" />
      <div className="top-chrome" aria-hidden="true">
        <span className="brand-mark">PULLSTREAK</span>
        <span className="status-icons">▮▮▮ ▱</span>
      </div>
      <div className="upload-free-pill" aria-hidden="true">
        <span>2 photos free</span>
        <i />
        <span>{unlimitedBadgeCopy}</span>
      </div>
      <div className="upload-sample-label">▦ SAMPLE PHOTO</div>

      <div className="upload-content">
        <h1 className="upload-title">
          Stretch any photo into a <span>viral ribbon.</span>
        </h1>
        <p className="upload-subtitle">The pixel-stretch trend, in seconds, right on your phone.</p>

        <button
          className={`upload-cta ${dragging ? 'dragging' : ''}`}
          onClick={() => inputRef.current?.click()}
        >
          <span className="upload-cta-icon">+</span>
          <span>Upload a Photo</span>
        </button>
        <div className="upload-actions" aria-hidden="true">
          <div className="upload-mini-action">Camera</div>
          <div className="upload-mini-action">Library</div>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="visually-hidden"
          onChange={(e) => {
            handleFiles(e.currentTarget.files);
            e.currentTarget.value = '';
          }}
        />
      </div>
    </div>
  );
}
