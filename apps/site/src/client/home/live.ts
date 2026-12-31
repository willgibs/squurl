// The live app in the first screen: the demo page (/demo) in a frame of this origin, over a still of
// its first frame. A drawn hand plays one short sequence on it, the way a person would: real events
// on the app's own controls. The first click makes the app the visitor's, where the sequence stood,
// and lands where it was made. With Reduce Motion the app is live and nothing plays.
//
// Until then the app takes no wheel, click or key, and it gives them back when the pointer leaves or
// on Escape with nothing open in it.
import samples from "../../content/samples.json" with { type: "json" };
import { APP_WIDTH, READY, RELEASE } from "../protocol.ts";
import { quiet, scene, wait } from "./scenes.ts";
import type { Everything } from "./wall.ts";

interface Point {
  x: number;
  y: number;
}
/** What a drawn hand can do in the app. */
interface Hand {
  /** Rests, and goes on only while the window is looked at. */
  rest(ms: number): Promise<void>;
  /** Goes to a control the app shows, and presses it. */
  press(sel: string, words?: string): Promise<void>;
  /** Goes to a field and types a word into it, a letter at a time. */
  type(sel: string, word: string): Promise<void>;
  /** Goes to a picture where it stands in See Everything, and presses it. */
  pressOnWall(file: string): Promise<void>;
}

/** Thrown when the visitor has taken the app over. */
const TAKEN = Symbol("the visitor has the app");
const POINTER = { bubbles: true, cancelable: true, composed: true, pointerId: 1, isPrimary: true };

export function runLive(win: HTMLElement, everything: Everything): void {
  const take = win.querySelector(".take") as HTMLButtonElement;
  const pointer = win.querySelector(".hand") as SVGElement;
  const frame = document.createElement("iframe");
  frame.title = "Squurl, running with a sample library";
  frame.tabIndex = -1;
  // Out of reach until it is handed over: no focus, pointer or screen reader wanders into it.
  frame.inert = true;
  frame.src = win.dataset.demo ?? "";

  let zoom = 1;
  const size = () => {
    zoom = Math.min(1, win.clientWidth / APP_WIDTH);
    win.style.setProperty("--zoom", String(zoom));
    frame.style.width = `${win.clientWidth / zoom}px`;
    frame.style.height = `${win.clientHeight / zoom}px`;
    frame.style.transform = zoom === 1 ? "" : `scale(${zoom})`;
  };
  size();
  addEventListener("resize", size, { passive: true });
  pointer.before(frame);

  let taken = false;
  let looked = () => false;
  scene(win, async ({ mine }) => {
    looked = mine;
  });

  take.addEventListener("click", (e) => {
    taken = true;
    delete win.dataset.playing;
    win.dataset.yours = "";
    frame.inert = false;
    frame.tabIndex = 0;
    // The window is in view already (it was clicked, or its button has focus): no scroll jump.
    frame.focus({ preventScroll: true });
    const view = frame.contentWindow;
    view?.focus();
    // From the keyboard there is nothing under a pointer to press.
    if (e.detail === 0 || !view) return;
    const box = win.getBoundingClientRect();
    const at = { x: (e.clientX - box.left) / zoom, y: (e.clientY - box.top) / zoom };
    const el = frame.contentDocument?.elementFromPoint(at.x, at.y);
    if (el) click(view, el, at);
  });

  const give = () => {
    if (!("yours" in win.dataset)) return;
    delete win.dataset.yours;
    frame.inert = true;
    frame.tabIndex = -1;
    // The keys come back with the wheel: focus left in the app would keep Space and the arrows.
    if (document.activeElement === frame) frame.blur();
  };
  win.addEventListener("pointerleave", give);
  frame.addEventListener("blur", give);

  // Inert does not stop the app's own script: a focus() inside the frame takes the browser's focus
  // with it, in WebKit and Chromium alike, and Space, the arrows and Page Down would go to an app
  // nobody handed them to. The page takes them straight back, once the app's script has finished (a
  // microtask, before any key). Only the frame's own window hears the focus arrive in WebKit, and
  // blurring the frame does nothing there: focusing this page's window works in both.
  frame.addEventListener("load", () => {
    frame.contentWindow?.addEventListener("focus", () => {
      if ("yours" in win.dataset) return;
      queueMicrotask(() => {
        if (!("yours" in win.dataset) && frame.contentDocument?.hasFocus()) window.focus();
      });
    });
  });

  addEventListener("message", (e: MessageEvent) => {
    if (e.origin !== location.origin || e.source !== frame.contentWindow) return;
    const type = (e.data as { type?: unknown } | null)?.type;
    if (type === RELEASE) {
      give();
      take.focus({ preventScroll: true });
    } else if (type === READY && !("live" in win.dataset)) {
      win.dataset.live = "";
      if (!quiet) void play();
    }
  });

  async function play(): Promise<void> {
    const stop = () => {
      if (taken) throw TAKEN;
    };
    const hand = handOn(
      win,
      frame,
      pointer,
      () => zoom,
      stop,
      () => looked(),
      everything,
    );
    try {
      await hand.rest(0);
      win.dataset.playing = "";
      await film(hand);
    } catch (reason) {
      // A sample library without what it looks for ends the film, and the app stays live.
      if (reason !== TAKEN) console.warn(reason);
    } finally {
      delete win.dataset.playing;
    }
  }
}

/** A word that is looked for in the film, and the picture among what it finds that is gone to. */
const { word, open } = samples.film;

/**
 * The film: the grid, all of it at once by color, the greens of it, one of them from near and back
 * again, and everything by likeness, where it ends.
 */
async function film(hand: Hand): Promise<void> {
  const everything = ["button", "See Everything"] as const;
  await hand.rest(1700);
  await hand.press(...everything);
  await hand.rest(2400);
  await hand.type(".sq-search-input", word);
  await hand.rest(1900);
  await hand.pressOnWall(open);
  await hand.rest(2300);
  await hand.press(...everything);
  await hand.rest(1100);
  await hand.press(".sq-search-clear");
  await hand.rest(1300);
  await hand.press(".sq-wall-orders button", "Likeness");
  await hand.rest(1200);
}

function click(view: Window, el: Element, at: Point): void {
  const { PointerEvent, MouseEvent } = view as unknown as typeof globalThis;
  for (const type of ["pointerover", "pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
    const Kind = type.startsWith("pointer") ? PointerEvent : MouseEvent;
    const buttons = type.endsWith("down") ? 1 : 0;
    el.dispatchEvent(
      new Kind(type, {
        ...POINTER,
        pointerType: "mouse",
        clientX: at.x,
        clientY: at.y,
        detail: 1,
        buttons,
      }),
    );
  }
}

function handOn(
  win: HTMLElement,
  frame: HTMLIFrameElement,
  pointer: SVGElement,
  zoom: () => number,
  stop: () => void,
  looked: () => boolean,
  everything: Everything,
): Hand {
  const moved = (p: Point) => `translate(${p.x}px, ${p.y}px)`;
  let at = { x: win.clientWidth * 0.62, y: win.clientHeight * 0.7 };
  pointer.style.transform = moved(at);

  const rest = async (ms: number) => {
    stop();
    await wait(ms);
    while (!looked()) {
      stop();
      await wait(200);
    }
    stop();
  };
  const find = async (sel: string, words: string): Promise<Element> => {
    for (let tries = 0; tries < 60; tries++) {
      stop();
      for (const el of frame.contentDocument?.querySelectorAll(sel) ?? []) {
        const says = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
        if (says.startsWith(words) && el.getClientRects().length > 0 && !el.closest("[inert]"))
          return el;
      }
      await wait(50);
    }
    throw new Error(`the live app shows no ${sel} ${words}`);
  };
  /** The hand goes to a point of the app. */
  const go = async (to: Point) => {
    const next = { x: to.x * zoom(), y: to.y * zoom() };
    const far = Math.hypot(next.x - at.x, next.y - at.y);
    const move = pointer.animate([{ transform: moved(at) }, { transform: moved(next) }], {
      duration: Math.min(900, 320 + far * 0.75),
      easing: "cubic-bezier(.45,.05,.2,1)",
    });
    at = next;
    pointer.style.transform = moved(at);
    await move.finished;
    stop();
  };
  const press = async (el: Element, to: Point) => {
    pointer.animate([{ scale: 1 }, { scale: 0.86 }, { scale: 1 }], { duration: 180 });
    await wait(90);
    stop();
    click(frame.contentWindow as Window, el, to);
  };
  const middle = (el: Element): Point => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  };
  return {
    rest,
    async press(sel, words = "") {
      const el = await find(sel, words);
      await go(middle(el));
      await press(el, middle(el));
    },
    async type(sel, word) {
      const field = (await find(sel, "")) as HTMLInputElement;
      const { left, top, height } = field.getBoundingClientRect();
      const to = { x: left + 24, y: top + height / 2 };
      await go(to);
      await press(field, to);
      await rest(260);
      const { HTMLInputElement: Field, Event: Said } =
        frame.contentWindow as unknown as typeof globalThis;
      // React hears of a value only when it is set past its own setter.
      const set = Object.getOwnPropertyDescriptor(Field.prototype, "value")?.set;
      for (let n = 1; n <= word.length; n++) {
        set?.call(field, word.slice(0, n));
        field.dispatchEvent(new Said("input", { bubbles: true }));
        await rest(95 + ((n * 37) % 60));
      }
    },
    async pressOnWall(file) {
      const list = await find(".sq-wall-list", "");
      const { left, top, width: w, height: h } = list.getBoundingClientRect();
      const tile = everything.placeOf(file, { w, h });
      if (!tile) throw new Error(`${file} is not in See Everything`);
      const to = { x: left + tile.x + tile.w / 2, y: top + tile.y + tile.h / 2 };
      await go(to);
      const { PointerEvent: Moved } = frame.contentWindow as unknown as typeof globalThis;
      const over = { ...POINTER, pointerType: "mouse", clientX: to.x, clientY: to.y };
      list.dispatchEvent(new Moved("pointermove", over));
      await rest(500);
      await press(list, to);
    },
  };
}
