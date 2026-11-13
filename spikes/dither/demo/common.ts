import { encodePreview, payloadBytes, type Preview, previewLayout, previewMaskUrl } from "../src/index.ts";

/** Seeded PRNG so screenshots are stable. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PALETTES = [
  ["#1d3557", "#e63946", "#f1faee", "#a8dadc"],
  ["#2b2d42", "#ef8354", "#bfc0c0", "#ffffff"],
  ["#283618", "#dda15e", "#fefae0", "#606c38"],
  ["#03045e", "#00b4d8", "#caf0f8", "#0077b6"],
  ["#3d405b", "#e07a5f", "#f4f1de", "#81b29a"],
  ["#22223b", "#c9ada7", "#f2e9e4", "#4a4e69"],
];

/** A procedural "artwork" (original, generated here, no provenance needed). */
export function artwork(seed: number, w: number, h: number): HTMLCanvasElement {
  const r = rng(seed);
  const pal = PALETTES[seed % PALETTES.length] ?? PALETTES[0] ?? [];
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (!g) return c;
  const grad = g.createLinearGradient(0, 0, w * r(), h);
  grad.addColorStop(0, pal[2] ?? "#fff");
  grad.addColorStop(1, pal[3] ?? "#ccc");
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 5; i++) {
    g.fillStyle = pal[i % 2] ?? "#000";
    g.globalAlpha = 0.6 + r() * 0.4;
    if (r() < 0.5) {
      g.beginPath();
      g.arc(r() * w, r() * h, (0.1 + r() * 0.3) * Math.min(w, h), 0, Math.PI * 2);
      g.fill();
    } else {
      g.save();
      g.translate(r() * w, r() * h);
      g.rotate((r() - 0.5) * 1.2);
      g.fillRect(-w * 0.2, -h * 0.05, w * (0.2 + r() * 0.5), h * (0.05 + r() * 0.2));
      g.restore();
    }
  }
  g.globalAlpha = 1;
  g.fillStyle = pal[0] ?? "#000";
  g.font = `700 ${Math.round(h * 0.18)}px Helvetica, Arial, sans-serif`;
  g.fillText(["Aa", "No.7", "Form", "Grid", "Type", "Ink"][seed % 6] ?? "Aa", w * 0.08, h * 0.9);
  return c;
}

export function canvasToUrl(c: HTMLCanvasElement): Promise<string> {
  return new Promise((resolve) => c.toBlob((b) => resolve(b ? URL.createObjectURL(b) : c.toDataURL()), "image/png"));
}

export function previewOf(c: HTMLCanvasElement): Preview {
  const g = c.getContext("2d");
  if (!g) throw new Error("no 2d");
  const data = g.getImageData(0, 0, c.width, c.height).data;
  return encodePreview(data, c.width, c.height);
}

export interface Card {
  root: HTMLDivElement;
  preview: HTMLDivElement;
  img: HTMLImageElement;
  data: Preview;
  bytes: number;
}

/**
 * A grid card: preview layer (ink-tinted mask, positive in both themes) under
 * the image. The preview masks are set as custom properties; CSS picks one per
 * theme so colour and polarity follow the theme without script.
 */
export function makeCard(p: Preview, w: number, h: number): Card {
  const root = document.createElement("div");
  root.className = "card";
  root.style.width = `${w}px`;
  root.style.height = `${h}px`;
  const preview = document.createElement("div");
  preview.className = "preview";
  const l = previewLayout(p, w, h);
  preview.style.setProperty("--pos", `url("${previewMaskUrl(p)}")`);
  preview.style.setProperty("--neg", `url("${previewMaskUrl(p, true)}")`);
  preview.style.maskSize = `${l.width}px ${l.height}px`;
  preview.style.maskPosition = `${l.left}px ${l.top}px`;
  const img = document.createElement("img");
  img.alt = "";
  img.width = w;
  img.height = h;
  root.append(preview, img);
  return { root, preview, img, data: p, bytes: payloadBytes(p) };
}

export const DEMO_CSS = `
[data-scheme=light]{--sq-bg:#F7F6F2;--sq-fg:#111111;--sq-accent:#E8590C;--sq-glow:#E8590C;--sq-muted:#6b6a66}
[data-scheme=dark]{--sq-bg:#0E100F;--sq-fg:#ECE8DF;--sq-accent:#FFB454;--sq-glow:#FFB454;--sq-muted:#8d8a83}
[data-scheme]{background:var(--sq-bg);color:var(--sq-fg)}
*{box-sizing:border-box}
body{margin:0;font:13px/18px ui-monospace,Menlo,monospace}
.card{position:relative;overflow:hidden;background:var(--sq-bg)}
.card>.preview{position:absolute;inset:0;background:var(--sq-fg);mask-image:var(--pos);mask-repeat:no-repeat}
[data-scheme=dark] .card>.preview{mask-image:var(--neg)}
.card>img,.card>canvas{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.card>img.pending,.card>canvas.pending{visibility:hidden}
`;
