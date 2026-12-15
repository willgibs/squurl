import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BrowserPage, browserLine } from "./BrowserPage.tsx";
import { CapturePage } from "./CapturePage.tsx";

// A name from outside shows without control characters or direction overrides, in its row, its
// tooltip, its switch's label and the never-seen line.
const HOSTILE = "Fox\u0007\u0000\u007F\u202EBrowser";
const CLEAN = "FoxBrowser";

/** Any control character or direction override left in the text. */
const hidden = (text: string) =>
  [...text].some((c) => {
    const n = c.charCodeAt(0);
    return n < 9 || n === 0x7f || n === 0x202e;
  });

describe("names from outside in a Settings row", () => {
  it("a browser's name is cleaned in its row, tooltip, label and never-seen line", () => {
    const b = { id: "fox", name: HOSTILE, enabled: false };
    expect(browserLine(b, { now: 0 })).toBe(
      `Off · the extension has never connected from ${CLEAN}`,
    );
    const html = renderToStaticMarkup(
      createElement(BrowserPage, {
        status: "ready",
        browsers: [b],
        onChange: () => {},
        onLook: () => {},
      } as never),
    );
    expect(html).toContain(`title="${CLEAN}"`);
    expect(html).toContain(`aria-label="${CLEAN}, extension"`);
    expect(hidden(html)).toBe(false);
  });

  it("a watched folder's name is cleaned in its row and its tooltip", () => {
    const html = renderToStaticMarkup(
      createElement(CapturePage, {
        status: "ready",
        folders: [
          {
            id: "f",
            name: HOSTILE,
            path: "~/Inbound",
            line: "Watching",
            state: "watching",
            after: "leave",
          },
        ],
        phone: { kind: "off" },
        onAfter: () => {},
        onStop: () => {},
        onPhoneAdded: () => {},
        onShowCode: () => {},
      } as never),
    );
    expect(html).toContain(`title="${CLEAN}"`);
    expect(hidden(html)).toBe(false);
  });
});
