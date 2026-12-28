import { describe, expect, it } from "vitest";
import type { Parts } from "../build/parts/parts.tsx";
import { PAGES, type PageKey } from "../build/prerender.ts";
import { GUIDES } from "./guides.tsx";
import { renderPage } from "./pages.tsx";

/** The app's parts are drawn in the build; a guide only has to have room for one. */
const PARTS = { pairing: "", said: { board: "", read: [] as Parts["said"]["read"] } } as Parts;

const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

/** The pages whose body is a guide, with their h1 text. */
function guidePages(): { key: PageKey; title: string }[] {
  const found: { key: PageKey; title: string }[] = [];
  for (const key of PAGES.filter((k) => k !== "index")) {
    const { body } = renderPage(key, PARTS);
    if (!/<article class="doc guide"/.test(body)) continue;
    const h1 = /<h1[^>]*>(.*?)<\/h1>/.exec(body);
    found.push({ key, title: decode(h1?.[1] ?? "") });
  }
  return found;
}

describe("the guides page", () => {
  const list = renderPage("guides", PARTS).body;
  const links = [
    ...list.matchAll(/<h2[^>]*><a class="doc-link" href="([^"]+)">(.*?)<\/a><\/h2>/g),
  ].map((m) => ({ path: m[1], title: decode(m[2] ?? "") }));

  it("links every guide with its own title, and every link leads to a guide", () => {
    const guides = guidePages();
    expect(guides.length).toBeGreaterThan(0);
    for (const g of guides)
      expect(links, g.key).toContainEqual({ path: `/${g.key}`, title: g.title });
    expect(links).toHaveLength(guides.length);
    expect(links.map((l) => l.path)).toEqual(GUIDES.map((g) => g.path));
  });

  it("keeps the footer's order and ends on a line to What’s new", () => {
    expect(links.map((l) => l.path)).toEqual(["/iphone", "/work", "/agents", "/privacy"]);
    expect(list).toContain(
      'What changed in each version is in <a class="doc-link" href="/changes">What’s New</a>.',
    );
  });
});
