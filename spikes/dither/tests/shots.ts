// Screenshots for the findings doc, from headless WebKit at DPR 1 (each < 200 KB).
// node tests/shots.ts [outDir]   (default ../../docs/spikes/assets)
import { webkit, type Page } from "playwright";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT, serve } from "./harness.ts";

const out = process.argv[2] ?? join(ROOT, "../../docs/spikes/assets");
await mkdir(out, { recursive: true });
const { server, url } = await serve();
const browser = await webkit.launch();

async function save(name: string, png: Buffer) {
  const file = join(out, name);
  await writeFile(file, png);
  const kb = (await stat(file)).size / 1024;
  console.log(`${name}: ${kb.toFixed(0)} KB${kb > 200 ? "  (over 200 KB!)" : ""}`);
}

/** Clip between two section headings (by their text), across both theme columns. */
async function section(page: Page, from: string, to: string | null) {
  return page.evaluate(([a, b]) => {
    const hs = [...document.querySelectorAll("h2")];
    const tops = (t: string) => hs.filter((h) => h.textContent?.startsWith(t)).map((h) => h.getBoundingClientRect().top + scrollY);
    const y0 = Math.min(...tops(a ?? "")) - 4;
    const y1 = b ? Math.max(...tops(b)) - 8 : document.documentElement.scrollHeight - 24;
    return { x: 0, y: Math.floor(y0), width: document.documentElement.clientWidth, height: Math.ceil(y1 - y0) };
  }, [from, to] as const);
}

{
  const ctx = await browser.newContext({ viewport: { width: 1240, height: 1500 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(`${url}/demo/`);
  await page.waitForSelector("html[data-ready]");
  await page.waitForTimeout(300);
  await save("dither-tiles.png", await page.screenshot({ clip: await section(page, "1 ·", "2 ·"), fullPage: true }));
  await save("dither-pieces.png", await page.screenshot({ clip: await section(page, "4 ·", null), fullPage: true, animations: "disabled" }));

  // Reveal filmstrip: one card paused at frames 1, 4, 8, 12 and done, in each theme.
  await page.evaluate(() => {
    const strip = document.createElement("div");
    strip.id = "strip";
    strip.style.cssText = "display:grid;width:max-content";
    for (const scheme of ["light", "dark"]) {
      const col = document.createElement("div");
      col.dataset.scheme = scheme;
      col.style.cssText = "display:flex;gap:8px;padding:12px 24px";
      const src = document.querySelector<HTMLElement>(".cards .card");
      for (const frame of [0, 1, 4, 8, 12, 16]) {
        const card = src?.cloneNode(true) as HTMLElement;
        const img = card.querySelector("img");
        if (img) {
          img.className = frame === 0 ? "pending" : frame === 16 ? "" : "sq-reveal paused";
          img.style.animationDelay = `-${(frame - 1) * 15 + 7}ms`;
        }
        if (frame === 16) (card.querySelector(".preview") as HTMLElement).style.visibility = "hidden";
        col.append(card);
      }
      strip.append(col);
    }
    document.body.prepend(strip);
  });
  await page.waitForTimeout(200);
  await save("dither-reveal-frames.png", await (await page.$("#strip"))!.screenshot());
  await ctx.close();
}

{
  // Theme dissolve frozen at frame 8 of 16 through the view-transition path.
  const ctx = await browser.newContext({ viewport: { width: 760, height: 420 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(`${url}/demo/dissolve.html`);
  await page.waitForSelector("html[data-ready]");
  await page.evaluate(async () => {
    const s = document.createElement("style");
    s.textContent = "html[data-sq-dissolve]::view-transition-new(root){animation-delay:-232ms!important;animation-play-state:paused!important}";
    document.head.append(s);
    await (window as unknown as { __dissolve: (m: string) => { ready: Promise<void> } }).__dissolve("view-transition").ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await save("dither-dissolve-midway.png", await page.screenshot({ animations: "allow" }));
  await ctx.close();
}

await browser.close();
server.close();
