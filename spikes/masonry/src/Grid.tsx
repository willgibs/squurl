import { memo, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ComponentType } from 'react';
import { PAD, type GridController } from './controller';
import { indexOfId } from './layout';
import { probe } from './perf';
import { Selection } from './selection';
import type { ItemRecord } from './source';

export interface MorphImageProps {
  id: number;
  src: string;
}

interface CardProps {
  ctl: GridController;
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rec: ItemRecord | undefined;
  selected: boolean;
  hidden: boolean;
  showImg: boolean;
  MorphImage: ComponentType<MorphImageProps> | null;
}

const Card = memo(function Card({ ctl, id, x, y, w, h, rec, selected, hidden, showImg, MorphImage }: CardProps) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    ctl.register(id, el);
    probe.addMounts(1);
    return () => ctl.unregister(id, el);
  }, [ctl, id]);
  const loaded = ctl.imgLoaded.has(id);
  return (
    <div
      ref={ref}
      className={selected ? 'card sel' : 'card'}
      data-id={id}
      style={{
        transform: `translate(${x}px, ${y}px)`,
        width: w,
        height: h,
        background: rec?.color,
        visibility: hidden ? 'hidden' : undefined,
      }}
    >
      {rec && (showImg || loaded) ? (
        MorphImage ? (
          <MorphImage id={id} src={rec.src} />
        ) : (
          <img
            src={rec.src}
            alt=""
            decoding="async"
            draggable={false}
            className={loaded ? 'in' : undefined}
            onLoad={(e) => {
              ctl.imgLoaded.add(id);
              e.currentTarget.classList.add('in');
            }}
          />
        )
      ) : null}
    </div>
  );
});

export function Grid({ ctl, MorphImage, onOpen }: { ctl: GridController; MorphImage: ComponentType<MorphImageProps> | null; onOpen: (id: number) => void }) {
  useSyncExternalStore(ctl.subscribe, ctl.getSnapshot);
  const scrollerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = scrollerRef.current!;
    ctl.scroller = el;
    const ro = new ResizeObserver(() => ctl.setViewport(el.clientWidth, el.clientHeight));
    ro.observe(el);
    ctl.setViewport(el.clientWidth, el.clientHeight);
    const onScroll = () => ctl.onScroll(el.scrollTop);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', onScroll);
    };
  }, [ctl]);

  // ---- pointer: click, Cmd-click, double-click, lasso with edge autoscroll ----
  useEffect(() => {
    const el = scrollerRef.current!;
    let down: { x: number; y: number; cx: number; cy: number; id: number; meta: boolean; base: Selection } | null = null;
    let lassoing = false;
    let lastClient = { x: 0, y: 0 };
    let raf = 0;
    let lastT = 0;
    const toContent = (cx: number, cy: number) => {
      const box = el.getBoundingClientRect();
      return { x: cx - box.left - PAD, y: cy - box.top + el.scrollTop - PAD };
    };
    const updateLasso = () => {
      if (!down) return;
      const p = toContent(lastClient.x, lastClient.y);
      ctl.setLasso({ x0: down.x, y0: down.y, x1: p.x, y1: p.y }, down.meta ? down.base : null);
    };
    const autoscroll = (t: number) => {
      raf = 0;
      if (!lassoing) return;
      const box = el.getBoundingClientRect();
      const EDGE = 56;
      const MAX = 2.4; // px per ms at the very edge
      const dt = lastT ? Math.min(50, t - lastT) : 16;
      lastT = t;
      let v = 0;
      if (lastClient.y < box.top + EDGE) v = -MAX * ((box.top + EDGE - lastClient.y) / EDGE) ** 2;
      else if (lastClient.y > box.bottom - EDGE) v = MAX * ((lastClient.y - (box.bottom - EDGE)) / EDGE) ** 2;
      if (v !== 0) {
        el.scrollTop += Math.max(-MAX, Math.min(MAX, v)) * dt;
        ctl.onScroll(el.scrollTop);
        updateLasso();
      }
      raf = requestAnimationFrame(autoscroll);
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const card = (e.target as HTMLElement).closest<HTMLElement>('.card');
      const p = toContent(e.clientX, e.clientY);
      down = { ...p, cx: e.clientX, cy: e.clientY, id: card ? Number(card.dataset.id) : -1, meta: e.metaKey || e.ctrlKey, base: ctl.selection };
      lastClient = { x: e.clientX, y: e.clientY };
      el.focus({ preventScroll: true });
    };
    const onMove = (e: PointerEvent) => {
      if (!down) return;
      lastClient = { x: e.clientX, y: e.clientY };
      if (!lassoing && Math.hypot(e.clientX - down.cx, e.clientY - down.cy) > 4) {
        lassoing = true;
        el.setPointerCapture(e.pointerId);
        lastT = 0;
        raf = requestAnimationFrame(autoscroll);
      }
      if (lassoing) updateLasso();
    };
    const onUp = (e: PointerEvent) => {
      if (!down) return;
      if (lassoing) {
        lassoing = false;
        cancelAnimationFrame(raf);
        ctl.setLasso(null, null);
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      } else if (down.id >= 0) {
        const idx = indexOfId(ctl.layout, down.id);
        if (down.meta) ctl.setSelection(ctl.selection.toggle(down.id));
        else ctl.setSelection(Selection.of([down.id]));
        if (idx >= 0) ctl.focusIndex(idx, false);
        if (e.detail === 2) onOpen(down.id);
      } else if (!down.meta) {
        ctl.setSelection(Selection.none());
      }
      down = null;
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      cancelAnimationFrame(raf);
    };
  }, [ctl, onOpen]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const map: Record<string, 'up' | 'down' | 'left' | 'right'> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    if (map[e.key]) {
      e.preventDefault();
      ctl.move(map[e.key]);
      if (!e.metaKey && ctl.focusIdx >= 0) {
        const id = ctl.layout.ids[ctl.focusIdx];
        ctl.setSelection(e.shiftKey ? ctl.selection.union([id]) : Selection.of([id]));
      }
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      ctl.selectAll();
    } else if (e.key === 'Escape') {
      ctl.setSelection(Selection.none());
    } else if ((e.key === ' ' || e.key === 'Enter') && ctl.focusIdx >= 0) {
      e.preventDefault();
      onOpen(ctl.layout.ids[ctl.focusIdx]);
    }
  };

  const L = ctl.layout;
  const height = ctl.estimatedHeight();
  const lasso = ctl.lasso;
  const f = ctl.focusIdx;
  return (
    <div ref={scrollerRef} className="scroller" tabIndex={0} onKeyDown={onKeyDown} aria-label="Library grid">
      <div className="content" style={{ height: height + PAD * 2, marginLeft: PAD, marginRight: PAD }}>
        {ctl.visible.map((idx) => {
          const id = L.ids[idx];
          const r = idx * 4;
          return (
            <Card
              key={id}
              ctl={ctl}
              id={id}
              x={L.rects[r]}
              y={L.rects[r + 1] + PAD}
              w={L.rects[r + 2]}
              h={L.rects[r + 3]}
              rec={ctl.records.get(id)}
              selected={ctl.selection.has(id)}
              hidden={ctl.hiddenId === id}
              showImg={!ctl.fast}
              MorphImage={MorphImage && ctl.morphId === id ? MorphImage : null}
            />
          );
        })}
        {f >= 0 && f < L.count ? (
          <div
            className="focus-ring"
            style={{
              transform: `translate(${L.rects[f * 4] - 3}px, ${L.rects[f * 4 + 1] + PAD - 3}px)`,
              width: L.rects[f * 4 + 2] + 6,
              height: L.rects[f * 4 + 3] + 6,
            }}
          />
        ) : null}
        {lasso ? (
          <div
            className="lasso"
            style={{
              transform: `translate(${Math.min(lasso.x0, lasso.x1)}px, ${Math.min(lasso.y0, lasso.y1) + PAD}px)`,
              width: Math.abs(lasso.x1 - lasso.x0),
              height: Math.abs(lasso.y1 - lasso.y0),
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
