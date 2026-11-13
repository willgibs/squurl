import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentType, type RefObject } from 'react';
import { GridController } from './controller';
import { Grid, type MorphImageProps } from './Grid';
import { indexOfId } from './layout';
import type { Morph } from './morph';
import { WaapiFocus } from './morphWaapi';
import { installTestApi } from './testApi';
import type { Source } from './source';

export interface MotionModule {
  MotionFocus: ComponentType<{ ctl: GridController; ref: RefObject<Morph | null> }>;
  MotionCardImage: ComponentType<MorphImageProps>;
}

export function App({ ctl, source, variant, motionMod }: { ctl: GridController; source: Source; variant: 'waapi' | 'motion'; motionMod: MotionModule | null }) {
  useSyncExternalStore(ctl.subscribe, ctl.getSnapshot);
  const morph = useRef<Morph | null>(null);
  const [cols, setCols] = useState(ctl.cols);
  const [latency, setLatency] = useState(source.latencyMs);

  const onOpen = useCallback((id: number) => morph.current?.open(id), []);

  useEffect(() => {
    installTestApi(ctl, source, morph, variant);
    const onKey = (e: KeyboardEvent) => {
      const m = morph.current;
      if (!m || m.openId < 0) return;
      if (e.key === 'Escape' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        m.close();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        const i = indexOfId(ctl.layout, m.openId) + (e.key === 'ArrowRight' ? 1 : -1);
        if (i >= 0 && i < ctl.layout.count) {
          ctl.focusIndex(i, false);
          m.go(ctl.layout.ids[i]);
        }
      }
    };
    const onClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('.focus-layer')) morph.current?.close();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('click', onClick);
    };
  }, [ctl, source, variant]);

  const Focus = variant === 'motion' && motionMod ? motionMod.MotionFocus : WaapiFocus;
  const sel = ctl.selection.size(ctl.total);
  return (
    <div className="app">
      <header className="toolbar">
        <strong>Masonry spike</strong>
        <label>
          Columns {cols}
          <input
            type="range"
            min={2}
            max={8}
            value={cols}
            onChange={(e) => {
              const n = Number(e.target.value);
              setCols(n);
              ctl.relayout(n, true);
            }}
          />
        </label>
        <label>
          Latency {latency} ms
          <input
            type="range"
            min={0}
            max={1000}
            step={10}
            value={latency}
            onChange={(e) => {
              const n = Number(e.target.value);
              setLatency(n);
              source.latencyMs = n;
            }}
          />
        </label>
        <button type="button" onClick={() => void ctl.load()}>
          Re-query
        </button>
        <span className="stat">
          {ctl.loaded.toLocaleString()} / {ctl.total.toLocaleString()} laid out · {ctl.visible.length} mounted · {sel.toLocaleString()} selected · morph: {variant}
        </span>
      </header>
      <Grid ctl={ctl} MorphImage={variant === 'motion' && motionMod ? motionMod.MotionCardImage : null} onOpen={onOpen} />
      <Focus ctl={ctl} ref={morph} />
    </div>
  );
}
