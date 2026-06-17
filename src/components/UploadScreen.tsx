import { useRef, useState } from 'react';
import { usePixelStretchStore } from '../state/store';

export function UploadScreen() {
  const loadImageFromFile = usePixelStretchStore((s) => s.loadImageFromFile);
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

      <div className="upload-content">
        <h1 className="upload-title">Pixel Stretch</h1>
        <p className="upload-subtitle">Turn any photo into the viral stretch &amp; warp effect</p>

        <button
          className={`upload-cta ${dragging ? 'dragging' : ''}`}
          onClick={() => inputRef.current?.click()}
        >
          <span className="upload-cta-icon">+</span>
          <span>Upload a Photo</span>
        </button>

        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="visually-hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
      </div>
    </div>
  );
}
