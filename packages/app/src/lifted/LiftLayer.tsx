// What is lifted out of the open picture. A light runs once round it, its picture steps back, and it can
// be taken from there: dragged into another app, or copied, as a picture with a clear ground. Where the
// picture holds several things a press chooses among them, and a drag takes the chosen or the one held.
import type { BoardLift, Item, PictureSubject } from "@squurl/api/types";
import { around, Light, outlineOn } from "@squurl/canvas";
import { Button, Glass, once } from "@squurl/ui";
import {
  type ReactElement,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { LiftedOut, LiftedWanted } from "../host.ts";
import { errorText, plural } from "../shell/messages.ts";
import type { Rect } from "../shell/zoom.ts";
import { takes } from "./takes.ts";
import { LIFT_FAILED } from "./words.ts";

/** A press that moves so far drags the thing. */
const DRAG_SLOP = 4;
const COPIED_MS = 1500;

export interface LiftHandle {
  key(e: KeyboardEvent): boolean;
}

export interface LiftLayerProps {
  item: Item;
  /** What the file is called. */
  name: string;
  subjects: readonly PictureSubject[];
  /** Where the picture is drawn. */
  at: Rect;
  /** The middle of the stage, which is not that of the window beside the Inspector. */
  middle: number;
  url(lift: BoardLift, pixels: number): string | undefined;
  out: LiftedOut;
  toast(text: string): void;
  announce(text: string): void;
  onEnd(): void;
  ref?: Ref<LiftHandle>;
}

export function LiftLayer(p: LiftLayerProps): ReactElement {
  const { subjects, at, out } = p;
  const [stands, setStands] = useState(false);
  const [over, setOver] = useState<number | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [held, setHeld] = useState(false);
  const [copied, setCopied] = useState(false);
  const layer = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLButtonElement>(null);
  const several = subjects.length > 1;

  const pixels = Math.max(at.w, at.h) * window.devicePixelRatio;
  const { url } = p;
  // The address stays while the window is made larger: the picture under it has come already.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above.
  const pictures = useMemo(() => subjects.map((s) => url({ at: [s.at] }, pixels)), [subjects]);
  const outlines = useMemo(
    () => subjects.map((s) => outlineOn(s.outline, { x: 0, y: 0, w: at.w, h: at.h })),
    [subjects, at.w, at.h],
  );

  // The address says which picture it is of.
  const version = url({}, 1) ?? "";
  const wantedOf = (which: readonly number[]): LiftedWanted => ({
    id: p.item.id,
    // All of them need no points, and their file is then the one the core has at hand.
    ...(which.length < subjects.length && {
      at: which.flatMap((i) => subjects[i]?.at ?? []),
    }),
    name: p.name,
    version,
  });

  // ------------------------------------------------------------- the moment

  const onStands = useEffectEvent(() => {
    setStands(true);
    copy.current?.focus({ preventScroll: true });
    p.announce(
      several ? `${plural(subjects.length, "thing")} lifted out` : "Lifted out of its picture",
    );
  });
  const onFail = useEffectEvent(() => {
    p.toast(LIFT_FAILED);
    p.onEnd();
  });
  const place = useRef(at);
  place.current = at;
  useLayoutEffect(() => {
    const host = layer.current;
    if (!host) return;
    let gone = false;
    const come = [...host.querySelectorAll("img")].map((img) => img.decode());
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const light = new Light(place.current, place.current, subjects, 0);
    host.append(light.root);
    const ran = still
      ? Promise.resolve()
      : light.run(
          subjects.map((_, i) => i),
          1,
        );
    Promise.all([ran, ...come]).then(
      () => !gone && onStands(),
      () => !gone && onFail(),
    );
    return () => {
      gone = true;
      light.remove();
    };
  }, [subjects]);

  // ------------------------------------------------------- what is taken

  const taken = takes(subjects.length, chosen, null);
  // Made as soon as it stands, and for the one under the pointer: a drag begins while the button is down.
  const next = JSON.stringify(wantedOf(takes(subjects.length, chosen, over)));
  useEffect(() => {
    if (stands) out.ready(JSON.parse(next)).catch(() => {});
  }, [stands, next, out]);
  useEffect(() => () => void out.ready(null).catch(() => {}), [out]);

  const copyIt = async () => {
    try {
      await out.copy(wantedOf(taken));
      setCopied(true);
      p.announce("Copied");
    } catch (e) {
      p.toast(`Could not copy: ${errorText(e)}`);
    }
  };
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const press = useRef<{ x: number; y: number; thing: number } | null>(null);
  const choose = (i: number) => {
    if (!several) return;
    const on = new Set(chosen);
    if (!on.delete(i)) on.add(i);
    setChosen(on);
  };
  const drag = async (from: { x: number; y: number; thing: number }) => {
    const which = takes(subjects.length, chosen, from.thing);
    const box = around(which.flatMap((i) => subjects[i] ?? []));
    const share = (v: number) => Math.min(1, Math.max(0, v));
    const grab = {
      x: share(((from.x - at.x) / at.w - box.x) / box.w),
      y: share(((from.y - at.y) / at.h - box.y) / box.h),
    };
    setHeld(true);
    try {
      await out.dragOut(wantedOf(which), grab);
    } catch (e) {
      p.toast(`Could not drag it out: ${errorText(e)}`);
    } finally {
      setHeld(false);
    }
  };
  const onThing = (i: number) => ({
    onPointerEnter: () => setOver(i),
    onPointerLeave: () => setOver(null),
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      press.current = { x: e.clientX, y: e.clientY, thing: i };
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const from = press.current;
      if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_SLOP) return;
      press.current = null;
      void drag(from);
    },
    onPointerUp: () => {
      if (press.current) choose(i);
      press.current = null;
    },
    onPointerCancel: () => {
      press.current = null;
    },
  });

  // The picture keeps its place and its size while something is lifted out of it.
  useEffect(() => {
    const el = layer.current;
    const stay = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const all = ["wheel", "gesturestart", "gesturechange", "gestureend"];
    for (const type of all) el?.addEventListener(type, stay, { passive: false });
    return () => {
      for (const type of all) el?.removeEventListener(type, stay);
    };
  }, []);

  useImperativeHandle(p.ref, () => ({
    key(e) {
      const { key } = e;
      if (
        key === "Escape" ||
        (!e.metaKey && !e.ctrlKey && !e.altKey && key.toLowerCase() === "x")
      ) {
        if (!e.repeat) p.onEnd();
        return true;
      }
      if (!e.metaKey && !e.ctrlKey) return false;
      if (key === "c" && !e.shiftKey && !e.altKey) {
        if (!e.repeat && stands) void copyIt();
        return true;
      }
      return "01=+-_−".includes(key);
    },
  }));

  const some = over ?? (chosen.size > 0 ? -1 : null);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape and Done do the same.
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above.
    <div
      ref={layer}
      className="sq-lift"
      data-stands={stands || undefined}
      data-held={held || undefined}
      onClick={(e) => e.target === e.currentTarget && p.onEnd()}
    >
      <div className="sq-lift-ground" style={rectStyle(at)} />
      <div className="sq-lift-things" style={rectStyle(at)}>
        {pictures.map((src, i) => (
          <img
            // biome-ignore lint/suspicious/noArrayIndexKey: they stay in this order.
            key={i}
            src={src}
            alt=""
            draggable={false}
            data-back={(some !== null && over !== i && !chosen.has(i)) || undefined}
          />
        ))}
        {/* biome-ignore lint/a11y/useSemanticElements: they are shapes, over a picture. */}
        <svg role="group" aria-label="Lifted out">
          {outlines.map((d, i) =>
            several ? (
              // biome-ignore lint/a11y/useSemanticElements: a button has no such shape.
              <path
                // biome-ignore lint/suspicious/noArrayIndexKey: as above.
                key={i}
                d={d}
                role="button"
                tabIndex={0}
                aria-pressed={chosen.has(i)}
                aria-label={`Thing ${i + 1} of ${subjects.length}`}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (!e.repeat) choose(i);
                }}
                {...onThing(i)}
              />
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: as above.
              <path key={i} d={d} {...onThing(i)} />
            ),
          )}
        </svg>
      </div>
      <Glass
        className="sq-focus-capsule sq-lift-bar"
        role="group"
        aria-label="Lift"
        style={{ left: p.middle }}
      >
        <span className="sq-lift-says">
          {chosen.size > 0
            ? `${chosen.size} chosen`
            : several
              ? "Drag one into another app, or press to choose"
              : "Drag it into another app"}
        </span>
        <Button
          ref={copy}
          variant="quiet"
          aria-disabled={!stands}
          onClick={() => stands && void copyIt()}
        >
          {copied ? "Copied" : several && chosen.size === 0 ? "Copy All" : "Copy"}
        </Button>
        <Button variant="quiet" onClick={once(p.onEnd)}>
          Done
        </Button>
      </Glass>
    </div>
  );
}

const rectStyle = (r: Rect) => ({ left: r.x, top: r.y, width: r.w, height: r.h });
