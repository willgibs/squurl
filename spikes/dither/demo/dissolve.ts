import { acornSvg, dissolve, type DissolveMode, installKit, numeralSvg } from "../src/index.ts";
import { artwork, canvasToUrl, DEMO_CSS, makeCard, previewOf } from "./common.ts";

const qs = new URLSearchParams(location.search);
installKit(document, { guard: qs.has("guard"), format: qs.get("format") === "svg" ? "svg" : "png" });
const style = document.createElement("style");
style.textContent = `${DEMO_CSS}
html{background:var(--sq-bg)}
header{display:flex;align-items:center;gap:12px;padding:16px 24px;border-bottom:2px solid var(--sq-fg)}
header .sp{flex:1}
.layout{display:grid;grid-template-columns:200px 1fr}
aside{padding:16px 24px;border-right:2px solid var(--sq-fg);min-height:600px}
aside div{padding:4px 0}
aside .on{color:var(--sq-accent)}
.grid{display:flex;flex-wrap:wrap;gap:12px;padding:16px 24px;align-content:flex-start}
.blank{width:160px;height:96px}
select,button{font:inherit;background:var(--sq-bg);color:var(--sq-fg);border:2px solid var(--sq-fg);padding:4px 8px}
`;
document.head.append(style);

const root = document.documentElement;
document.body.innerHTML = `
<header>${acornSvg({ scale: 2 })}<strong>squurl</strong><span class="sp"></span>
<select id="mode"><option>auto</option><option>view-transition</option><option>overlay</option><option>instant</option></select>
<button id="toggle">light / dark</button></header>
<div class="layout"><aside><div class="on">All items</div><div>Inbox</div><div>Boards</div><div>Colours</div><div>Tags</div>
<div style="margin-top:24px">${numeralSvg("1,204", 2)}</div></aside>
<div class="grid" id="grid"><div class="blank" data-probe></div></div></div>`;

const grid = document.getElementById("grid");
for (let i = 0; i < 12; i++) {
  const c = artwork(20 + i, 320, 200 + (i % 3) * 40);
  const card = makeCard(previewOf(c), 160, 100 + (i % 3) * 12);
  card.img.src = await canvasToUrl(c);
  grid?.append(card.root);
}

function swap() {
  root.dataset.scheme = root.dataset.scheme === "dark" ? "light" : "dark";
}

/** Exposed for the tests: runs a dissolve and returns its mode and promises. */
(window as unknown as { __dissolve: unknown }).__dissolve = (mode: DissolveMode | "auto" = "auto") => dissolve(swap, { mode });

document.getElementById("toggle")?.addEventListener("click", () => {
  const mode = (document.getElementById("mode") as HTMLSelectElement).value as DissolveMode | "auto";
  dissolve(swap, { mode });
});
root.dataset.ready = "1";
