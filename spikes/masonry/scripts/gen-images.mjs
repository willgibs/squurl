// Generates original, procedural JPEG thumbnails into public/img/ (gitignored).
// Uses headless Chromium's canvas as the encoder, so no image library is needed.
// Usage: node scripts/gen-images.mjs [count=600] [width=540]
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'img');
const count = Number(process.argv[2] ?? 600);
const width = Number(process.argv[3] ?? 540);

// Aspect ratios (height / width) roughly as a design-inspiration library looks:
// web screenshots, phone screenshots, posters, squares, full-page captures, banners.
const buckets = [
  { weight: 30, min: 0.56, max: 0.66 }, // desktop screenshots
  { weight: 14, min: 2.0, max: 2.2 }, // phone screenshots
  { weight: 18, min: 1.25, max: 1.5 }, // posters, book covers
  { weight: 14, min: 0.95, max: 1.05 }, // squares (social posts)
  { weight: 8, min: 2.5, max: 4.0 }, // full-page captures
  { weight: 8, min: 0.3, max: 0.45 }, // banners
  { weight: 8, min: 0.7, max: 0.85 }, // photos landscape
];

let seed = 0x5eed;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const total = buckets.reduce((s, b) => s + b.weight, 0);
const pickRatio = () => {
  let r = rand() * total;
  for (const b of buckets) {
    if ((r -= b.weight) <= 0) return b.min + rand() * (b.max - b.min);
  }
  return 1;
};

const specs = [];
for (let i = 0; i < count; i++) {
  const ratio = pickRatio();
  specs.push({ i, w: width, h: Math.round(width * ratio), seed: Math.floor(rand() * 1e9) });
}

await mkdir(outDir, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent('<canvas id="c"></canvas>');

const manifest = [];
for (const s of specs) {
  const dataUrl = await page.evaluate(({ w, h, seed, i }) => {
    let st = seed >>> 0;
    const r = () => ((st = (st * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const c = document.getElementById('c');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    const hue = Math.floor(r() * 360);
    const grad = g.createLinearGradient(0, 0, w * r(), h);
    grad.addColorStop(0, `hsl(${hue} ${40 + r() * 50}% ${20 + r() * 60}%)`);
    grad.addColorStop(1, `hsl(${(hue + 40 + r() * 160) % 360} ${40 + r() * 50}% ${20 + r() * 60}%)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    // UI-ish blocks so it reads like a captured interface or poster
    const blocks = 6 + Math.floor(r() * 18);
    for (let b = 0; b < blocks; b++) {
      g.fillStyle = `hsla(${(hue + r() * 120) % 360} ${30 + r() * 60}% ${r() * 100}% / ${0.3 + r() * 0.7})`;
      const bw = w * (0.1 + r() * 0.7);
      const bh = h * (0.02 + r() * 0.2);
      const x = r() * (w - bw);
      const y = r() * (h - bh);
      if (r() < 0.3) {
        g.beginPath();
        g.arc(x + bw / 2, y + bh / 2, Math.min(bw, bh) / 2, 0, Math.PI * 2);
        g.fill();
      } else {
        g.beginPath();
        g.roundRect(x, y, bw, bh, r() * 16);
        g.fill();
      }
    }
    g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.85)';
    g.font = `${600 + Math.floor(r() * 300)} ${Math.floor(w / (5 + r() * 6))}px system-ui, sans-serif`;
    g.fillText(`No. ${String(i).padStart(3, '0')}`, w * 0.06, h * (0.15 + r() * 0.6));
    // fine noise so the JPEG is not trivially small (realistic byte size)
    const img = g.getImageData(0, 0, w, h);
    const d = img.data;
    for (let p = 0; p < d.length; p += 4) {
      const n = (r() - 0.5) * 18;
      d[p] += n;
      d[p + 1] += n;
      d[p + 2] += n;
    }
    g.putImageData(img, 0, 0);
    return c.toDataURL('image/jpeg', 0.82);
  }, s);
  const buf = Buffer.from(dataUrl.split(',')[1], 'base64');
  await writeFile(join(outDir, `${s.i}.jpg`), buf);
  manifest.push([s.w, s.h]);
}
await writeFile(join(outDir, 'manifest.json'), JSON.stringify(manifest));
await browser.close();
console.log(`wrote ${count} images (${width}px wide) to public/img/`);
