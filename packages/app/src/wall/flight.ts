// The way from one order of everything to another, as a flock goes: those at the left leave first, all
// of them turn together on one current and draw in a little, and they come down from the left while the
// last are still in the air. When a thing leaves is said by where it was, and when it is there by where
// it goes, so that neighbors leave together and neighbors land together.
//
// The drawing works it out for each thing itself (`IN_FLIGHT`, in its shader); `flown` says the same
// here, for a flight that turns to another order halfway goes on from where everything is.
import type { Box } from "./layout.ts";

/** How long it takes, in seconds. */
export const FLIGHT = 1.25;
/** The share of it by which the last to leave are behind the first, and the first to land ahead. */
const APART = 0.34;
/** How strong the current is that turns them, how far all draw in, how much smaller each becomes. */
const TURN = 1.3;
const DRAWN_IN = 0.18;
const SMALLER = 0.42;

const share = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Where everything is at `t`, 0 to 1, of its way: x, y, w, h of each. From the air (`inAir`) all of
 * them turn at once, and none stands still first.
 */
export function flown(
  from: Float32Array,
  to: Float32Array,
  box: Box,
  t: number,
  inAir: boolean,
): Float32Array {
  const out = new Float32Array(to.length);
  const [mx, my] = [box.w / 2, box.h / 2];
  const wide = box.w / box.h;
  const phase = (x: number, y: number) => share((x / box.w) * 0.72 + (y / box.h) * 0.28);
  for (let at = 0; at < to.length; at += 4) {
    const [fx = 0, fy = 0, fw = 0, fh = 0] = from.subarray(at, at + 4);
    const [tx = 0, ty = 0, tw = 0, th = 0] = to.subarray(at, at + 4);
    const [ax, ay, bx, by] = [fx + fw / 2, fy + fh / 2, tx + tw / 2, ty + th / 2];
    const begins = inAir ? 0 : APART * phase(ax, ay);
    const ends = 1 - APART * (1 - phase(bx, by));
    const u = share((t - begins) / (ends - begins));
    const e = inAir ? 1 - (1 - u) ** 3 : u * u * u * (u * (u * 6 - 15) + 10);
    const up = Math.sin(Math.PI * e);
    const b = 3 * e * e - 2 * e ** 3;
    const m = e ** 3 - 2 * e * e + e;
    const n = e ** 3 - e * e;
    const x = (1 - b) * ax + b * bx - (m * (ay - my) + n * (by - my)) * wide * TURN;
    const y = (1 - b) * ay + b * by + ((m * (ax - mx) + n * (bx - mx)) / wide) * TURN;
    const near = 1 - DRAWN_IN * up;
    const small = 1 - SMALLER * up;
    const [w, h] = [(fw + (tw - fw) * e) * small, (fh + (th - fh) * e) * small];
    out.set([mx + (x - mx) * near - w / 2, my + (y - my) * near - h / 2, w, h], at);
  }
  return out;
}

const n = (v: number) => v.toFixed(4);
/** The same for one thing, in the drawing's shader. */
export const IN_FLIGHT = `
vec4 inFlight(vec4 from, vec4 to, vec2 box, float t, bool inAir) {
  vec2 middle = box * .5;
  vec2 a = from.xy + from.zw * .5;
  vec2 b = to.xy + to.zw * .5;
  float begins = inAir ? 0. : ${n(APART)} * clamp(dot(a / box, vec2(.72, .28)), 0., 1.);
  float ends = 1. - ${n(APART)} * (1. - clamp(dot(b / box, vec2(.72, .28)), 0., 1.));
  float u = clamp((t - begins) / (ends - begins), 0., 1.);
  float e = inAir ? 1. - pow(1. - u, 3.) : u * u * u * (u * (u * 6. - 15.) + 10.);
  if (e <= 0.) return from;
  if (e >= 1.) return to;
  float up = sin(3.14159265 * e);
  float there = e * e * (3. - 2. * e);
  float m = e * (e - 1.) * (e - 1.);
  float n = e * e * (e - 1.);
  float wide = box.x / box.y;
  vec2 pull = m * (a - middle) + n * (b - middle);
  vec2 p = mix(a, b, there) + vec2(-pull.y * wide, pull.x / wide) * ${n(TURN)};
  vec2 size = mix(from.zw, to.zw, e) * (1. - ${n(SMALLER)} * up);
  return vec4(middle + (p - middle) * (1. - ${n(DRAWN_IN)} * up) - size * .5, size);
}`;
