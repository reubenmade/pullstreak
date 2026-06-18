import { useRef, useState } from 'react';
import { usePixelStretchStore } from '../state/store';

export function UploadScreen() {
  const loadImageFromFile = usePixelStretchStore((s) => s.loadImageFromFile);
  const unlimitedBadgeCopy = usePixelStretchStore((s) => s.pricingConfig.unlimited_badge_copy);
  const inputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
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
      <div className="upload-wipe-layer" aria-hidden="true">
        <svg
          viewBox="0 0 360 760"
          preserveAspectRatio="none"
          className="upload-wipe-svg"
        >
          <defs>
            <linearGradient id="uploadPixelGradient" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#ffd98a" />
              <stop offset="0.14" stopColor="#ffb14f" />
              <stop offset="0.3" stopColor="#f0703f" />
              <stop offset="0.46" stopColor="#d23f56" />
              <stop offset="0.6" stopColor="#c33a5e" />
              <stop offset="0.76" stopColor="#8a2f7a" />
              <stop offset="0.9" stopColor="#5a2a86" />
              <stop offset="1" stopColor="#3a1d6e" />
            </linearGradient>
          </defs>
          <path
            d="M70,300 C230,330 90,520 300,640"
            fill="none"
            stroke="url(#uploadPixelGradient)"
            strokeWidth="56"
            strokeLinecap="round"
          />
        </svg>
        <div className="upload-wipe-edge" />
      </div>
      <div className="top-chrome" aria-hidden="true">
        <span className="brand-mark">PULLSTREAK</span>
      </div>
      <div className="upload-free-pill" aria-hidden="true">
        <span>2 photos free</span>
        <i />
        <span>{unlimitedBadgeCopy}</span>
      </div>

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
        <button
          className="upload-secondary-link"
          onClick={() => cameraInputRef.current?.click()}
        >
          take one now
        </button>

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
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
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
