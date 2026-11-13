// Crispness test. node tests/crisp.ts [--all] [--out dir]
//
// Screenshots every [data-crisp] region of the demo at several device pixel
// ratios and zoom models in WebKit and Chromium, and asserts each contains exactly
// two colours ([data-crisp3] regions: three, the bloom halo being the third).
// Also screenshots the theme dissolve paused mid-way, both techniques.
//
// The gate (exit code) covers the configurations we promise to be crisp:
// integer ratios 1, 2, 3, and fractional ratios WITH the guard on.
// --all also runs the unguarded fractional cases and reports them, for the doc.
import { chromium, webkit, type BrowserType, type Page } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { decodePng, palette, serve } from "./harness.ts";

const args = process.argv.slice(2);
const all = args.includes("--all");
const outIdx = args.indexOf("--out");
const out = outIdx >= 0 ? args[outIdx + 1] : undefined;
if (out) await mkdir(out, { recursive: true });

interface Config {
  name: string;
  dpr: number;
  /** CSS zoom on <html>, the layout-zoom model of page zoom. */
  zoom?: number;
  guard?: boolean;
  /** Shift the whole demo by a fraction of a CSS px: layout (offset) or transform. */
  offset?: number;
  translate?: number;
  /** Mask tile format (the demo defaults to png). */
  format?: "svg";
  gate: boolean;
}

let configs: Config[] = [
  { name: "dpr1", dpr: 1, gate: true },
  { name: "dpr2", dpr: 2, gate: true },
  { name: "dpr3", dpr: 3, gate: true },
  { name: "dpr1+svg", dpr: 1, format: "svg", gate: true },
  { name: "dpr2+svg", dpr: 2, format: "svg", gate: true },
];
if (all) {
  for (const dpr of [1.1, 1.25, 1.5, 2.2]) {
    configs.push({ name: `dpr${dpr}`, dpr, gate: false }, { name: `dpr${dpr}+guard`, dpr, guard: true, gate: false });
  }
  configs.push(
    { name: "dpr2+zoom1.1", dpr: 2, zoom: 1.1, gate: false },
    { name: "dpr2+zoom1.1+guard", dpr: 2, zoom: 1.1, guard: true, gate: false },
    { name: "dpr2+offset0.25", dpr: 2, offset: 0.25, gate: false },
    { name: "dpr3+offset0.33", dpr: 3, offset: 1 / 3, gate: false },
    { name: "dpr2+translate0.25", dpr: 2, translate: 0.25, gate: false },
  );
}
const onlyIdx = args.indexOf("--only");
const only = onlyIdx >= 0 ? args[onlyIdx + 1] : undefined;
if (only) configs = configs.filter((c) => c.name === only);

const { server, url } = await serve();
const results: { engine: string; config: string; region: string; colours: number; expected: number; ok: boolean; extra: string }[] = [];

async function regions(page: Page, attr: string) {
  return page.$$eval(`[${attr}]`, (els, a) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      const scheme = e.closest("[data-scheme]")?.getAttribute("data-scheme") ?? "";
      return { name: `${e.getAttribute(a)}/${scheme}`, x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
    }), attr);
}

async function check(page: Page, engine: string, cfg: Config, name: string, clip: { x: number; y: number; width: number; height: number }, expected: number) {
  const png = await page.screenshot({ clip, fullPage: true, animations: "allow" });
  const img = decodePng(png);
  const pal = palette(img);
  const ok = pal.length === expected;
  results.push({ engine, config: cfg.name, region: name, colours: pal.length, expected, ok, extra: pal.slice(expected, expected + 3).map(([c, n]) => `${c}×${n}`).join(" ") });
  if (out && (!ok || cfg.name === "dpr2")) await writeFile(join(out, `${engine}-${cfg.name}-${name.replace(/\//g, "-")}.png`), png);
}

async function runDemo(type: BrowserType, engine: string, cfg: Config) {
  const browser = await type.launch();
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 900 }, deviceScaleFactor: cfg.dpr });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error(`[${engine}] ${e.message}`));
  await page.goto(`${url}/demo/?${cfg.guard ? "guard&" : ""}${cfg.format ? `format=${cfg.format}` : ""}`);
  await page.waitForSelector("html[data-ready]");
  if (cfg.zoom) await page.evaluate((z) => { document.documentElement.style.zoom = String(z); }, cfg.zoom);
  // Layout offset (position:relative) vs. compositor offset (transform), in CSS px.
  if (cfg.offset) await page.evaluate((o) => { document.querySelector("main")?.setAttribute("style", `position:relative;left:${o}px;top:${o}px`); }, cfg.offset);
  if (cfg.translate) await page.evaluate((o) => { document.querySelector("main")?.setAttribute("style", `transform:translate(${o}px,${o}px)`); }, cfg.translate);
  await page.waitForTimeout(200);
  for (const [attr, expected] of [["data-crisp", 2], ["data-crisp3", 3]] as const) {
    for (const r of await regions(page, attr)) {
      // Clip to whole CSS pixels strictly inside the region.
      const x = Math.ceil(r.x);
      const y = Math.ceil(r.y);
      const clip = { x, y, width: Math.floor(r.x + r.w) - x, height: Math.floor(r.y + r.h) - y };
      await check(page, engine, cfg, r.name, clip, expected);
    }
  }
  await browser.close();
}

/** Pauses the dissolve at a fixed frame and checks the probe area is a two-colour dither. */
async function runDissolve(type: BrowserType, engine: string, cfg: Config) {
  const browser = await type.launch();
  for (const mode of ["view-transition", "overlay"] as const) {
    const ctx = await browser.newContext({ viewport: { width: 900, height: 600 }, deviceScaleFactor: cfg.dpr });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.error(`[${engine}] ${e.message}`));
    await page.goto(`${url}/demo/dissolve.html?${cfg.guard ? "guard&" : ""}${cfg.format ? `format=${cfg.format}` : ""}`);
    await page.waitForSelector("html[data-ready]");
    const info = await page.evaluate(async (m) => {
      const s = document.createElement("style");
      // Freeze at 232 ms: frame 8 of 16, i.e. level 8/16.
      s.textContent = `html[data-sq-dissolve]::view-transition-new(root),.sq-dissolve-overlay{animation-delay:-232ms!important;animation-play-state:paused!important}`;
      document.head.append(s);
      const r = (window as unknown as { __dissolve: (m: string) => { mode: string; ready: Promise<void> } }).__dissolve(m);
      await r.ready;
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      const anims = document.getAnimations().map((a) => (a.effect as KeyframeEffect | null)?.pseudoElement ?? (a as CSSAnimation).animationName ?? "?");
      return { mode: r.mode, anims };
    }, mode);
    const probe = await page.$eval("[data-probe]", (e) => {
      const r = e.getBoundingClientRect();
      return { x: Math.ceil(r.left), y: Math.ceil(r.top), width: Math.floor(r.width), height: Math.floor(r.height) };
    });
    const png = await page.screenshot({ clip: probe, animations: "allow" });
    const pal = palette(decodePng(png));
    const ok = pal.length === 2;
    const total = pal.reduce((a, [, n]) => a + n, 0);
    results.push({
      engine,
      config: cfg.name,
      region: `dissolve-${info.mode}`,
      colours: pal.length,
      expected: 2,
      ok,
      extra: `${pal.slice(0, 3).map(([c, n]) => `${c} ${((100 * n) / total).toFixed(0)}%`).join(" ")} anims=[${info.anims.join(",")}]`,
    });
    if (out) {
      await writeFile(join(out, `${engine}-${cfg.name}-dissolve-${mode}.png`), png);
      if (cfg.name === "dpr2") await writeFile(join(out, `${engine}-dissolve-${mode}-page.png`), await page.screenshot({ animations: "allow" }));
    }
    await ctx.close();
  }
  await browser.close();
}

for (const [engine, type] of [["webkit", webkit], ["chromium", chromium]] as const) {
  for (const cfg of configs) {
    await runDemo(type, engine, cfg);
    if (!cfg.offset && !cfg.translate && !cfg.zoom) await runDissolve(type, engine, cfg);
  }
}
server.close();

// Report: one line per engine/config, failures listed.
let gateFailed = 0;
for (const engine of ["webkit", "chromium"]) {
  for (const cfg of configs) {
    const rows = results.filter((r) => r.engine === engine && r.config === cfg.name);
    const bad = rows.filter((r) => !r.ok);
    if (cfg.gate) gateFailed += bad.length;
    const tag = bad.length ? (cfg.gate ? "FAIL" : "info") : "ok  ";
    console.log(`${tag} ${engine.padEnd(8)} ${cfg.name.padEnd(20)} ${rows.length - bad.length}/${rows.length} regions crisp`);
    for (const b of bad) console.log(`       ${b.region.padEnd(28)} ${b.colours} colours (want ${b.expected}) ${b.extra}`);
  }
}
for (const r of results.filter((r) => r.region.startsWith("dissolve"))) console.log(`     ${r.engine} ${r.config} ${r.region}: ${r.extra}`);
if (out) await writeFile(join(out, "crisp-results.json"), JSON.stringify(results, null, 1));
if (gateFailed) {
  console.log(`\n${gateFailed} gated region(s) not crisp`);
  process.exit(1);
}
console.log("\ncrispness gate passed");
