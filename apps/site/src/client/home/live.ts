// The live app in the first screen: the demo page (/demo) in a frame of this origin, over a still of
// its first frame. A drawn hand plays one short sequence on it, the way a person would: real events
// on the app's own controls. The first click makes the app the visitor's, where the sequence stood,
// and lands where it was made. With Reduce Motion the app is live and nothing plays.
//
// Until then the app takes no wheel, click or key, and it gives them back when the pointer leaves or
// on Escape with nothing open in it.
import { APP_WIDTH, READY, RELEASE } from "../protocol.ts";
import { quiet, scene, wait } from "./scenes.ts";

interface Point {
  x: number;
  y: number;
}
/** What a drawn hand can do in the app. */
interface Hand {
  /** Rests, and goes on only while the window is looked at. */
  rest(ms: number): Promise<void>;
  /** Goes to a control the app shows, and presses it. `ax`, `ay`: where on it, from 0 to 1. */
  press(sel: string, words?: string, ax?: number, ay?: number): Promise<void>;
}

/** Thrown when the visitor has taken the app over. */
const TAKEN = Symbol("the visitor has the app");
const POINTER = { bubbles: true, cancelable: true, composed: true, pointerId: 1, isPrimary: true };

export function runLive(win: HTMLElement): void {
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
    );
    try {
      await hand.rest(0);
      win.dataset.playing = "";
      for (let round = 0; round < 2; round++) await browse(hand);
    } catch (reason) {
      // A sample library without what it looks for ends the sequence, and the app stays live.
      if (reason !== TAKEN) console.warn(reason);
    } finally {
      delete win.dataset.playing;
    }
  }
}

/** The sequence: the shelves, one collection, and home again. */
async function browse(hand: Hand): Promise<void> {
  await hand.rest(2200);
  await hand.press("button, a, [role='radio'], [role='tab']", "Collections");
  await hand.rest(2400);
  await hand.press(".sq-shelf-picture");
  await hand.rest(2600);
  await hand.press(".sq-rail-row", "All", 0.3);
  await hand.rest(2200);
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
  return {
    rest,
    async press(sel, words = "", ax = 0.5, ay = 0.5) {
      const el = await find(sel, words);
      const view = frame.contentWindow as Window;
      const box = el.getBoundingClientRect();
      const inside = { x: box.left + box.width * ax, y: box.top + box.height * ay };
      const next = { x: inside.x * zoom(), y: inside.y * zoom() };
      const far = Math.hypot(next.x - at.x, next.y - at.y);
      const move = pointer.animate([{ transform: moved(at) }, { transform: moved(next) }], {
        duration: Math.min(900, 320 + far * 0.75),
        easing: "cubic-bezier(.45,.05,.2,1)",
      });
      at = next;
      pointer.style.transform = moved(at);
      await move.finished;
      stop();
      pointer.animate([{ scale: 1 }, { scale: 0.86 }, { scale: 1 }], { duration: 180 });
      await wait(90);
      stop();
      click(view, el, inside);
    },
  };
}
