import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { PRESET_LIST } from '../engine/presets';
import { track } from '../lib/analytics';
import { usePixelStretchStore } from '../state/store';
import { EditorCanvas } from './EditorCanvas';

function PresetIcon({ name }: { name: string }) {
  if (name === 'snap') {
    return (
      <svg viewBox="0 0 44 28" aria-hidden="true">
        <path d="M7 14h30" />
      </svg>
    );
  }
  if (name === 'swoosh') {
    return (
      <svg viewBox="0 0 44 28" aria-hidden="true">
        <path d="M6 19c8-18 20 8 32-8" />
      </svg>
    );
  }
  if (name === 'wave') {
    return (
      <svg viewBox="0 0 44 28" aria-hidden="true">
        <path d="M5 15c5-11 10-11 16 0s11 11 18 0" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 44 28" aria-hidden="true">
      <path d="M26 14c0 5-4 8-9 7-6-1-9-7-6-13 4-8 17-8 22 0 5 9-1 18-10 19" />
    </svg>
  );
}

export function EditorScreen() {
  const [phase, setPhase] = useState<'line' | 'shape'>('line');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [controlsCollapsed, setControlsCollapsed] = useState(false);
  const [controlsReserve, setControlsReserve] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);

  const ribbon = usePixelStretchStore((s) => s.ribbon);
  const ribbonOpacity = usePixelStretchStore((s) => s.ribbonOpacity);
  const ribbonLayerMode = usePixelStretchStore((s) => s.ribbonLayerMode);
  const subjectStatus = usePixelStretchStore((s) => s.subjectStatus);
  const subjectProgress = usePixelStretchStore((s) => s.subjectProgress);
  const subjectMessage = usePixelStretchStore((s) => s.subjectMessage);
  const setAxis = usePixelStretchStore((s) => s.setAxis);
  const removeLastCrossSection = usePixelStretchStore((s) => s.removeLastCrossSection);
  const applyPreset = usePixelStretchStore((s) => s.applyPreset);
  const setRibbonOpacity = usePixelStretchStore((s) => s.setRibbonOpacity);
  const setRibbonLayerMode = usePixelStretchStore((s) => s.setRibbonLayerMode);
  const regenerateSubjectCutout = usePixelStretchStore((s) => s.regenerateSubjectCutout);
  const cancelSubjectCutout = usePixelStretchStore((s) => s.cancelSubjectCutout);
  const loadImageFromFile = usePixelStretchStore((s) => s.loadImageFromFile);
  const goToExport = usePixelStretchStore((s) => s.goToExport);
  const startOver = usePixelStretchStore((s) => s.startOver);

  function choosePhoto(files: FileList | null) {
    const file = files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    setPhase('line');
    setAdvancedOpen(false);
    setControlsCollapsed(false);
    void loadImageFromFile(file);
  }

  useEffect(() => {
    track('editor_phase_viewed', { phase });
  }, [phase]);

  // Reserves the controls panel's actual on-screen height for the canvas
  // area below it (see .editor-canvas-wrap), since the panel is absolutely
  // positioned and would otherwise float over the bottom of a tall photo -
  // covering the line/handles there with nothing left to drag. Re-measures
  // on its own whenever the panel's content (and so its height) changes,
  // e.g. toggling the Advanced section or collapsing the panel.
  useEffect(() => {
    const el = controlsRef.current;
    if (!el) return;
    const measure = () => setControlsReserve(Math.max(0, window.innerHeight - el.getBoundingClientRect().top));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  return (
    <div className="editor-screen" style={{ '--controls-reserve': `${controlsReserve}px` } as CSSProperties}>
      <div className="editor-topbar">
        <button
          className="icon-btn"
          onClick={() => {
            if (phase === 'shape') {
              setAdvancedOpen(false);
              setPhase('line');
            } else {
              startOver();
            }
          }}
          aria-label={phase === 'shape' ? 'Back to line picker' : 'Back to upload'}
        >
          ‹
        </button>
        <span className="editor-step-label">
          {phase === 'line' ? 'Pick your line' : 'Bend the ribbon'}
        </span>
        <button className="topbar-text-btn" onClick={() => inputRef.current?.click()}>
          Photo
        </button>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="visually-hidden"
        onChange={(e) => {
          choosePhoto(e.currentTarget.files);
          e.currentTarget.value = '';
        }}
      />

      <EditorCanvas phase={phase} />

      <div
        ref={controlsRef}
        className={`editor-controls${controlsCollapsed ? ' editor-controls--collapsed' : ''}`}
      >
        <button
          type="button"
          className="editor-controls-handle"
          onClick={() => setControlsCollapsed((value) => !value)}
          aria-expanded={!controlsCollapsed}
          aria-label={controlsCollapsed ? 'Show tools' : 'Hide tools'}
        >
          {controlsCollapsed ? (
            <span className="editor-controls-handle-next">Next</span>
          ) : (
            <span className="editor-controls-handle-arrow" aria-hidden="true">▾</span>
          )}
        </button>
        {controlsCollapsed ? null : phase === 'line' ? (
          <>
            {subjectStatus === 'processing' && (
              <div className="subject-inline">
                <div>
                  <span>Detecting subject</span>
                  <small>{subjectMessage || 'loading model'}</small>
                </div>
                <button onClick={cancelSubjectCutout}>Cancel</button>
                <div className="subject-inline-track">
                  <i style={{ width: `${Math.round((subjectProgress ?? 0.12) * 100)}%` }} />
                </div>
              </div>
            )}
            <p className="editor-control-label">Pull direction</p>
            <div className="axis-toggle">
              <button
                className={ribbon.axis === 'row' ? 'active' : ''}
                onClick={() => setAxis('row')}
                aria-label="Horizontal"
              >
                <span className="axis-toggle-icon" aria-hidden="true">↔</span>
                <span className="axis-toggle-label-text">Horizontal</span>
              </button>
              <button
                className={ribbon.axis === 'column' ? 'active' : ''}
                onClick={() => setAxis('column')}
                aria-label="Vertical"
              >
                <span className="axis-toggle-icon" aria-hidden="true">↕</span>
                <span className="axis-toggle-label-text">Vertical</span>
              </button>
              <button
                className={ribbon.axis === 'custom' ? 'active' : ''}
                onClick={() => setAxis('custom')}
                aria-label="Custom"
              >
                <span className="axis-toggle-icon" aria-hidden="true">⤢</span>
                <span className="axis-toggle-label-text">Custom</span>
              </button>
            </div>
            <p className="editor-hint">
              {ribbon.axis === 'custom'
                ? 'Drag either yellow dot to angle the line. Pull the arrow for length.'
                : 'Drag the yellow dots to set the sampled pixels. Pull either arrow for length.'}
            </p>
            <button className="primary-btn" onClick={() => setPhase('shape')}>
              Stretch it out
            </button>
          </>
        ) : (
          <>
            <p className="editor-control-label">Tap a shape — or grab any dot</p>
            <div className="preset-row">
              {PRESET_LIST.map((p) => (
                <button
                  key={p.name}
                  className="preset-btn preset-icon-btn"
                  onClick={() => applyPreset(p.name)}
                  aria-label={p.label}
                  title={p.label}
                >
                  <PresetIcon name={p.name} />
                </button>
              ))}
            </div>

            <div className="node-row">
              <button className="secondary-btn" onClick={removeLastCrossSection}>
                Undo Dot
              </button>
              <button className="secondary-btn" onClick={() => setAdvancedOpen((value) => !value)}>
                Advanced
              </button>
            </div>

            {advancedOpen && (
              <div className="advanced-panel">
                <label className="advanced-control">
                  <span>Ribbon transparency</span>
                  <input
                    type="range"
                    min="0.15"
                    max="1"
                    step="0.01"
                    value={ribbonOpacity}
                    onChange={(e) => setRibbonOpacity(Number(e.currentTarget.value))}
                  />
                </label>

                <div className="layer-toggle" role="group" aria-label="Ribbon layer order">
                  <button
                    className={ribbonLayerMode === 'behindSubject' ? 'active' : ''}
                    onClick={() => setRibbonLayerMode('behindSubject')}
                    disabled={subjectStatus !== 'ready'}
                  >
                    Behind subject
                  </button>
                  <button
                    className={ribbonLayerMode === 'front' ? 'active' : ''}
                    onClick={() => setRibbonLayerMode('front')}
                  >
                    In front
                  </button>
                </div>

                <div className={`subject-status ${subjectStatus}`}>
                  <span>{subjectMessage || 'subject detection idle'}</span>
                  {subjectStatus === 'processing' && subjectProgress != null && (
                    <span>{Math.round(subjectProgress * 100)}%</span>
                  )}
                  {subjectStatus === 'error' && (
                    <button onClick={() => void regenerateSubjectCutout()}>Try again</button>
                  )}
                </div>
              </div>
            )}

            <p className="editor-hint">
              Tap the ribbon to add a set of dots. Drag any dot to twist, or drag the line between them to move the
              whole set. Double-tap a dot to remove its set.
            </p>
            <button className="primary-btn" onClick={goToExport}>
              Export →
            </button>
          </>
        )}
      </div>
    </div>
  );
}
