// Hand-rolled FLIP with the Web Animations API. The flying image lives in a
// fixed overlay layer for the whole flight (never clipped by the scroller),
// and the source card is pinned so windowing cannot unmount it.
import { forwardRef, useImperativeHandle, useRef } from 'react';
import type { GridController } from './controller';
import { revealCard, targetRect, type Morph, type Rect } from './morph';
import { springEasing, SPRING_OPEN } from './spring';

const toTransform = (from: Rect, base: Rect) =>
  `translate(${from.x - base.x}px, ${from.y - base.y}px) scale(${from.w / base.w}, ${from.h / base.h})`;

export const WaapiFocus = forwardRef<Morph, { ctl: GridController }>(function WaapiFocus({ ctl }, ref) {
  const layer = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const state = useRef({ id: -1, open: false, busy: false, base: { x: 0, y: 0, w: 1, h: 1 } as Rect, anim: null as Animation | null });

  const currentRect = (): Rect => {
    const s = state.current;
    const el = img.current!;
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    return { x: s.base.x + m.e, y: s.base.y + m.f, w: s.base.w * m.a, h: s.base.h * m.d };
  };
  const currentOpacity = () => Number(getComputedStyle(backdrop.current!).opacity);

  const place = (id: number) => {
    const s = state.current;
    const rec = ctl.records.get(id);
    const el = img.current!;
    s.base = targetRect(ctl, id);
    if (rec && el.getAttribute('src') !== rec.src) el.src = rec.src;
    Object.assign(el.style, { left: `${s.base.x}px`, top: `${s.base.y}px`, width: `${s.base.w}px`, height: `${s.base.h}px` });
  };

  useImperativeHandle(
    ref,
    (): Morph => ({
      get openId() {
        return state.current.open ? state.current.id : -1;
      },
      get busy() {
        return state.current.busy;
      },
      open(id) {
        const s = state.current;
        const interrupting = s.busy && s.id === id;
        const from = interrupting ? currentRect() : ctl.viewportRectOf(id);
        const fromOpacity = interrupting ? currentOpacity() : 0;
        if (!from) return;
        s.anim?.cancel();
        if (!interrupting) {
          s.id = id;
          ctl.pin(id);
          ctl.setHidden(id);
          place(id);
        }
        s.open = true;
        s.busy = true;
        layer.current!.style.visibility = 'visible';
        layer.current!.style.pointerEvents = 'auto';
        const { easing, duration } = springEasing(SPRING_OPEN);
        backdrop.current!.animate([{ opacity: fromOpacity }, { opacity: 1 }], { duration: 240, easing: 'ease-out', fill: 'both' });
        const a = img.current!.animate([{ transform: toTransform(from, s.base) }, { transform: 'none' }], { duration, easing, fill: 'both' });
        s.anim = a;
        a.finished.then(
          () => {
            if (s.anim === a) s.busy = false;
          },
          () => {},
        );
      },
      close() {
        const s = state.current;
        if (s.id < 0 || !s.open) return;
        const from = currentRect();
        const fromOpacity = currentOpacity();
        s.anim?.cancel();
        revealCard(ctl, s.id); // the destination may have scrolled away while focused
        const to = ctl.viewportRectOf(s.id)!;
        s.open = false;
        s.busy = true;
        layer.current!.style.pointerEvents = 'none';
        const { easing, duration } = springEasing(SPRING_OPEN);
        backdrop.current!.animate([{ opacity: fromOpacity }, { opacity: 0 }], { duration: 200, easing: 'ease-out', fill: 'both' });
        const a = img.current!.animate([{ transform: toTransform(from, s.base) }, { transform: toTransform(to, s.base) }], { duration, easing, fill: 'both' });
        s.anim = a;
        const id = s.id;
        a.finished.then(
          () => {
            if (s.anim !== a) return;
            s.busy = false;
            layer.current!.style.visibility = 'hidden';
            ctl.setHidden(-1);
            ctl.unpin(id);
            s.id = -1;
          },
          () => {},
        );
      },
      go(id) {
        const s = state.current;
        if (!s.open || id === s.id) return;
        ctl.unpin(s.id);
        s.id = id;
        ctl.pin(id);
        ctl.setHidden(id);
        revealCard(ctl, id);
        s.anim?.cancel();
        place(id);
        img.current!.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
      },
    }),
    [ctl],
  );

  return (
    <div ref={layer} className="focus-layer" style={{ visibility: 'hidden', pointerEvents: 'none' }}>
      <div ref={backdrop} className="focus-backdrop" style={{ opacity: 0 }} />
      <img ref={img} className="focus-img" alt="" draggable={false} />
    </div>
  );
});
