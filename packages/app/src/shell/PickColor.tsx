// A color picked from the open picture. While Option is held, the pixel under the pointer is drawn
// large in a lens with its value over it; a click copies the value, and with the key the lens goes.
// "Pick a Color" (in a swatch's menu and the palette) starts the same lens without either:
// the arrow keys move it, Return copies, Escape ends it.
//
// It reads what is drawn on the stage, in the page: the picture, the frame a video shows, the page of
// a PDF. Nothing of the screen is recorded.
import { colorName } from "@squurl/canvas/colors";
import { Glass, useToast } from "@squurl/ui";
import { Pipette } from "lucide-react";
import {
  type ReactElement,
  type MouseEvent as ReactMouseEvent,
  type Ref,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePaletteCommands } from "../palette/registry.ts";
import { copyText } from "./clipboard.ts";
import { isTextField } from "./keys.ts";
import { paletteValue } from "./paletteValue.ts";
import { CELLS, coverRect, middleOf, pickPlace, pixelAt } from "./pick.ts";
import type { Point, Rect } from "./zoom.ts";

/** How long "Copied #…" shows. */
const COPIED_MS = 1500;
/** Shift moves it by so many pixels. */
const FAR = 10;
/** A film's frames are read this often at most. */
const FRAME_MS = 32;
/** A pixel that is less there than this has no color of its own. */
const THERE = 128;
const TRANSPARENT = "Transparent";

export type Drawn = HTMLImageElement | HTMLVideoElement | HTMLCanvasElement;

/** What shows on the stage: where, and what is drawn at a point of it. */
export interface Shown {
  rect: Rect;
  at(p: Point): { el: Drawn; rect: Rect } | null;
}

export interface PickHandle {
  /** Whether what shows can have a color picked from it. */
  can(): boolean;
  /** Starts the lens in the middle of the picture, whose view has the focus from then on. */
  start(): void;
  /** The lens is over the picture: a press there is its own. */
  over(): boolean;
  key(e: KeyboardEvent): boolean;
  /** A click on the stage: true when the lens took it. */
  click(e: ReactMouseEvent): boolean;
}

export interface PickColorProps {
  /** The item shown: another one ends the lens. */
  itemKey: string;
  /** What shows at a point of the window, or at all: null while it is still to come, false where
   * nothing is that has colors to pick. */
  shown(p?: Point): Shown | null | false;
  /** The part of the window the picture is seen in. */
  room(): Rect;
  /** Moves the picture, so that what is picked comes into view. */
  pan(dx: number, dy: number): void;
  announce(text: string): void;
  ref: Ref<PickHandle>;
}

const sizeOf = (el: Drawn): [number, number] =>
  el instanceof HTMLImageElement
    ? [el.naturalWidth, el.naturalHeight]
    : el instanceof HTMLVideoElement
      ? [el.videoWidth, el.videoHeight]
      : [el.width, el.height];

const inside = (p: Point, r: Rect) =>
  p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h;

const context = (canvas: HTMLCanvasElement) =>
  canvas.getContext("2d", { willReadFrequently: true });

/** Whether the page may read what `el` shows: what comes from an address of its own is only drawn. */
function mayRead(el: Drawn): boolean {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const g = context(canvas);
  try {
    g?.drawImage(el, 0, 0, 1, 1, 0, 0, 1, 1);
    return g?.getImageData(0, 0, 1, 1) !== undefined;
  } catch {
    return false;
  }
}

/**
 * Whether a video has a frame to draw. Before its first, and where one is dropped under load, it
 * draws nothing, which looks like clear pixels.
 */
function hasFrame(film: HTMLVideoElement): boolean {
  if (film.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return false;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 8;
  const g = context(canvas);
  g?.drawImage(film, 0, 0, 8, 8);
  return g?.getImageData(0, 0, 8, 8).data.some((v, i) => i % 4 === 3 && v > 0) ?? false;
}

/** Gives what can be read of what is drawn: itself, or a copy of a picture the page may read. */
class Readable {
  private known = new WeakMap<Drawn, { of: string; may: boolean }>();
  private copy: { of: string; img: HTMLImageElement; state: "coming" | "here" | "failed" } | null =
    null;

  /** Null while it is still to come, false where it cannot be read. */
  of(el: Drawn): Drawn | null | false {
    const [w, h] = sizeOf(el);
    const of = el instanceof HTMLCanvasElement ? "" : el.currentSrc || el.src;
    if (!(w > 0 && h > 0)) return null;
    let known = this.known.get(el);
    if (known?.of !== of) {
      known = { of, may: mayRead(el) };
      this.known.set(el, known);
    }
    if (known.may) return el;
    if (!(el instanceof HTMLImageElement)) return false;
    if (this.copy?.of !== of) {
      const img = new Image();
      // The app serves pictures from an address of their own, whose pixels a page may read only so.
      img.crossOrigin = "anonymous";
      img.src = of;
      const copy = { of, img, state: "coming" as "coming" | "here" | "failed" };
      this.copy = copy;
      img.decode().then(
        () => {
          copy.state = mayRead(img) ? "here" : "failed";
        },
        () => {
          copy.state = "failed";
        },
      );
    }
    const { img, state } = this.copy;
    return state === "here" ? img : state === "coming" ? null : false;
  }
}

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export function PickColor(p: PickColorProps): ReactElement | null {
  const toasts = useToast();
  /** Held: as long as Option is. Started: until Escape. */
  const [on, setOn] = useState<"held" | "started" | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const cross = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** What is seen through it is read here, before it shows. */
  const spare = useRef<HTMLCanvasElement | null>(null);
  const words = useRef<HTMLElement>(null);
  const layer = useRef<HTMLSpanElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what was read is of one item.
  const readable = useMemo(() => new Readable(), [p.itemKey]);
  // What is so between renders: the keys and the pointer change it many times in a frame.
  const now = useRef({
    on: null as typeof on,
    /** Where the pointer is, and whether nothing stands over the stage there. */
    pointer: null as Point | null,
    free: false,
    /** Its place in the picture, from 0 to 1 each way; null before it had one. */
    at: null as Point | null,
    /** It stands at that place, where the keys put it, and not under the pointer. */
    byKeys: false,
    /** The color it says; null while it is not over the picture, "" where that is clear. */
    value: null as string | null,
    read: "",
    readAt: 0,
    copied: false,
  });
  const morph = () => layer.current?.closest<HTMLElement>(".sq-morph") ?? null;
  const copiedFor = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(copiedFor.current), []);

  const turn = (to: typeof on) => {
    const N = now.current;
    if (N.on === to) return;
    N.on = to;
    Object.assign(N, { value: null, read: "", copied: false, at: null });
    setOn(to);
  };
  const end = () => turn(null);

  // ------------------------------------------------------------- what it shows

  const say = () => {
    const N = now.current;
    if (!words.current || N.value === null) return;
    words.current.textContent = `${N.copied ? "Copied " : ""}${N.value || TRANSPARENT}`;
  };
  const hide = () => {
    const N = now.current;
    N.value = null;
    N.read = "";
    if (box.current) box.current.hidden = true;
    if (cross.current) cross.current.hidden = true;
    morph()?.removeAttribute("data-picking");
  };
  /** The picture, the point of the window it is at, and what is drawn there. */
  const look = () => {
    const N = now.current;
    if (!N.byKeys && !(N.free && N.pointer)) return null;
    const shown = p.shown(N.byKeys ? undefined : (N.pointer ?? undefined));
    if (!shown) return shown;
    const { rect } = shown;
    let at = N.pointer as Point;
    if (N.byKeys) {
      if (!N.at) {
        const room = p.room();
        const middle = (a: number, b: number, c: number, d: number) =>
          (Math.max(a, c) + Math.min(a + b, c + d)) / 2;
        N.at = {
          x: (middle(rect.x, rect.w, room.x, room.w) - rect.x) / rect.w,
          y: (middle(rect.y, rect.h, room.y, room.h) - rect.y) / rect.h,
        };
      }
      at = { x: rect.x + N.at.x * rect.w, y: rect.y + N.at.y * rect.h };
    }
    if (!inside(at, rect)) return null;
    const drawn = shown.at(at);
    if (!drawn) return null;
    const el = readable.of(drawn.el);
    if (!el) return el;
    const [w, h] = sizeOf(el);
    const all = coverRect(drawn.rect, w, h);
    return { el, rect, all, w, h, at, px: pixelAt(at, all, w, h) };
  };

  const draw = () => {
    const N = now.current;
    const seen = look();
    if (!seen || !box.current || !canvas.current) {
      hide();
      // Nothing here will ever have a color to say.
      if (seen === false && N.on === "started") end();
      return;
    }
    const { el, rect, at, px, w, h } = seen;
    N.at = { x: (at.x - rect.x) / rect.w, y: (at.y - rect.y) / rect.h };
    const place = pickPlace(at, window.innerWidth);
    box.current.style.transform = `translate(${place.x}px, ${place.y}px)`;
    box.current.toggleAttribute("data-below", place.below);
    if (cross.current) {
      cross.current.hidden = !N.byKeys;
      cross.current.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)`;
    }
    // The frame sought comes after its time does.
    const film = el instanceof HTMLVideoElement ? `${el.currentTime} ${el.seeking}` : "";
    const spot = `${px.x} ${px.y} ${el instanceof HTMLImageElement ? el.src : ""}`;
    const read = `${spot} ${film}`;
    const time = performance.now();
    const moves = el instanceof HTMLCanvasElement || read !== N.read;
    const moved = !N.read.startsWith(`${spot} `);
    if (moved || (moves && time - N.readAt >= FRAME_MS)) {
      const g = context(canvas.current);
      spare.current ??= Object.assign(document.createElement("canvas"), {
        width: CELLS,
        height: CELLS,
      });
      const near = context(spare.current);
      if (!g || !near) return;
      const r = (CELLS - 1) / 2;
      const [x, y] = [Math.max(0, px.x - r), Math.max(0, px.y - r)];
      const [ww, hh] = [Math.min(w, px.x + r + 1) - x, Math.min(h, px.y + r + 1) - y];
      near.clearRect(0, 0, CELLS, CELLS);
      near.imageSmoothingEnabled = false;
      near.drawImage(el, x, y, ww, hh, x - px.x + r, y - px.y + r, ww, hh);
      const [red = 0, green = 0, blue = 0, there = 0] = near.getImageData(r, r, 1, 1).data;
      if (there < THERE && el instanceof HTMLVideoElement && !hasFrame(el)) {
        // It is looked at again with the next frame. Until then what was said here holds.
        if (moved) hide();
        return;
      }
      g.clearRect(0, 0, CELLS, CELLS);
      g.drawImage(spare.current, 0, 0);
      const value = there < THERE ? "" : paletteValue((red << 16) | (green << 8) | blue);
      if (value !== N.value) {
        N.value = value;
        N.copied = false;
        box.current.style.setProperty("--sq-picked", value || "transparent");
      }
      say();
      N.read = read;
      N.readAt = time;
      // Said once it stands still: the announcer waits for that. A film's own changes are not said.
      if (moved) p.announce(value ? colorName(value) : TRANSPARENT);
    }
    box.current.hidden = false;
    morph()?.toggleAttribute("data-picking", true);
  };
  const onFrame = useEffectEvent(draw);
  useLayoutEffect(() => {
    if (!on) return;
    let frame = 0;
    const tick = () => {
      onFrame();
      frame = requestAnimationFrame(tick);
    };
    tick();
    const of = layer.current?.closest(".sq-morph");
    return () => {
      cancelAnimationFrame(frame);
      of?.removeAttribute("data-picking");
    };
  }, [on]);

  // Another item has other colors.
  const item = useRef(p.itemKey);
  const another = useEffectEvent(end);
  useLayoutEffect(() => {
    if (item.current === p.itemKey) return;
    item.current = p.itemKey;
    another();
  }, [p.itemKey]);

  // ------------------------------------------------------------- what is done

  const beside = (e: { clientX: number; clientY: number }) => {
    const shown = p.shown({ x: e.clientX, y: e.clientY });
    return !shown || !inside({ x: e.clientX, y: e.clientY }, shown.rect);
  };
  /** The pointer came to `to`. A lens that was started stays where it is while that is beside the
   * picture: only its own keys and presses end it. */
  const follow = (to: Point) => {
    const N = now.current;
    const moved = !N.pointer || Math.hypot(N.pointer.x - to.x, N.pointer.y - to.y) >= 1;
    N.pointer = to;
    if (N.on !== "started") N.byKeys &&= !moved;
    else if (!N.free || beside({ clientX: to.x, clientY: to.y })) N.byKeys = true;
    else if (moved) N.byKeys = false;
    return moved;
  };

  const copy = () => {
    const N = now.current;
    const { value } = N;
    if (!value) return;
    void copyText(value, { saysItself: true }).then((ok) => {
      if (!ok) {
        toasts.add({ title: "Could not copy" });
        return;
      }
      p.announce(`Copied ${value}`);
      if (N.value !== value) return;
      N.copied = true;
      say();
      clearTimeout(copiedFor.current);
      copiedFor.current = setTimeout(() => {
        N.copied = false;
        say();
      }, COPIED_MS);
    });
  };
  const move = (dx: number, dy: number) => {
    const N = now.current;
    const seen = look();
    if (!seen) return;
    const { all, rect, w, h, px } = seen;
    const to = middleOf({ x: px.x + dx, y: px.y + dy }, all, w, h);
    // By half a pixel inside, so that the last one is the last.
    const [ex, ey] = [all.w / w / 2, all.h / h / 2];
    const x = Math.max(rect.x + ex, Math.min(rect.x + rect.w - ex, to.x));
    const y = Math.max(rect.y + ey, Math.min(rect.y + rect.h - ey, to.y));
    N.byKeys = true;
    N.at = { x: (x - rect.x) / rect.w, y: (y - rect.y) / rect.h };
    const room = p.room();
    const by = (v: number, from: number, size: number) =>
      v < from ? from - v : v > from + size ? from + size - v : 0;
    const [px2, py2] = [by(x, room.x, room.w), by(y, room.y, room.h)];
    if (px2 || py2) p.pan(px2, py2);
  };
  const can = () => {
    const shown = p.shown();
    if (!shown) return false;
    const { rect } = shown;
    const drawn = shown.at({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 });
    return !!drawn && readable.of(drawn.el) !== false;
  };
  const start = () => {
    const N = now.current;
    turn("started");
    N.byKeys = true;
    // Its keys come from the view, not from a button that would take them.
    morph()?.focus({ preventScroll: true });
  };

  useImperativeHandle(
    p.ref,
    (): PickHandle => ({
      can,
      start,
      over: () => now.current.value !== null,
      click(e) {
        const N = now.current;
        // What is under the click itself: the pointer may have come there since the last frame.
        if (N.on) {
          follow({ x: e.clientX, y: e.clientY });
          draw();
        }
        if (N.value !== null && !beside(e)) {
          // A double click copies once.
          if (e.detail < 2) copy();
          return true;
        }
        if (N.on !== "started") return false;
        end();
        return true;
      },
      key(e) {
        const N = now.current;
        if (!N.on || (N.on === "held" && N.value === null) || isTextField(e.target)) return false;
        if (e.key === "Escape") {
          end();
          return true;
        }
        if (e.metaKey || e.ctrlKey) return false;
        const by = ARROWS[e.key];
        if (by) {
          const far = e.shiftKey ? FAR : 1;
          move(by[0] * far, by[1] * far);
          return true;
        }
        if (e.key === "Enter" || e.key === " ") {
          // One pressed on a button is the button's.
          if ((e.target as Element | null)?.closest?.("button, a[href]")) return false;
          if (e.repeat) return true;
          // What it stands on now: an arrow may have moved it since the last frame.
          draw();
          copy();
          return true;
        }
        if (e.key === "Tab") end();
        return false;
      },
    }),
  );

  usePaletteCommands([
    {
      id: "focus.pick",
      label: "Pick a Color",
      keywords: ["eyedropper", "sample", "hex", "lens"],
      icon: Pipette,
      available: can,
      run: start,
    },
  ]);

  // ------------------------------------------------- Option, and the pointer

  const onPointer = useEffectEvent((e: PointerEvent) => {
    const N = now.current;
    N.free = !!(e.target as Element | null)?.closest?.(".sq-focus-stage");
    const moved = follow({ x: e.clientX, y: e.clientY });
    const only = e.altKey && !e.metaKey && !e.ctrlKey;
    if (N.on === "held" && !only) end();
    else if (N.on === null && only && N.free && e.buttons === 0 && moved) turn("held");
  });
  const onPress = useEffectEvent((e: PointerEvent) => {
    // A press beside the stage is for what is there.
    if (now.current.on === "started" && !(e.target as Element | null)?.closest?.(".sq-focus-stage"))
      end();
  });
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    const N = now.current;
    if (N.on === "held" && (e.metaKey || e.ctrlKey || (e.type === "keyup" && !e.altKey))) {
      end();
      return;
    }
    if (e.type !== "keydown" || e.key !== "Alt" || e.repeat || N.on || !N.pointer) return;
    // Typed with Option, a letter in a field is no wish for a color.
    if (e.metaKey || e.ctrlKey || e.shiftKey || isTextField(e.target)) return;
    if (document.querySelector("[role='menu']:not([hidden])")) return;
    const { x, y } = N.pointer;
    N.free = !!document.elementFromPoint(x, y)?.closest(".sq-focus-stage");
    N.byKeys = false;
    if (N.free) turn("held");
  });
  const onBlur = useEffectEvent(() => {
    if (now.current.on === "held") end();
  });
  useEffect(() => {
    const pointer = (e: PointerEvent) => onPointer(e);
    const press = (e: PointerEvent) => onPress(e);
    const key = (e: KeyboardEvent) => onKey(e);
    const blur = () => onBlur();
    window.addEventListener("pointermove", pointer, true);
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", key, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("pointermove", pointer, true);
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", key, true);
      window.removeEventListener("blur", blur);
    };
  }, []);

  return (
    <>
      <span ref={layer} hidden />
      {on ? (
        <>
          <div ref={cross} className="sq-pick-cross" aria-hidden="true" hidden />
          <div ref={box} className="sq-pick" aria-hidden="true" hidden>
            <Glass ref={words} className="sq-pick-value" />
            <div className="sq-pick-lens">
              <canvas ref={canvas} width={CELLS} height={CELLS} />
              <i />
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}
