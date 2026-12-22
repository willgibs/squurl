import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AboutPage } from "./AboutPage.tsx";

const html = (licenses: boolean) =>
  renderToStaticMarkup(
    createElement(AboutPage, {
      version: null,
      onWhatsNew: () => {},
      ...(licenses ? { onLicenses: () => {} } : {}),
    }),
  );

describe("About's Credits", () => {
  it("credits the sample pictures in a plain row between the licenses and the site", () => {
    const page = html(true);
    const licenses = page.indexOf("Open-Source Licenses");
    const samples = page.indexOf("Sample Pictures");
    const site = page.indexOf("squurl.com");
    expect(licenses).toBeGreaterThan(0);
    expect(samples).toBeGreaterThan(licenses);
    expect(site).toBeGreaterThan(samples);
    expect(page).toContain("Original pictures, with invented brands in them.");
    // No link and no button: the row only says where the pictures come from.
    const row = page.slice(page.lastIndexOf("<div", samples - 60), page.indexOf("<a", samples));
    expect(row).not.toMatch(/<(a|button)\b/);
  });

  it("keeps the row where the licenses are left out (a browser)", () => {
    expect(html(false)).toContain("Sample Pictures");
  });
});
