// The same morph with Motion's shared layout animation (layoutId).
// Loaded as a separate chunk so its bundle cost can be read off the build.
import { AnimatePresence, motion } from 'motion/react';
import { forwardRef, useImperativeHandle, useRef, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import type { GridController } from './controller';
import type { MorphImageProps } from './Grid';
import { revealCard, targetRect, type Morph } from './morph';
import { SPRING_OPEN } from './spring';

const transition = { type: 'spring' as const, stiffness: SPRING_OPEN.stiffness, damping: SPRING_OPEN.damping };

// tiny store: which id is open
let openId = -1;
let busy = false;
const subs = new Set<() => void>();
const setOpen = (id: number) => {
  openId = id;
  flushSync(() => subs.forEach((f) => f()));
};
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
const useOpenId = () => useSyncExternalStore(subscribe, () => openId);

let onCardSettled: ((id: number) => void) | null = null;

/** Rendered inside the grid card for the morph target only. */
export function MotionCardImage({ id, src }: MorphImageProps) {
  const open = useOpenId();
  if (open === id) return null;
  return (
    <motion.img
      layoutId={`morph-${id}`}
      src={src}
      alt=""
      draggable={false}
      className="in morph-card-img"
      transition={transition}
      onLayoutAnimationComplete={() => onCardSettled?.(id)}
    />
  );
}

export const MotionFocus = forwardRef<Morph, { ctl: GridController }>(function MotionFocus({ ctl }, ref) {
  const open = useOpenId();
  const current = useRef(-1);

  useImperativeHandle(
    ref,
    (): Morph => ({
      get openId() {
        return openId;
      },
      get busy() {
        return busy;
      },
      open(id) {
        if (current.current !== id) {
          current.current = id;
          ctl.pin(id);
          ctl.setMorphId(id); // card now renders a motion.img with the layoutId
        }
        busy = true;
        // Motion snapshots the card image on the commit that removes it.
        setOpen(id);
      },
      close() {
        if (openId < 0) return;
        const id = openId;
        revealCard(ctl, id);
        busy = true;
        onCardSettled = (settled) => {
          if (settled !== id || openId === id) return;
          busy = false;
          ctl.unpin(id);
          ctl.setMorphId(-1);
          current.current = -1;
        };
        setOpen(-1);
      },
      go(id) {
        if (openId < 0 || id === openId) return;
        ctl.unpin(openId);
        current.current = id;
        ctl.pin(id);
        revealCard(ctl, id);
        ctl.setMorphId(id);
        setOpen(id);
      },
    }),
    [ctl],
  );

  const rec = open >= 0 ? ctl.records.get(open) : undefined;
  const t = open >= 0 ? targetRect(ctl, open) : null;
  return (
    <AnimatePresence>
      {open >= 0 && rec && t ? (
        <div className="focus-layer" key="layer" style={{ pointerEvents: 'auto' }}>
          <motion.div className="focus-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.24 }} />
          <motion.img
            key={open}
            layoutId={`morph-${open}`}
            src={rec.src}
            alt=""
            draggable={false}
            className="focus-img"
            style={{ left: t.x, top: t.y, width: t.w, height: t.h }}
            transition={transition}
            onLayoutAnimationComplete={() => {
              busy = false;
            }}
          />
        </div>
      ) : null}
    </AnimatePresence>
  );
});
