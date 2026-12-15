import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { composite, contrast, parseColor, parseRules, resolveScheme } from "./css.ts";
import {
  applyScheme,
  distance,
  duration,
  ease,
  motionFor,
  scale,
  schemes,
  timing,
} from "./index.ts";

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
const handoff = readFileSync(
  new URL("../../../docs/design/handoff/tokens.css", import.meta.url),
  "utf8",
);
const rules = parseRules(css);
const light = resolveScheme(rules, "light");
const dark = resolveScheme(rules, "dark");

const find = (pred: (r: (typeof rules)[number]) => boolean) => {
  const r = rules.find(pred);
  if (!r) throw new Error("rule not found");
  return r;
};

test("lists the supported schemes", () => {
  expect(schemes).toEqual(["light", "dark"]);
});

describe("tokens.css", () => {
  test("the system-preference dark block matches the attribute dark block", () => {
    const byAttr = find((r) => !r.media && r.selector.startsWith(':root[data-scheme="dark"]'));
    const bySystem = find((r) => r.media?.includes("prefers-color-scheme: dark") ?? false);
    expect(bySystem.decls).toEqual(byAttr.decls);
  });

  // A menu, popover, palette or dialog reads as solid over any picture: 97% is the lowest
  // opacity at which a field of pure red, blue or yellow behind it (after the overlay's saturate)
  // moves the surface by no more than 8 of 255 on any channel from the same surface over the
  // ground, in both schemes.
  test("the overlay tint is 97% opaque in light, dark and the system's dark copy", () => {
    const alpha = (r: (typeof rules)[number]) =>
      parseColor(r.decls.get("--sq-glass-overlay-tint") ?? "")[3];
    const lightRoot = find((r) => !r.media && r.decls.has("--sq-glass-overlay-tint"));
    const byAttr = find((r) => !r.media && r.selector.startsWith(':root[data-scheme="dark"]'));
    const bySystem = find((r) => r.media?.includes("prefers-color-scheme: dark") ?? false);
    expect([lightRoot, byAttr, bySystem].map(alpha)).toEqual([0.97, 0.97, 0.97]);
  });

  test("the overlay over a saturated field differs from it over the ground by at most 8", () => {
    const saturate = ([r = 0, g = 0, b = 0]: number[], s = 1.4) =>
      [
        [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
        [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
        [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
      ].map(([x = 0, y = 0, z = 0]) => Math.min(255, Math.max(0, x * r + y * g + z * b)));
    const hex = (c: number[]) => `rgb(${c.join(",")})`;
    expect(light.get("--sq-blur-overlay")).toContain("saturate(140%)");
    for (const t of [light, dark]) {
      const tint = t.get("--sq-glass-overlay-tint") ?? "";
      const over = (field: string) => composite(hex(saturate(parseColor(field).slice(0, 3))), tint);
      const ground = over(t.get("--sq-ground") ?? "");
      for (const field of ["#ff0000", "#0000ff", "#ffff00"]) {
        const s = over(field);
        expect(
          Math.max(...s.slice(0, 3).map((v, i) => Math.abs(v - (ground[i] ?? 0)))),
        ).toBeLessThanOrEqual(8);
        for (const ink of ["--sq-text-on-glass", "--sq-text-on-glass-muted"])
          expect(contrast(parseColor(t.get(ink) ?? ""), s)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test("the system reduced-motion block matches the forced block", () => {
    const byAttr = find((r) => !r.media && r.selector === ':root[data-motion="reduce"]');
    const bySystem = find((r) => r.media?.includes("prefers-reduced-motion") ?? false);
    expect(bySystem.decls).toEqual(byAttr.decls);
  });

  test("every handoff token exists with the --sq- prefix and the same value", () => {
    const theirs = parseRules(handoff);
    const theirLight = resolveScheme(theirs, "light");
    const theirDark = resolveScheme(theirs, "dark");
    // Biome formats ours (0.20 -> 0.2, lower-case hex), so compare numbers by value.
    const canon = (v: string) =>
      v
        .toLowerCase()
        .replace(/\s+/g, "")
        .replace(/\d*\.?\d+/g, (n) => String(Number(n)));
    const norm = (v: string) => canon(v.replace(/--/g, "--sq-"));
    for (const [scheme, mine, other] of [
      ["light", light, theirLight],
      ["dark", dark, theirDark],
    ] as const) {
      for (const [name, value] of other) {
        const key = `--sq-${name.slice(2)}`;
        expect(mine.has(key), `${scheme} ${key}`).toBe(true);
        expect(canon(mine.get(key) ?? ""), `${scheme} ${key}`).toBe(norm(value));
      }
    }
  });
});

describe("motion.ts mirrors tokens.css", () => {
  const ms = (name: string) => Number.parseFloat(light.get(name) ?? "NaN");
  const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

  test("durations", () => {
    for (const [k, v] of Object.entries(duration)) expect(ms(`--sq-dur-${kebab(k)}`), k).toBe(v);
  });
  test("waits", () => {
    expect(ms("--sq-dur-tooltip-delay")).toBe(timing.tooltipDelay);
    expect(ms("--sq-toast-timeout")).toBe(timing.toastTimeout);
  });
  test("curves, distances and scales", () => {
    expect(light.get("--sq-ease-standard")).toBe(ease.standard);
    expect(light.get("--sq-ease-travel")).toBe(ease.travel);
    expect(ms("--sq-lift-hover")).toBe(distance.liftHover);
    expect(ms("--sq-rise-bar")).toBe(distance.riseBar);
    expect(ms("--sq-shift-panel")).toBe(distance.shiftPanel);
    expect(ms("--sq-scale-palette-from")).toBe(scale.paletteFrom);
    expect(ms("--sq-scale-tick-from")).toBe(scale.tickFrom);
  });
  test("reduced motion collapses to the reduced duration and removes movement", () => {
    const reduced = find((r) => r.selector === ':root[data-motion="reduce"]').decls;
    const m = motionFor(true);
    expect(m.duration.select).toBe(duration.reduced);
    expect(m.duration.agentMove).toBe(0);
    expect(reduced.get("--sq-dur-agent-move")).toBe("0ms");
    expect(m.distance.riseBar).toBe(0);
    expect(m.scale.paletteFrom).toBe(1);
    expect(motionFor(false).duration.barIn).toBe(220);
  });
});

test("applyScheme sets or clears the root attribute", () => {
  const root = { dataset: {} as Record<string, string> } as unknown as HTMLElement;
  applyScheme("dark", root);
  expect(root.dataset.scheme).toBe("dark");
  applyScheme("system", root);
  expect(root.dataset.scheme).toBeUndefined();
});

// Every text pairing the primitives use, against its worst case: glass over a solid black or
// solid white image, with no help from blur averaging.
describe("contrast (WCAG 2.x)", () => {
  const images = ["#000000", "#ffffff"];
  const pairs: Array<[label: string, text: string, layers: string[], min: number]> = [];
  for (const [scheme, t] of [
    ["light", light],
    ["dark", dark],
  ] as const) {
    const v = (n: string) => {
      const value = t.get(n);
      if (!value) throw new Error(`${scheme} ${n} missing`);
      return value;
    };
    const add = (label: string, text: string, layers: string[], min = 4.5) =>
      pairs.push([`${scheme}: ${label}`, v(text), layers.map(v), min]);
    const addOver = (label: string, text: string, layers: string[], min = 4.5) => {
      for (const img of images)
        pairs.push([`${scheme}: ${label} over ${img}`, v(text), [img, ...layers.map(v)], min]);
    };

    for (const s of ["--sq-ground", "--sq-surface-raised", "--sq-surface-sunken"]) {
      add(`primary on ${s}`, "--sq-text-primary", [s]);
      add(`secondary on ${s}`, "--sq-text-secondary", [s]);
      add(`tertiary on ${s}`, "--sq-text-tertiary", [s]);
      add(`neutral button on ${s}`, "--sq-text-primary", [s, "--sq-fill-control"]);
      add(`neutral button hover on ${s}`, "--sq-text-primary", [s, "--sq-button-neutral-hover"]);
      add(`segment label on ${s}`, "--sq-segment-label", [s, "--sq-fill-control"]);
      add(`segment on, on ${s}`, "--sq-text-primary", [
        s,
        "--sq-fill-control",
        "--sq-fill-segment-on",
      ]);
      add(`tag on ${s}`, "--sq-text-primary", [s, "--sq-fill-control"]);
    }
    for (const s of ["--sq-ground", "--sq-surface-raised", "--sq-surface-sunken"]) {
      add(`accent text on ${s}`, "--sq-accent-text", [s]);
      // Glyphs that carry meaning, and the focus and selection ring, need 3:1.
      add(`icon on ${s} (non-text)`, "--sq-icon-default", [s], 3);
      add(`focus ring on ${s} (non-text)`, "--sq-accent", [s], 3);
    }
    add("selection tick on Ember (non-text)", "--sq-accent-on", ["--sq-accent"], 3);
    add("ink button", "--sq-button-ink-text", ["--sq-button-ink"]);
    add("ink button hover", "--sq-button-ink-text", ["--sq-button-ink-hover"]);
    add("ink button pressed", "--sq-button-ink-text", ["--sq-button-ink-press"]);
    add("rail section label", "--sq-text-secondary", ["--sq-ground", "--sq-glass-rail-tint"]);
    add("rail row", "--sq-icon-default", ["--sq-ground", "--sq-glass-rail-tint"]);
    add("rail current row", "--sq-text-primary", [
      "--sq-ground",
      "--sq-glass-rail-tint",
      "--sq-fill-current",
    ]);
    addOver("text on glass", "--sq-text-on-glass", ["--sq-glass-tint"]);
    addOver("muted text on glass", "--sq-text-on-glass-muted", ["--sq-glass-tint"]);
    addOver("search placeholder", "--sq-text-placeholder-on-glass", ["--sq-glass-tint"]);
    // Fills on glass darken in both schemes, so the text keeps its contrast over any image.
    addOver("key hint on glass (⌘K)", "--sq-text-on-glass", [
      "--sq-glass-tint",
      "--sq-fill-control-on-glass",
    ]);
    addOver("current mode segment on glass", "--sq-text-on-glass", [
      "--sq-glass-tint",
      "--sq-fill-segment-on",
    ]);
    addOver("mode and glass button hover", "--sq-text-on-glass", [
      "--sq-glass-tint",
      "--sq-fill-control-on-glass",
    ]);
    addOver(
      "icon button hover on glass",
      "--sq-icon-default",
      ["--sq-glass-tint", "--sq-fill-control-on-glass"],
      3,
    );
    addOver("key cap in an overlay", "--sq-text-on-glass", [
      "--sq-glass-overlay-tint",
      "--sq-fill-control-on-glass",
    ]);
    addOver("idle agent mark (non-text)", "--sq-agent-idle-nut", ["--sq-glass-tint"], 3);
    addOver("card chip", "--sq-text-on-glass", ["--sq-glass-chip-tint"]);
    addOver("icon on glass", "--sq-icon-default", ["--sq-glass-tint"], 3);
    addOver("overlay text", "--sq-text-on-glass", ["--sq-glass-overlay-tint"]);
    addOver("overlay secondary", "--sq-text-secondary", ["--sq-glass-overlay-tint"]);
    addOver("overlay highlighted row", "--sq-text-on-glass", [
      "--sq-glass-overlay-tint",
      "--sq-fill-current",
    ]);
  }
  // White on the Ember fill is the one place white sits on Ember.
  pairs.push([
    "white on Ember fill",
    "#ffffff",
    [light.get("--sq-accent-fill-under-white") ?? ""],
    4.5,
  ]);

  test.each(pairs)("%s", (_label, text, layers, min) => {
    expect(contrast(parseColor(text), composite(...layers))).toBeGreaterThanOrEqual(min);
  });

  test("non-text: Ember against the ground reaches 3:1", () => {
    for (const t of [light, dark]) {
      const ratio = contrast(
        parseColor(t.get("--sq-accent") ?? ""),
        composite(t.get("--sq-ground") ?? ""),
      );
      expect(ratio).toBeGreaterThanOrEqual(3);
    }
  });
});
