import { describe, expect, it } from "vitest";
import { PAGES, type PageKey } from "../build/prerender.ts";
import { GUIDES } from "./guides.tsx";
import { renderPage } from "./pages.tsx";

const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

/** The pages whose body is a guide, with their h1 text. */
function guidePages(): { key: PageKey; title: string }[] {
  const found: { key: PageKey; title: string }[] = [];
  for (const key of PAGES) {
    const { body } = renderPage(key);
    if (!/<article class="doc guide"/.test(body)) continue;
    const h1 = /<h1[^>]*>(.*?)<\/h1>/.exec(body);
    found.push({ key, title: decode(h1?.[1] ?? "") });
  }
  return found;
}

describe("the guides page", () => {
  const list = renderPage("guides").body;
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
    expect(links.map((l) => l.path)).toEqual(["/iphone", "/agents", "/privacy"]);
    expect(list).toContain(
      'What changed in each version is in <a class="doc-link" href="/changes">What’s new</a>.',
    );
  });
});
