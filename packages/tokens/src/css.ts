/** Tiny reader for `tokens.css`, used by the tests (no runtime use). */

export interface Rule {
  media: string | null;
  selector: string;
  decls: Map<string, string>;
}

export function parseRules(css: string): Rule[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  const walk = (text: string, media: string | null) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf("{", i);
      if (open < 0) break;
      const head = text.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < text.length && depth > 0) {
        if (text[j] === "{") depth++;
        else if (text[j] === "}") depth--;
        j++;
      }
      const body = text.slice(open + 1, j - 1);
      if (head.startsWith("@media")) walk(body, head);
      else if (!head.startsWith("@"))
        rules.push({ media, selector: head, decls: parseDecls(body) });
      i = j;
    }
  };
  walk(src, null);
  return rules;
}

function parseDecls(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of body.split(";")) {
    const k = part.indexOf(":");
    if (k < 0) continue;
    const name = part.slice(0, k).trim();
    if (name)
      out.set(
        name,
        part
          .slice(k + 1)
          .replace(/\s+/g, " ")
          .trim(),
      );
  }
  return out;
}

/**
 * All custom properties in effect for a scheme, with `var()` references resolved; with `more`, as
 * they are while the Mac increases contrast.
 */
export function resolveScheme(
  rules: Rule[],
  scheme: "light" | "dark",
  more = false,
): Map<string, string> {
  const vars = new Map<string, string>();
  for (const r of rules) {
    if (r.media && !(more && r.media === "@media (prefers-contrast: more)")) continue;
    const isRoot = r.selector === ":root";
    const isLight = r.selector.includes('[data-scheme="light"]');
    const isDark = r.selector.includes('[data-scheme="dark"]');
    if (isRoot || isLight || (scheme === "dark" && isDark)) {
      for (const [k, v] of r.decls) if (k.startsWith("--")) vars.set(k, v);
    }
  }
  const resolve = (v: string, depth = 0): string =>
    depth > 20
      ? v
      : v.replace(/var\((--[\w-]+)\)/g, (_, name: string) =>
          resolve(vars.get(name) ?? `var(${name})`, depth + 1),
        );
  return new Map([...vars].map(([k, v]) => [k, resolve(v)]));
}

export type RGBA = [number, number, number, number];

export function parseColor(value: string): RGBA {
  const v = value.trim().toLowerCase();
  if (v.startsWith("#")) {
    const hex = v.slice(1);
    const n = Number.parseInt(hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const m = v.match(/rgba?\(([^)]+)\)/);
  if (!m?.[1]) throw new Error(`not a colour: ${value}`);
  const [r = 0, g = 0, b = 0, a = 1] = m[1].split(",").map((x) => Number.parseFloat(x));
  return [r, g, b, a];
}

/** Composites layers bottom-up; the first must be opaque. */
export function composite(...layers: string[]): RGBA {
  const [first, ...rest] = layers.map(parseColor);
  if (!first) throw new Error("no layers");
  let [r, g, b] = first;
  for (const [lr, lg, lb, la] of rest) {
    r = lr * la + r * (1 - la);
    g = lg * la + g * (1 - la);
    b = lb * la + b * (1 - la);
  }
  return [r, g, b, 1];
}

function luminance([r, g, b]: RGBA): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG 2.x contrast ratio of an opaque text colour over a composited background. */
export function contrast(text: RGBA, background: RGBA): number {
  const a = luminance(text);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
