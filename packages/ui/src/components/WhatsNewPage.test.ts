import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type ReleaseNotesView, WhatsNewPage } from "./WhatsNewPage.tsx";

const ONE: ReleaseNotesView = { version: "1.1", date: "Dec 1, 2026", changes: ["Faster."] };
const TWO: ReleaseNotesView = { version: "1.0", date: null, changes: ["The first release."] };
const html = (notes: readonly ReleaseNotesView[]) =>
  renderToStaticMarkup(
    createElement(WhatsNewPage, {
      notes,
      onBack: () => {},
      allVersionsUrl: "https://squurl.com/changes",
    }),
  );

describe("What's new", () => {
  it("with one version: its notes and date, no Earlier versions", () => {
    const page = html([ONE]);
    expect(page).toContain("Version 1.1");
    expect(page).toContain("Dec 1, 2026");
    expect(page).toContain("<li>Faster.</li>");
    expect(page).not.toContain("Earlier versions");
  });

  it("earlier versions are rows, folded, that unfold in place; a null date shows none", () => {
    const page = html([ONE, TWO]);
    expect(page).toContain("Earlier versions");
    const row =
      /<button[^>]*aria-expanded="false"[^>]*aria-controls="([^"]+)"[^>]*>(.*?)<\/button>/.exec(
        page,
      );
    expect(row?.[2]).toContain("Version 1.0");
    expect(row?.[2]).not.toContain("sq-settings-row-detail");
    // Folded: its region is there, hidden and empty, until the row is pressed.
    expect(page).toMatch(new RegExp(`<div id="${row?.[1]}"[^>]*hidden=""[^>]*></div>`));
    expect(page).not.toContain("The first release.");
  });
});
