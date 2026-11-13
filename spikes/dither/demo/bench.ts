// Cost bench: N simultaneous dither-in reveals with one of three techniques.
// /demo/bench.html?tech=css|canvas|filter|none&count=60&w=160&h=120
import { installKit, revealSvgFilters, revealWithCanvas, revealWithCss } from "../src/index.ts";
import { artwork, canvasToUrl, DEMO_CSS, makeCard, previewOf } from "./common.ts";

const q = new URLSearchParams(location.search);
const tech = q.get("tech") ?? "css";
const count = Number(q.get("count") ?? 60);
const W = Number(q.get("w") ?? 160);
const H = Number(q.get("h") ?? 120);

installKit(document, { format: q.get("format") === "svg" ? "svg" : "png" });
const filters = revealSvgFilters();
const style = document.createElement("style");
style.textContent = `${DEMO_CSS}${filters.css}
.grid{display:flex;flex-wrap:wrap;gap:8px;padding:8px}${q.get("layer") === "img" ? ".card>img,.card>canvas{will-change:transform}" : q.get("layer") === "card" ? ".card{will-change:transform}" : q.get("layer") === "reveal" ? ".sq-reveal{will-change:transform}" : ""}`;
document.head.append(style);
document.body.insertAdjacentHTML("beforeend", filters.svg);

const sources = await Promise.all(
  Array.from({ length: 12 }, async (_, i) => {
    const c = artwork(40 + i, W * 2, H * 2);
    const url = await canvasToUrl(c);
    const img = new Image();
    img.src = url;
    await img.decode();
    const bitmap = await createImageBitmap(img);
    return { preview: previewOf(c), url, bitmap };
  }),
);

const grid = document.createElement("div");
grid.className = "grid";
document.body.append(grid);

interface Item {
  root: HTMLElement;
  preview: HTMLElement;
  target: HTMLImageElement | HTMLCanvasElement;
  bitmap: ImageBitmap;
}
const items: Item[] = [];
for (let i = 0; i < count; i++) {
  const s = sources[i % sources.length];
  if (!s) continue;
  const card = makeCard(s.preview, W, H);
  let target: HTMLImageElement | HTMLCanvasElement = card.img;
  if (tech === "canvas") {
    const canvas = document.createElement("canvas");
    card.img.replaceWith(canvas);
    target = canvas;
  } else {
    card.img.src = s.url;
  }
  target.classList.add("pending");
  grid.append(card.root);
  items.push({ root: card.root, preview: card.preview, target, bitmap: s.bitmap });
}
await Promise.all(items.map((it) => (it.target instanceof HTMLImageElement ? it.target.decode() : Promise.resolve())));

function reset() {
  for (const it of items) {
    it.target.classList.add("pending");
    it.target.classList.remove("sq-reveal", "sq-reveal-filter");
    it.preview.style.visibility = "";
    if (it.target instanceof HTMLCanvasElement) it.target.getContext("2d")?.clearRect(0, 0, it.target.width, it.target.height);
  }
}

function filterReveal(el: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    el.addEventListener(
      "animationend",
      () => {
        el.classList.remove("sq-reveal-filter");
        resolve();
      },
      { once: true },
    );
    el.classList.add("sq-reveal-filter");
  });
}

/** Samples requestAnimationFrame deltas while `work` runs, plus a tail. */
async function sample(work: () => Promise<unknown>, tailMs = 100) {
  const stamps: number[] = [];
  let on = true;
  const loop = (t: number) => {
    stamps.push(t);
    if (on) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  await new Promise((r) => requestAnimationFrame(r));
  const t0 = performance.now();
  await work();
  const workMs = performance.now() - t0;
  await new Promise((r) => setTimeout(r, tailMs));
  on = false;
  const deltas = stamps.slice(1).map((t, i) => t - (stamps[i] ?? t));
  return { deltas, workMs };
}

let scriptMs = 0;
async function runOnce() {
  reset();
  await new Promise((r) => setTimeout(r, 50));
  scriptMs = 0;
  return sample(async () => {
    if (tech === "css") {
      await Promise.all(items.map(async (it) => {
        it.target.classList.remove("pending");
        await revealWithCss(it.target);
        it.preview.style.visibility = "hidden";
      }));
    } else if (tech === "filter") {
      await Promise.all(items.map(async (it) => {
        it.target.classList.remove("pending");
        await filterReveal(it.target);
        it.preview.style.visibility = "hidden";
      }));
    } else if (tech === "canvas") {
      await Promise.all(items.map(async (it) => {
        it.target.classList.remove("pending");
        await revealWithCanvas(it.target as HTMLCanvasElement, it.bitmap, { onTick: (ms) => { scriptMs += ms; } });
        it.preview.style.visibility = "hidden";
      }));
    } else {
      for (const it of items) it.target.classList.remove("pending");
      await new Promise((r) => setTimeout(r, 240));
    }
  });
}

(window as unknown as { __bench: unknown }).__bench = async (runs = 5) => {
  const all: number[] = [];
  const work: number[] = [];
  const script: number[] = [];
  for (let i = 0; i < runs; i++) {
    const r = await runOnce();
    all.push(...r.deltas);
    work.push(r.workMs);
    script.push(scriptMs);
  }
  return { deltas: all, work, script };
};
document.documentElement.dataset.ready = "1";
