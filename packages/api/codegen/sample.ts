// Random values from the IR, for round-trip and schema tests. Deterministic for a seed. Every
// sample is checked against Zod by the caller, so a sampler bug shows up as a rejected sample,
// not as a silently weaker test.
import { type Def, type IR, isPatch, type TypeRef } from "./ir.ts";

/** mulberry32: small, fast, seedable. */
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
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
// Code points that differ between JavaScript length, graphemes and scalars, plus plain text.
const TEXT = ["a", "b", "Z", " ", "é", "😀", "́", "\n", '"', "\\", "/", "中", "7", "-"];

export class Sampler {
  private readonly ir: IR;
  private readonly r: () => number;

  constructor(ir: IR, seed: number) {
    this.ir = ir;
    this.r = rng(seed);
  }

  private int(lo: number, hi: number): number {
    return lo + Math.floor(this.r() * (hi - lo + 1));
  }
  private pick<T>(xs: readonly T[]): T {
    return xs[this.int(0, xs.length - 1)] as T;
  }
  private chance(p: number): boolean {
    return this.r() < p;
  }

  /** A value of the named type; `bind` fills generic slots, such as { Params: "ItemsGetParams" }. */
  named(name: string, bind: Record<string, string> = {}, depth = 0): unknown {
    const d = this.ir.defs.get(name);
    if (!d) throw new Error(`unknown type ${name}`);
    return this.def(d, bind, depth);
  }

  private def(d: Def, bind: Record<string, string>, depth: number): unknown {
    switch (d.kind) {
      case "generic": {
        const target = bind[d.name];
        if (!target) throw new Error(`generic ${d.name} is unbound`);
        return this.named(target, bind, depth);
      }
      case "id": {
        let body = CROCKFORD.charAt(this.int(0, 7));
        for (let i = 0; i < 25; i++) body += CROCKFORD.charAt(this.int(0, 31));
        return `${d.prefix}_${body}`;
      }
      case "timestamp":
        return this.timestamp();
      case "alias":
        return this.type(d.target, bind, depth);
      case "enum":
        return this.pick(d.values);
      case "json":
        return this.json(depth);
      case "tuple":
        return d.fields.map((f) => this.type(f.type, bind, depth + 1));
      case "union": {
        const v = this.pick(d.variants);
        return this.named(v.type, bind, depth);
      }
      case "object": {
        const out: Record<string, unknown> = {};
        for (const p of d.props) {
          if (p.optional && (depth > 3 || this.chance(0.5))) continue;
          if (isPatch(p) && this.chance(0.3)) out[p.name] = null;
          else if (p.type.k === "nullable" && this.chance(0.3)) out[p.name] = null;
          else out[p.name] = this.type(p.type, bind, depth + 1);
        }
        return out;
      }
    }
  }

  private type(t: TypeRef, bind: Record<string, string>, depth: number): unknown {
    switch (t.k) {
      case "ref":
        return this.named(t.name, bind, depth);
      case "nullable":
        return t.inner.k === "nothing" || this.chance(0.3) ? null : this.type(t.inner, bind, depth);
      case "nothing":
        return null;
      case "const":
        return t.value;
      case "bool":
        return this.chance(0.5);
      case "int": {
        const lo = Math.max(t.minimum ?? -1e6, Number.MIN_SAFE_INTEGER);
        const hi = Math.min(t.maximum ?? 1e6, Number.MAX_SAFE_INTEGER);
        const edge = this.chance(0.15);
        return edge ? this.pick([lo, hi]) : this.int(Math.max(lo, -1e6), Math.min(hi, 1e6));
      }
      case "number": {
        const lo = t.minimum ?? -1e9;
        const hi = t.maximum ?? 1e9;
        return this.chance(0.15) ? this.pick([lo, hi]) : lo + this.r() * (hi - lo);
      }
      case "string":
        return this.string(t);
      case "array": {
        const lo = t.minItems ?? 0;
        const hi = Math.min(t.maxItems ?? 8, lo + (depth > 2 ? 1 : 8));
        return Array.from({ length: this.int(lo, hi) }, () => this.type(t.items, bind, depth + 1));
      }
      case "record": {
        const out: Record<string, unknown> = {};
        for (let i = this.int(0, depth > 2 ? 0 : 3); i > 0; i--) {
          out[`k${this.int(0, 99)}`] = this.type(t.values, bind, depth + 1);
        }
        return out;
      }
    }
  }

  private string(t: Extract<TypeRef, { k: "string" }>): string {
    if (t.format === "uri") return this.pick(["https://example.com/a?b=1", "http://x.test/"]);
    if (t.pattern === "^\\/") return this.pick(["/tmp/x.png", "/tmp/My Pictures/é 😀.jpg"]);
    if (t.pattern?.startsWith("^https?:")) {
      return this.pick(["https://example.com/a?b=1", "http://x.test/", "https://h"]);
    }
    if (t.format === "base64") {
      let s = "";
      for (let i = this.int(0, 4); i > 0; i--) {
        for (let j = 0; j < 4; j++) s += B64.charAt(this.int(0, 63));
      }
      return s;
    }
    if (t.pattern === "^#[0-9a-f]{6}$") {
      return `#${Array.from({ length: 6 }, () => "0123456789abcdef".charAt(this.int(0, 15))).join("")}`;
    }
    if (t.pattern === "^[a-z][a-z0-9-]{0,31}$")
      return this.pick(["raindrop", "chrome-bookmarks", "x"]);
    if (t.pattern === "^[a-z][a-zA-Z]*\\.[a-z][a-zA-Z]*$") return "items.query";
    if (t.pattern?.startsWith("^[a-zA-Z]{2,3}(-[a-zA-Z]{4})?")) {
      return this.pick(["en", "pt-BR", "zh-Hans", "es-419", "sr-Latn-RS"]);
    }
    // Pairing request ids, Inbox entry ids and Inbox failure reasons.
    if (t.pattern === "^[A-Za-z0-9_-]{1,64}$") return this.pick(["p1", "pair_01JD3R5V8Q"]);
    if (t.pattern === "^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$") {
      return this.pick(["01JD3T6W2K8M4N6P8Q0R2S4T6V", "20261113-093000-123456"]);
    }
    if (t.pattern === "^[A-Za-z][A-Za-z_]{0,63}$") return this.pick(["bad_entry", "INVALID"]);
    if (t.pattern === "^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
      return this.pick(["2026-03-09", "2024-02-29"]);
    if (t.pattern) throw new Error(`sample.ts: add a generator for pattern ${t.pattern}`);
    const lo = t.minLength ?? 0;
    // Mostly short; sometimes exactly at the limit, in code points, emoji included.
    const atLimit = t.maxLength !== undefined && t.maxLength <= 20_000 && this.chance(0.05);
    const n = atLimit
      ? (t.maxLength as number)
      : this.int(lo, Math.max(lo, Math.min(t.maxLength ?? 12, 12)));
    let s = "";
    for (let i = 0; i < n; i++) s += this.pick(TEXT);
    return s;
  }

  private timestamp(): string {
    // Years 0000 to 9999, including leap days and dates before the Gregorian switch.
    const year = this.chance(0.2) ? this.int(0, 1600) : this.int(1970, 2100);
    const ms = Date.UTC(year, 0, 1) + Math.floor(this.r() * 366 * 86_400_000);
    const d = new Date(ms);
    d.setUTCFullYear(year); // Date.UTC maps years 0-99 to 1900-1999
    return d.toISOString().length === 24 ? d.toISOString() : this.timestamp();
  }

  private json(depth: number): unknown {
    const kinds = depth > 3 ? ["s", "n", "b", "z"] : ["s", "n", "b", "z", "a", "o"];
    switch (this.pick(kinds)) {
      case "s":
        return this.string({ k: "string" });
      case "n":
        return this.chance(0.5) ? this.int(-1000, 1000) : this.r() * 1e6;
      case "b":
        return this.chance(0.5);
      case "z":
        return null;
      case "a":
        return Array.from({ length: this.int(0, 3) }, () => this.json(depth + 1));
      default: {
        const o: Record<string, unknown> = {};
        for (let i = this.int(0, 3); i > 0; i--) o[`k${i}`] = this.json(depth + 1);
        return o;
      }
    }
  }
}
