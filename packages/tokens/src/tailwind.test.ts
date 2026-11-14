import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { compile } from "tailwindcss";
import { expect, test } from "vitest";

const here = new URL(".", import.meta.url).pathname;
const twDir = dirname(createRequire(import.meta.url).resolve("tailwindcss/package.json"));

async function build(candidates: string[]): Promise<string> {
  const compiler = await compile('@import "tailwindcss";\n@import "./tailwind.css";', {
    base: here,
    loadStylesheet: async (id: string, base: string) => {
      const path = id === "tailwindcss" ? resolve(twDir, "index.css") : resolve(base, id);
      return { path, base: dirname(path), content: readFileSync(path, "utf8") };
    },
  });
  return compiler.build(candidates);
}

test("utilities exist for the semantic roles and resolve to --sq-* tokens", async () => {
  const out = await build([
    "bg-ground",
    "text-fg",
    "text-fg-on-glass",
    "bg-fill-control",
    "bg-fill-control-on-glass",
    "border-line-divider",
    "rounded-card",
    "rounded-capsule",
    "shadow-card",
    "ease-travel",
    "font-ui",
    "glass",
    "glass-overlay",
    "type-label",
    "numeric",
    "focus-ring",
    "p-4",
  ]);
  expect(out).toMatch(/\.bg-ground\s*{\s*background-color: var\(--sq-ground\)/);
  expect(out).toMatch(
    /\.bg-fill-control-on-glass\s*{\s*background-color: var\(--sq-fill-control-on-glass\)/,
  );
  expect(out).toMatch(/\.text-fg\s*{\s*color: var\(--sq-text-primary\)/);
  expect(out).toMatch(/\.rounded-card\s*{\s*border-radius: var\(--sq-radius-card\)/);
  expect(out).toMatch(/\.glass\s*{[^}]*backdrop-filter: var\(--sq-blur-glass\)/);
  expect(out).toMatch(/\.type-label\s*{\s*font: var\(--sq-type-label\)/);
  expect(out).toMatch(/\.p-4\s*{\s*padding: calc\(4px \* 4\)/);
  expect(out).toContain("--sq-ground: var(--sq-ref-grey-50)");
});

test("Tailwind's default palette and radii are not available", async () => {
  const out = await build(["bg-red-500", "text-neutral-900", "rounded-lg"]);
  expect(out).not.toContain(".bg-red-500");
  expect(out).not.toContain(".text-neutral-900");
  expect(out).not.toContain(".rounded-lg");
});
