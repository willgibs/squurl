// Draws the focused view's sample media frame by frame and encodes it with ffmpeg (a one-off
// tool, not a project dependency): `node apps/workbench/scripts/sample-media.mjs`. Everything is
// drawn here; nothing is downloaded or copied. Writes into apps/workbench/src/shell/media/, all of
// them or only the one that is named: `... sample-media.mjs numbers.mp4`.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = fileURLToPath(new URL("../src/shell/media/", import.meta.url));
mkdirSync(out, { recursive: true });

/** A frame of packed RGB with a few drawing helpers. */
function canvas(w, h) {
  const px = Buffer.alloc(w * h * 3);
  const set = (x, y, [r, g, b]) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 3;
    px[i] = r;
    px[i + 1] = g;
    px[i + 2] = b;
  };
  return {
    px,
    rect(x0, y0, x1, y1, c) {
      for (let y = Math.max(0, y0); y < Math.min(h, y1); y++)
        for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) set(x, y, c);
    },
    disc(cx, cy, r, c, clipY = h) {
      for (let y = Math.floor(cy - r); y <= cy + r && y < clipY; y++)
        for (let x = Math.floor(cx - r); x <= cx + r; x++)
          if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) set(x, y, c);
    },
    /** Fills each column from the ridge's height down to `y1`. */
    ridge(top, y1, c) {
      for (let x = 0; x < w; x++) for (let y = Math.round(top(x)); y < y1; y++) set(x, y, c);
    },
  };
}

const hex = (s) => [1, 3, 5].map((i) => Number.parseInt(s.slice(i, i + 2), 16));

/** Dusk over a bay: the sun sinks behind two ridges, light moves on the water. */
function dusk(w, h, t) {
  const c = canvas(w, h);
  const sea = Math.round(h * 0.62);
  c.rect(0, 0, w, sea, hex("#36406A"));
  c.rect(0, Math.round(h * 0.33), w, sea, hex("#2B3550"));
  c.disc(w * 0.64, h * 0.4 + t * h * 0.12, h * 0.16, hex("#F08A4B"), sea);
  const wave = (x, a, p) => a * Math.abs((((x / w) * p) % 2) - 1);
  c.ridge((x) => h * 0.42 + wave(x, h * 0.1, 3.2), sea, hex("#3D4A6B"));
  c.ridge((x) => h * 0.52 + wave(x + w * 0.3, h * 0.07, 2.4), sea, hex("#1C2235"));
  c.rect(0, sea, w, h, hex("#232C47"));
  for (let i = 0; i < 6; i++) {
    const y = sea + 6 + i * 6;
    const len = w * (0.22 - i * 0.02);
    const x = w * 0.64 - len / 2 + Math.sin(t * Math.PI * 4 + i) * w * 0.02;
    c.rect(Math.round(x), y, Math.round(x + len), y + 1, hex("#C9845A"));
  }
  return c.px;
}

/** A ball bouncing on a striped floor. */
function bounce(w, h, t) {
  const c = canvas(w, h);
  c.rect(0, 0, w, h, hex("#F4EEE4"));
  const floor = Math.round(h * 0.78);
  for (let x = 0; x < w; x += 20) c.rect(x, floor, x + 10, h, hex("#E7DCCB"));
  const lift = Math.abs(Math.sin(t * Math.PI));
  c.rect(w / 2 - 18 + lift * 6, floor - 3, w / 2 + 18 - lift * 6, floor + 1, hex("#C9B79C"));
  c.disc(w / 2, floor - 16 - lift * h * 0.45, 14, hex("#FF6FA3"));
  return c.px;
}

/** A frame that says its number: ten cells along its top, a light one, eight bits and a dark one
 * (tests/interaction/motion.spec.ts reads them), over a ball that goes on with each. */
function numbered(w, h, i) {
  const c = canvas(w, h);
  c.rect(0, 0, w, h, hex("#F4EEE4"));
  const cell = w / 10;
  const bit = (n, on) =>
    c.rect(n * cell, 0, (n + 1) * cell, h / 6, hex(on ? "#FFFFFF" : "#000000"));
  bit(0, true);
  for (let n = 0; n < 8; n++) bit(n + 1, (i >> n) & 1);
  bit(9, false);
  c.disc(24 + ((i * 7) % (w - 48)), h * 0.6, 18, hex("#FF6FA3"));
  return c.px;
}

const wanted = process.argv[2];

function encode(name, w, h, frames, fps, args) {
  if (wanted && name !== wanted) return;
  const raw = Buffer.concat(frames);
  const r = spawnSync(
    "ffmpeg",
    [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-s",
      `${w}x${h}`,
      "-framerate",
      String(fps),
      "-i",
      "-",
      ...args,
      `${out}${name}`,
    ],
    { input: raw, stdio: ["pipe", "inherit", "inherit"] },
  );
  if (r.status !== 0) throw new Error(`ffmpeg failed for ${name}`);
}

const h264 = [
  "-c:v",
  "libx264",
  "-pix_fmt",
  "yuv420p",
  "-preset",
  "veryslow",
  "-movflags",
  "+faststart",
];

// A 4 s clip at 24 frames a second, with a soft tone so the sound control has something to do.
const W = 320;
const H = 180;
const clip = Array.from({ length: 96 }, (_, i) => dusk(W, H, i / 95));
encode("dusk.mp4", W, H, clip, 24, [
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=220:sample_rate=22050:duration=4",
  "-map",
  "0:v",
  "-map",
  "1:a",
  "-c:a",
  "aac",
  "-b:a",
  "24k",
  "-af",
  "volume=0.2",
  ...h264,
  "-crf",
  "30",
  "-shortest",
]);

// One still drawn a minute for an hour and five minutes, written at a frame every 2 s with a
// key frame every 4 minutes (an ordinary timebase, which WebKit seeks reliably): a long video in a few KB.
const still = dusk(W, H, 0.5);
encode(
  "dusk-long.mp4",
  W,
  H,
  Array.from({ length: 65 }, () => still),
  1 / 60,
  [...h264, "-crf", "34", "-r", "0.5", "-g", "120"],
);

// A 2.4 s loop of 24 frames, repeating for ever.
const gif = Array.from({ length: 24 }, (_, i) => bounce(160, 120, i / 24));
encode("bounce.gif", 160, 120, gif, 10, [
  "-filter_complex",
  "[0:v]split[a][b];[a]palettegen=max_colors=16[p];[b][p]paletteuse=dither=none",
  "-loop",
  "0",
]);

// Numbered frames that do not all stay as long: 72 of a clip at 30 a second, with every third left
// out in its second half and two in three toward its end. As many in a loop, for an animated picture.
encode(
  "numbers.mp4",
  W,
  H,
  Array.from({ length: 72 }, (_, i) => numbered(W, H, i)),
  30,
  [
    "-vf",
    "select='lt(n,24)+between(n,24,47)*gt(mod(n,3),0)+gte(n,48)*not(mod(n,3))'",
    "-fps_mode",
    "vfr",
    ...h264,
    "-crf",
    "26",
  ],
);
encode(
  "numbers.gif",
  160,
  120,
  Array.from({ length: 40 }, (_, i) => numbered(160, 120, i)),
  10,
  [
    "-filter_complex",
    "[0:v]split[a][b];[a]palettegen=max_colors=8[p];[b][p]paletteuse=dither=none",
    "-loop",
    "0",
  ],
);
