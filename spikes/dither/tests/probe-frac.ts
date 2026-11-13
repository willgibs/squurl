// Can anything be exactly two-colour at a fractional device scale? Probes the
// primitives at the origin (where CSS and device pixels coincide) and at an
// awkward offset, with and without snapping the element to device pixels.
import { chromium, webkit } from "playwright";
import { decodePng, palette } from "./harness.ts";

const tileSvg = (w: number) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${w}' viewBox='0 0 4 4' preserveAspectRatio='none' shape-rendering='crispEdges'><path d='M0 0h2v2H0zM2 2h2v2H2z'/></svg>`)}`;

for (const [n, t] of [["webkit", webkit], ["chromium", chromium]] as const) {
  const b = await t.launch();
  for (const dpr of [1.1, 1.25, 1.5, 2.2]) {
    const ctx = await b.newContext({ viewport: { width: 600, height: 400 }, deviceScaleFactor: dpr });
    const p = await ctx.newPage();
    // Smallest integer CSS tile >= 8 whose device size is also an integer.
    let T = 8;
    while (Math.abs(T * dpr - Math.round(T * dpr)) > 1e-6) T++;
    const cell = 2 / dpr; // 2 device px in CSS px
    const D = Math.round(80 * dpr);
    await p.setContent(`<style>body{margin:0;background:#fff}.b{position:absolute;width:80px;height:80px}</style>
      <canvas class=b id=c style="left:0;top:0"></canvas>
      <svg class=b id=s1 style="left:80px;top:0" viewBox="0 0 ${D} ${D}" shape-rendering="crispEdges"><path class=sp /></svg>
      <div class=b style="left:160px;top:0;background:#000;mask-image:url(&quot;${tileSvg(T)}&quot;);mask-size:${T}px ${T}px"></div>
      <div class=b style="left:240px;top:0;background:#000;mask-image:url(&quot;${tileSvg(8)}&quot;);mask-size:${2 * cell}px ${2 * cell}px"></div>
      <svg class="b off" style="left:0;top:100.3px" viewBox="0 0 ${D} ${D}" shape-rendering="crispEdges"><path class=sp /></svg>
      <div class="b off" style="left:80.3px;top:100.3px;background:#000;mask-image:url(&quot;${tileSvg(T)}&quot;);mask-size:${T}px ${T}px"></div>
      <svg class="b off snap" style="left:0;top:200.3px" viewBox="0 0 ${D} ${D}" shape-rendering="crispEdges"><path class=sp /></svg>
      <div class="b off snap" style="left:80.3px;top:200.3px;background:#000;mask-image:url(&quot;${tileSvg(T)}&quot;);mask-size:${T}px ${T}px"></div>`);
    await p.evaluate(({ dpr, D }) => {
      const c = document.getElementById("c") as HTMLCanvasElement;
      c.width = c.height = D;
      const g = c.getContext("2d");
      if (!g) return;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, D, D);
      g.fillStyle = "#000";
      let d = "";
      for (let y = 0; y < D; y += 2) for (let x = (y / 2) % 2 ? 2 : 0; x < D; x += 4) {
        g.fillRect(x, y, 2, 2);
        d += `M${x} ${y}h2v2h-2z`;
      }
      for (const sp of document.querySelectorAll(".sp")) sp.setAttribute("d", d);
      for (const el of document.querySelectorAll<HTMLElement>(".snap")) {
        const r = el.getBoundingClientRect();
        el.style.translate = `${Math.round(r.left * dpr) / dpr - r.left}px ${Math.round(r.top * dpr) / dpr - r.top}px`;
      }
    }, { dpr, D });
    const res: string[] = [];
    const probes = [["canvas", 0, 0], ["svg", 80, 0], [`mask-T${T}`, 160, 0], ["mask-frac", 240, 0], ["svg@.3", 0, 100.3], ["mask@.3", 80.3, 100.3], ["svg@.3snap", 0, 200.3], ["mask@.3snap", 80.3, 200.3]] as const;
    for (const [label, x, y] of probes) {
      // Clip inside the element by 2 CSS px to avoid its edges.
      const img = decodePng(await p.screenshot({ clip: { x: Math.ceil(x) + 2, y: Math.ceil(y) + 2, width: 74, height: 74 } }));
      res.push(`${label}=${palette(img).length}`);
    }
    console.log(n.padEnd(8), String(dpr).padEnd(4), res.join(" "));
    await ctx.close();
  }
  await b.close();
}
