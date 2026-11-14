// Deterministic ids and randomness, so seeded fixtures and test runs are reproducible.

/** mulberry32: small, fast, seedable. Returns floats in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * ULIDs from a mock clock and a seeded generator. Ids made in the same millisecond increase, so
 * sorting ids sorts by creation, as in the real core.
 */
export class UlidFactory {
  private readonly random: () => number;
  private lastTime = -1;
  private lastRandom: number[] = [];

  constructor(random: () => number) {
    this.random = random;
  }

  make(prefix: string, timeMs: number): string {
    let digits: number[];
    if (timeMs <= this.lastTime) {
      digits = [...this.lastRandom];
      for (let i = digits.length - 1; i >= 0; i--) {
        if ((digits[i] as number) < 31) {
          digits[i] = (digits[i] as number) + 1;
          break;
        }
        digits[i] = 0;
      }
      timeMs = this.lastTime;
    } else {
      // Leave headroom in the first digit so increments within a millisecond never wrap.
      digits = Array.from({ length: 16 }, (_, i) =>
        Math.floor(this.random() * (i === 0 ? 16 : 32)),
      );
    }
    this.lastTime = timeMs;
    this.lastRandom = digits;
    let time = "";
    let t = timeMs;
    for (let i = 0; i < 10; i++) {
      time = CROCKFORD.charAt(t % 32) + time;
      t = Math.floor(t / 32);
    }
    return `${prefix}_${time}${digits.map((d) => CROCKFORD.charAt(d)).join("")}`;
  }
}

/** FNV-1a over bytes, as hex: a stand-in for the core's SHA-256 duplicate check. */
export function contentHash(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const b of bytes) {
    h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ b, 0x811c9dc5) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export const textBytes = (s: string): Uint8Array => new TextEncoder().encode(s);

export function base64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Width and height from a PNG or GIF header, when the bytes are one. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const at = (i: number) => bytes[i] ?? 0;
  if (bytes.length >= 24 && at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) {
    const u32 = (i: number) =>
      ((at(i) << 24) | (at(i + 1) << 16) | (at(i + 2) << 8) | at(i + 3)) >>> 0;
    return { width: u32(16), height: u32(20) };
  }
  if (bytes.length >= 10 && at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46) {
    return { width: at(6) | (at(7) << 8), height: at(8) | (at(9) << 8) };
  }
  return undefined;
}
