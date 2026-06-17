import { useState } from 'react';
import { PRESET_LIST } from '../engine/presets';
import { usePixelStretchStore } from '../state/store';
import { EditorCanvas } from './EditorCanvas';

export function EditorScreen() {
  const [phase, setPhase] = useState<'line' | 'shape'>('line');

  const ribbon = usePixelStretchStore((s) => s.ribbon);
  const setAxis = usePixelStretchStore((s) => s.setAxis);
  const removeLastCrossSection = usePixelStretchStore((s) => s.removeLastCrossSection);
  const applyPreset = usePixelStretchStore((s) => s.applyPreset);
  const goToExport = usePixelStretchStore((s) => s.goToExport);
  const startOver = usePixelStretchStore((s) => s.startOver);

  return (
    <div className="editor-screen">
      <div className="editor-topbar">
        <button className="icon-btn" onClick={startOver} aria-label="Start over">
          ‹
        </button>
        <span className="editor-step-label">
          {phase === 'line' ? 'Pick your line' : 'Stretch & warp'}
        </span>
        <span className="editor-topbar-spacer" />
      </div>

      <EditorCanvas phase={phase} />

      <div className="editor-controls">
        {phase === 'line' ? (
          <>
            <div className="axis-toggle">
              <button
                className={ribbon.axis === 'row' ? 'active' : ''}
                onClick={() => setAxis('row')}
              >
                Horizontal
              </button>
              <button
                className={ribbon.axis === 'column' ? 'active' : ''}
                onClick={() => setAxis('column')}
              >
                Vertical
              </button>
            </div>
            <p className="editor-hint">
              Drag the yellow dots to set the line's bounds, drag the pink dot to set the stretch
            </p>
            <button className="primary-btn" onClick={() => setPhase('shape')}>
              Next: Stretch &amp; Warp
            </button>
          </>
        ) : (
          <>
            <div className="preset-row">
              {PRESET_LIST.map((p) => (
                <button key={p.name} className="preset-btn" onClick={() => applyPreset(p.name)}>
                  {p.label}
                </button>
              ))}
            </div>

            <div className="node-row">
              <button className="secondary-btn" onClick={removeLastCrossSection}>
                Undo Point
              </button>
            </div>

            <p className="editor-hint">Tap the ribbon to add a twist point, drag the dots to bend it</p>
            <button className="primary-btn" onClick={goToExport}>
              Done — Export
            </button>
          </>
        )}
      </div>
    </div>
  );
}
