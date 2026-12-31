// The live demo: the real interface (@squurl/app) on the sample library, full frame, or on pictures
// somebody dropped here. Either library is in memory only: a reload or a new visit starts from the
// samples. The home page shows this page in an iframe, so the app's window-level keys, focus, styles
// and scrolling stay inside its own document.
import "@squurl/app/styles.css";
import "./demo.css";
import { colorPlace } from "@squurl/api/color-order";
import { App } from "@squurl/app";
import { memoryPreferences, sampleHost } from "@squurl/app/sample";
import { openOwnCore, openSampleCore, type SampleCore } from "@squurl/core-mock/sample";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { droppedOf, type Own, picturesIn } from "./own.ts";
import {
  KEEP,
  OWN,
  type OwnPictures,
  READY,
  RELEASE,
  SAMPLES,
  SHOWS,
  type Shows,
} from "./protocol.ts";

const framed = window.parent !== window;
const tell = (message: { type: string }) => {
  if (framed) window.parent.postMessage(message, location.origin);
};

/** What the app may have open. First, word for word, `MODAL_SELECTOR.surface` from `modalOpen` in
 * @squurl/ui (packages/ui/src/modal.ts: the pairing panel, Settings, the palette, the focused
 * view); the site depends on @squurl/app, not @squurl/ui, so it cannot import it (the tests fail if
 * the two drift apart). Then what else takes Escape: popovers, menus, an open select, the inspector. */
const OPEN = [
  "[role='alertdialog'], [data-sq-modal], [aria-modal='true']",
  "[role='dialog'], [role='menu'], [role='listbox'][data-state='open'], aside[aria-label='Inspector']",
].join(", ");
/** Up, by modalOpen's rule: not inside anything inert or hidden (the palette stays mounted while
 * closed, inert, and fades out after closing). And drawn, which modalOpen does not ask: the focused
 * view's layer stays a modal dialog while closed, only invisible. */
const showing = (el: Element) =>
  el.closest("[inert], [hidden]") === null &&
  el.getClientRects().length > 0 &&
  getComputedStyle(el).visibility !== "hidden";

/** Escape with nothing open in the app (no modal surface, popup, inspector or typed search) asks
 * the page to take the keyboard back. Captured before the app sees it, so it never closes and
 * leaves at once; nor does a key held a moment too long, whose repeats close nothing in the app. */
addEventListener(
  "keydown",
  (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.repeat || !framed) return;
    const open = [...document.querySelectorAll(OPEN)].some(showing);
    const field = document.activeElement;
    const typed = field instanceof HTMLInputElement && field.value !== "";
    if (open || typed) return;
    // As large as the browser's window it is an app like any other: Escape leaves a field first.
    if (window.frameElement?.closest("[data-full]") && field instanceof HTMLElement) {
      if (field.matches(".sq-search-input")) return field.blur();
      if (field.matches("input, textarea, [contenteditable]")) return;
    }
    tell({ type: RELEASE });
  },
  { capture: true },
);

const byId = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el;
};
const root = createRoot(byId("root"));
const frames = (n: number): Promise<void> =>
  new Promise((done) => {
    const next = (left: number) =>
      left === 0 ? done() : requestAnimationFrame(() => next(left - 1));
    next(n);
  });

/** The size its cards start at, for a window smaller than a Mac's: `/demo?cards=small`. */
const cards = new URLSearchParams(location.search).get("cards");

/** The library that is open, and what runs one of the app's commands in it. */
let open: SampleCore | null = null;
let run: (command: string) => void = () => {};

/** Puts the app on a library; resolves when it has drawn it, or after 5 s. */
async function show(core: SampleCore, options: Parameters<typeof sampleHost>[1]): Promise<void> {
  const { client, host } = sampleHost(core.client, options);
  if (cards) host.preferences = memoryPreferences({ "grid.cardSize": JSON.stringify(cards) });
  // A browser's window has no buttons of its own over the page. The home page draws a Mac's over the
  // frame (`.lights`), and the app leaves them their corner.
  host.windowControls = framed;
  // As the Mac's menu bar reaches them: the app says which can be chosen, and hears which was.
  const seen = new Promise<void>((can) => {
    host.setMenuItems = async (items) => {
      if (items.some((i) => i.command === "everything.see" && i.enabled)) can();
    };
  });
  host.onMenuCommand = (listener) => {
    run = (command) => void seen.then(() => listener(command));
    return () => {
      run = () => {};
    };
  };
  const last = open;
  open = core;
  root.render(
    <StrictMode key={performance.now()}>
      <App client={client} host={host} />
    </StrictMode>,
  );
  const started = performance.now();
  // Two frames on, the last one is gone from the page, and nothing asks its core any more.
  await frames(2);
  last?.close();
  while (performance.now() - started < 5000) {
    const shell = document.querySelector(".sq-shell");
    if (shell && !shell.hasAttribute("data-settling")) break;
    await frames(1);
  }
  // A frame later the grid's images have had one to start.
  await frames(1);
}

async function showSamples(): Promise<void> {
  const samples = openSampleCore();
  await show(samples, { pictureOf: samples.pictureOf });
}

// ---- somebody's own pictures

const reading = byId("reading");
const line = reading.querySelector(".line") as HTMLElement;
const said = reading.querySelector("p") as HTMLElement;
const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

/** An SVG as pixels: a worker cannot draw one. */
async function plain(file: File): Promise<File> {
  if (!/svg/i.test(file.type || file.name)) return file;
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await image.decode();
    const scale = 1024 / Math.max(1, image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, image.naturalWidth * scale);
    canvas.height = Math.max(1, image.naturalHeight * scale);
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    const made = await new Promise<Blob | null>((done) => canvas.toBlob(done));
    const { name, lastModified } = file;
    return made ? new File([made], name, { type: "image/png", lastModified }) : file;
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

/** Addresses of what is shown now, given back when another library is. */
let addresses: string[] = [];
/** Counts the libraries that were asked for: only the last one is shown. */
let asked = 0;

/**
 * Opens a library of somebody's own pictures and shows all of it at once. While they are read, each
 * one's color comes into a line, in the order the wall will have them.
 */
async function showOwn({ name, files, of }: Own): Promise<void> {
  const mine = ++asked;
  const pictures = await Promise.all(files.map(plain));
  line.replaceChildren();
  reading.hidden = false;
  const previews: (string | undefined)[] = [];
  let [done, unread] = [0, 0];
  await new Promise<void>((all) => {
    const core = openOwnCore(name, pictures, (at, color, preview) => {
      if (mine !== asked) return core.close();
      done++;
      if (color === null || !preview) unread++;
      else {
        previews[at] = URL.createObjectURL(preview);
        const sliver = document.createElement("i");
        sliver.style.background = hex(color);
        sliver.style.order = String(colorPlace([{ color, share: 1000 }]));
        line.append(sliver);
      }
      line.style.width = `${(done / pictures.length) * 100}%`;
      said.textContent = `Reading ${done} of ${pictures.length} pictures`;
      if (done < pictures.length) return;
      const old = addresses;
      const wholes = new Map<number, string>();
      addresses = previews.flatMap((url) => url ?? []);
      const ownUrl = (item: { id: string }, use: string) => {
        const at = Number(core.pictureOf(item as Parameters<typeof core.pictureOf>[0]) ?? -1);
        if (at < 0) return undefined;
        if (use !== "focus" && use !== "board") return previews[at];
        let whole = wholes.get(at);
        if (!whole) {
          whole = URL.createObjectURL(pictures[at] as File);
          wholes.set(at, whole);
          addresses.push(whole);
        }
        return whole;
      };
      void show(core, { ownUrl }).then(() => {
        for (const url of old) URL.revokeObjectURL(url);
        all();
      });
    });
  });
  if (mine !== asked) return;
  reading.hidden = true;
  tell({ type: SHOWS, own: { count: done - unread, of, unread } } as Shows);
  if (done > unread) run("everything.see");
}

addEventListener("message", (e: MessageEvent) => {
  if (e.origin !== location.origin || e.source !== window.parent) return;
  const { type } = (e.data ?? {}) as { type?: string };
  if (type === OWN) void showOwn(e.data as OwnPictures);
  if (type === KEEP) void keep();
  if (type === SAMPLES) {
    asked++;
    void showSamples().then(() => {
      for (const url of addresses.splice(0)) URL.revokeObjectURL(url);
      tell({ type: SHOWS, own: null } as Shows);
    });
  }
});

/** Everything as one picture; it is seen at once first, where it is not. */
async function keep(): Promise<void> {
  const stands = () => document.querySelector("[data-wall='everything']") !== null;
  if (!stands()) run("everything.see");
  for (let n = 0; n < 240 && !stands(); n++) await frames(1);
  run("everything.keep");
}

// A folder is a library of its own. Pictures by themselves go into the one that is open, as in the app.
addEventListener(
  "drop",
  (e) => {
    const dropped = droppedOf(e.dataTransfer);
    if (dropped.folders.length === 0) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    void picturesIn(dropped).then((own) => own && showOwn(own));
  },
  { capture: true },
);

void showSamples().then(() => tell({ type: READY }));
