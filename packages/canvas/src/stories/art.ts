/**
 * Story-only artwork, drawn in code so there are no sample image files to license: flat
 * geometric "saved items" as SVG data URLs (deterministic, for screenshots) and as raster blobs
 * (for the performance board, where every image must be a distinct bitmap to decode).
 */

import { int, pick, type Rng, rng } from "../testing/gen.ts";

const palettes = [
  ["#f4efe6", "#d9442b", "#1b1b1b", "#e9b43a"],
  ["#dfe7ee", "#23395b", "#f2f2f0", "#8fb3cf"],
  ["#1d1f24", "#c8f169", "#f4f4f2", "#3c5a9a"],
  ["#f3d9c6", "#b4552d", "#fff8ef", "#2f6f6a"],
  ["#ecefe6", "#1f5c3f", "#c8a57a", "#f6f3ea"],
  ["#111111", "#ff7f50", "#efe9dd", "#5964c9"],
  ["#fbf6ec", "#f29bb8", "#d9a441", "#283044"],
  ["#e7e3f2", "#5b3fa8", "#fbfaf6", "#f0b429"],
] as const;

export interface Art {
  /** Width and height in px. */
  w: number;
  h: number;
  /** Shown until the image loads. */
  placeholder: string;
  title: string;
}

const kinds = ["Poster", "Palette", "Type study", "Pattern", "Interface", "Photo study"];

/** The look of item `i`: size, colours and a title. */
export function artFor(i: number): Art & { seed: number } {
  const r = rng(i * 2654435761);
  const shape = pick(r, [
    [4, 5],
    [3, 4],
    [1, 1],
    [16, 10],
    [3, 2],
    [9, 16],
  ] as const);
  const w = 240;
  const h = Math.round((w * shape[1]) / shape[0]);
  const p = palettes[i % palettes.length] as readonly string[];
  return { w, h, placeholder: p[0] as string, title: `${pick(r, kinds)} ${i + 1}`, seed: i };
}

function shapes(r: Rng, w: number, h: number, p: readonly string[]): string[] {
  const out: string[] = [];
  const n = int(r, 3, 7);
  for (let k = 0; k < n; k++) {
    const c = p[1 + (k % 3)];
    const x = int(r, 0, w);
    const y = int(r, 0, h);
    const s = int(r, Math.round(w / 8), Math.round(w / 2));
    switch (int(r, 0, 3)) {
      case 0:
        out.push(`<circle cx="${x}" cy="${y}" r="${s / 2}" fill="${c}"/>`);
        break;
      case 1:
        out.push(
          `<rect x="${x - s / 2}" y="${y - s / 2}" width="${s}" height="${s}" fill="${c}"/>`,
        );
        break;
      case 2:
        out.push(`<path d="M${x} ${y}h${s}a${s} ${s} 0 0 1 -${s} ${s}z" fill="${c}"/>`);
        break;
      default:
        out.push(`<rect x="0" y="${y}" width="${w}" height="${Math.max(6, s / 4)}" fill="${c}"/>`);
    }
  }
  return out;
}

/** A deterministic SVG data URL for item `i`. */
export function svgArt(i: number): { src: string } & Art {
  const a = artFor(i);
  const r = rng(a.seed * 7 + 1);
  const p = palettes[i % palettes.length] as readonly string[];
  const body = shapes(r, a.w, a.h, p).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${a.w}" height="${a.h}" viewBox="0 0 ${a.w} ${a.h}"><rect width="${a.w}" height="${a.h}" fill="${p[0]}"/>${body}</svg>`;
  return { ...a, src: `data:image/svg+xml,${encodeURIComponent(svg)}` };
}

/** Raster blobs for items 0..count-1, each a distinct bitmap (a number is drawn on each). */
export async function rasterArt(count: number, scale = 1.5): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return out;
  for (let i = 0; i < count; i++) {
    const a = artFor(i);
    const w = Math.round(a.w * scale);
    const h = Math.round(a.h * scale);
    canvas.width = w;
    canvas.height = h;
    const p = palettes[i % palettes.length] as readonly string[];
    const r = rng(a.seed * 7 + 1);
    ctx.fillStyle = p[0] as string;
    ctx.fillRect(0, 0, w, h);
    for (let k = 0; k < int(r, 3, 7); k++) {
      ctx.fillStyle = p[1 + (k % 3)] as string;
      const s = int(r, w / 8, w / 2);
      const x = int(r, 0, w);
      const y = int(r, 0, h);
      ctx.beginPath();
      if (k % 2 === 0) ctx.arc(x, y, s / 2, 0, Math.PI * 2);
      else ctx.rect(x - s / 2, y - s / 2, s, s);
      ctx.fill();
    }
    ctx.fillStyle = p[2] as string;
    ctx.font = `600 ${Math.round(w / 6)}px system-ui, sans-serif`;
    ctx.fillText(String(i + 1), w * 0.08, h * 0.92);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.85));
    if (blob) out.set(i, URL.createObjectURL(blob));
  }
  return out;
}
