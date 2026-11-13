import {
  acornSvg,
  applyMask,
  artPxFor,
  cellSize,
  deviceScale,
  fadeStrip,
  installKit,
  numeralSvg,
  revealWithCss,
  steppedOutlineSvg,
  thresholdTile,
  type BayerSize,
} from "../src/index.ts";
import { artwork, canvasToUrl, DEMO_CSS, makeCard, previewOf } from "./common.ts";

// ?guard turns on the crispness guard: art pixels sized in whole device pixels
// (mask tiles a whole number of CSS and device px). A no-op at integer ratios.
const params = new URLSearchParams(location.search);
const guard = params.has("guard");
installKit(document, { guard, format: params.get("format") === "svg" ? "svg" : "png" });
const DS = guard ? deviceScale() : undefined;
const A = DS ? artPxFor(DS) : 2;

const style = document.createElement("style");
style.textContent = `${DEMO_CSS}
main{display:grid;grid-template-columns:1fr 1fr}
.col{padding:24px 24px 48px}
h1{font-size:14px;line-height:20px;height:20px;margin:0 0 16px;display:flex;align-items:center;gap:8px}
h2{font-size:11px;line-height:16px;text-transform:uppercase;letter-spacing:.08em;color:var(--sq-muted);font-weight:500;margin:28px 0 10px}
.row{display:flex;gap:6px;flex-wrap:wrap;align-items:flex-end}
.sw{width:28px;height:28px;background:var(--sq-accent)}
.swrow{display:flex;gap:4px;padding:6px;width:max-content}
.shadow-wrap{position:relative;width:160px;height:88px;margin:0 16px 16px 0}
.shadow-wrap>.box{position:absolute;inset:0;border:2px solid var(--sq-fg);background:var(--sq-bg);padding:8px}
.shadow-wrap>.sh{position:absolute;inset:0;transform:translate(8px,8px);background:var(--sq-fg);mask-image:var(--sq-dither-4-8);mask-size:var(--sq-dither-4-size) var(--sq-dither-4-size)}
.panel{position:relative;width:160px;height:64px;border:2px solid var(--sq-fg);background:var(--sq-bg)}
.panel>.drop{position:absolute;left:-2px;right:-2px;top:100%;height:32px;background:var(--sq-fg)}
.scroller{position:relative;width:200px;height:144px;border:2px solid var(--sq-fg)}
.scroller>.list{height:100%;overflow:auto;padding:0 8px}
.scroller .item{height:24px;display:flex;align-items:center;border-bottom:2px solid var(--sq-accent)}
.scroller>.edge{position:absolute;left:0;right:0;height:24px;background:var(--sq-bg);pointer-events:none}
.scroller>.edge.top{top:0}.scroller>.edge.bottom{bottom:0}
.fadeblock{position:relative;width:200px;height:48px;background:var(--sq-accent)}
.fadeblock>.edge{position:absolute;inset:0;background:var(--sq-bg)}
.cards{display:flex;gap:8px;align-items:flex-start}
.flat{width:96px;height:64px;background:var(--sq-accent)}
.paused{animation-play-state:paused!important}
.acorns{display:flex;gap:16px;align-items:flex-end;color:var(--sq-fg)}
.acorns svg{display:block}
.glow{color:var(--sq-glow)}
.nums{display:flex;gap:16px;align-items:flex-end;color:var(--sq-fg)}
.sel{position:relative;width:132px;height:92px;color:var(--sq-accent)}
.sel>svg{position:absolute;left:0;top:0}
.sel>.inner{position:absolute;inset:6px;background:var(--sq-muted)}
.lasso-area{position:relative;width:240px;height:120px}
.lasso-area .sq-lasso{left:24px;top:16px;width:160px;height:80px}
button{font:inherit;background:var(--sq-bg);color:var(--sq-fg);border:2px solid var(--sq-fg);padding:4px 10px;cursor:pointer}
a{color:var(--sq-accent)}
.note{color:var(--sq-muted);font-size:11px}
`;
document.head.append(style);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, html = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (html) e.innerHTML = html;
  return e;
}

const W = 112;
const H = 80;
const sources = await Promise.all(
  [3, 7, 11].map(async (seed) => {
    const c = artwork(seed, 448, 320);
    return { preview: previewOf(c), url: await canvasToUrl(c) };
  }),
);

async function buildColumn(scheme: "light" | "dark"): Promise<HTMLElement> {
  const col = el("section", { class: "col", "data-scheme": scheme });
  col.append(el("h1", {}, `${acornSvg({ scale: 1, fill: "currentColor" })} dither kit · ${scheme}`));

  // 1. Threshold tiles
  col.append(el("h2", {}, "1 · threshold tiles over the accent token (2, 4, 8)"));
  for (const n of [2, 4, 8] as BayerSize[]) {
    const row = el("div", { class: "swrow", "data-crisp": `tiles-${n}` });
    const total = n * n;
    const stride = n === 8 ? 4 : 1;
    for (let level = 0; level <= total; level += stride) {
      const sw = el("div", { class: "sw", title: `${level}/${total}` });
      applyMask(sw, thresholdTile(n, level, A));
      row.append(sw);
    }
    col.append(row);
  }

  col.append(el("h2", {}, "dithered shadows"));
  const shadows = el("div", { class: "row" });
  const sw = el("div", { class: "shadow-wrap", "data-crisp": "shadow" });
  sw.append(el("div", { class: "sh" }), el("div", { class: "box" }));
  const panel = el("div", { class: "panel", "data-crisp": "drop" }, "");
  const drop = el("div", { class: "drop" });
  applyMask(drop, fadeStrip({ length: 16, direction: "down", from: 0.5, artPx: A }));
  panel.append(drop);
  const panelWrap = el("div", { style: "padding-bottom:36px" });
  panelWrap.append(panel);
  shadows.append(sw, panelWrap);
  col.append(shadows);

  col.append(el("h2", {}, "scroll-edge fades (bg-coloured overlay)"));
  const fades = el("div", { class: "row" });
  const scroller = el("div", { class: "scroller" });
  const list = el("div", { class: "list" });
  for (let i = 1; i <= 16; i++) list.append(el("div", { class: "item" }, `item ${String(i).padStart(2, "0")}`));
  const top = el("div", { class: "edge top" });
  const bottom = el("div", { class: "edge bottom" });
  applyMask(top, fadeStrip({ length: 12, direction: "down", artPx: A }));
  applyMask(bottom, fadeStrip({ length: 12, direction: "up", artPx: A }));
  scroller.append(list, top, bottom);
  const fb = el("div", { class: "fadeblock", "data-crisp": "fade" });
  const fbEdge = el("div", { class: "edge" });
  applyMask(fbEdge, fadeStrip({ length: 100, direction: "right", n: 8, artPx: A }));
  fb.append(fbEdge);
  fades.append(scroller, fb);
  col.append(fades);

  // 2. Dither-in
  col.append(el("h2", {}, "2 · dither-in loading: preview, mid-reveal, loaded"));
  const cards = el("div", { class: "cards" });
  const states = ["preview", "mid", "done"] as const;
  sources.forEach((s, i) => {
    const card = makeCard(s.preview, W, H);
    card.root.dataset.state = states[i] ?? "done";
    if (i === 0) card.root.setAttribute("data-crisp", "preview");
    card.img.src = s.url;
    if (i === 0) card.img.classList.add("pending");
    if (i === 1) {
      card.img.classList.add("sq-reveal", "paused");
      card.img.style.animationDelay = "-112ms";
    }
    cards.append(card.root);
  });
  col.append(cards);
  const live = el("div", { class: "cards", style: "margin-top:8px" });
  const replay = el("button", {}, "replay reveal");
  const liveCards = sources.map((s) => {
    const c = makeCard(s.preview, W, H);
    c.img.classList.add("pending");
    live.append(c.root);
    return { c, url: s.url };
  });
  const run = async () => {
    for (const { c } of liveCards) {
      c.img.classList.add("pending");
      c.img.removeAttribute("src");
      c.preview.style.visibility = "";
    }
    await new Promise((r) => setTimeout(r, 600));
    await Promise.all(
      liveCards.map(async ({ c, url }, i) => {
        await new Promise((r) => setTimeout(r, i * 120));
        c.img.src = url;
        await c.img.decode();
        c.img.classList.remove("pending");
        await revealWithCss(c.img);
        c.preview.style.visibility = "hidden";
      }),
    );
  };
  replay.addEventListener("click", run);
  col.append(live, el("div", { class: "row", style: "margin-top:8px" }));
  col.lastElementChild?.append(replay, el("span", { class: "note" }, `payloads: ${sources.map((s) => JSON.stringify(s.preview).length).join(", ")} bytes`));
  const flatRow = el("div", { class: "row", style: "margin-top:8px" });
  const flat = el("div", { class: "flat sq-reveal paused", "data-crisp": "reveal-mid", style: "animation-delay:-112ms" });
  flatRow.append(flat, el("span", { class: "note" }, "reveal frame 8/16 over a flat fill"));
  col.append(flatRow);

  // 3. Theme dissolve
  col.append(el("h2", {}, "3 · theme dissolve"));
  col.append(el("p", { class: "note" }, `<a href="./dissolve.html">open the dissolve demo</a> (full page, uses the root theme)`));

  // 4. Small pieces
  col.append(el("h2", {}, "4 · acorn at 1×–6× art scale" + (scheme === "dark" ? " (bloom on the right)" : "")));
  const acorns = el("div", { class: "acorns", "data-crisp": "acorn" });
  for (const s of [1, 2, 3, 4, 6]) acorns.insertAdjacentHTML("beforeend", acornSvg({ scale: s, deviceScale: DS }));
  col.append(acorns);
  if (scheme === "dark") {
    const bloom = el("div", { class: "acorns glow", "data-crisp3": "bloom", style: "margin-top:12px" });
    for (const s of [2, 4, 6]) bloom.insertAdjacentHTML("beforeend", acornSvg({ scale: s, bloom: { opacity: 0.3 }, deviceScale: DS }));
    col.append(bloom);
  } else {
    const accent = el("div", { class: "acorns", style: "margin-top:12px;color:var(--sq-accent)" });
    for (const s of [2, 4, 6]) accent.insertAdjacentHTML("beforeend", acornSvg({ scale: s, deviceScale: DS }));
    col.append(accent);
  }

  col.append(el("h2", {}, "pixel numerals (3×5, tabular)"));
  const nums = el("div", { class: "nums", "data-crisp": "numerals" });
  nums.insertAdjacentHTML("beforeend", numeralSvg("0123456789", cellSize(2, DS)));
  nums.insertAdjacentHTML("beforeend", numeralSvg("12:48", cellSize(4, DS)));
  nums.insertAdjacentHTML("beforeend", numeralSvg("1,204", cellSize(2, DS)));
  col.append(nums);

  col.append(el("h2", {}, "stepped-corner selection · marching-checker lasso"));
  const pieces = el("div", { class: "row", style: "gap:24px" });
  const sel = el("div", { class: "sel", "data-crisp": "outline" });
  sel.insertAdjacentHTML("beforeend", steppedOutlineSvg(132, 92, { radius: 2, thickness: 1, artPx: A }));
  const sel2 = el("div", { class: "sel" });
  sel2.insertAdjacentHTML("beforeend", steppedOutlineSvg(132, 92, { radius: 3, thickness: 2, artPx: A }));
  sel2.append(el("div", { class: "inner" }));
  const lassoArea = el("div", { class: "lasso-area", "data-crisp": "lasso" });
  lassoArea.append(el("div", { class: "sq-lasso" }));
  pieces.append(sel, sel2, lassoArea);
  col.append(pieces);
  return col;
}

const main = el("main");
main.append(await buildColumn("light"), await buildColumn("dark"));
document.body.append(main);
document.documentElement.dataset.ready = "1";
