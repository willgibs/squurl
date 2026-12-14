import { Toast as BaseToast } from "@base-ui/react/toast";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ToastItem } from "./Toast.tsx";

const RLO = String.fromCharCode(0x202e);
const draw = (toast: { title?: string; description?: string | string[] }) =>
  renderToStaticMarkup(
    createElement(
      BaseToast.Provider,
      null,
      createElement(ToastItem, { toast: { id: "t", ...toast } }),
    ),
  );
const text = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

describe("ToastItem", () => {
  it("cleans a title by the one rule, so an override cannot turn the sentence", () => {
    const html = draw({ title: `Harbor${RLO}poster.png is already in the Trash` });
    expect(html).not.toContain(RLO);
    expect(text(html)).toContain("|Harborposter.png is already in the Trash|");
  });

  it("cleans a refusal's message the same way", () => {
    const html = draw({ title: `The core refused ${RLO}gnp.exe` });
    expect(html).not.toContain(RLO);
    expect(text(html)).toContain("|The core refused gnp.exe|");
  });

  it("never cuts a long title: the CSS ellipsis does", () => {
    const long = `${"a".repeat(300)}.png is already in your library`;
    expect(text(draw({ title: long }))).toContain(`|${long}|`);
  });

  it("draws each line of a description as its own block, each cleaned", () => {
    const html = draw({
      title: "Added 1 item",
      description: [
        `Harbor${RLO}poster.png is already in your library`,
        "This address can’t be saved.",
      ],
    });
    expect(html).not.toContain(RLO);
    expect(html).toContain('data-lines="3"');
    expect(text(html)).toContain(
      "|Added 1 item|Harborposter.png is already in your library|This address can’t be saved.|",
    );
    expect(html.match(/<div style="overflow:hidden;text-overflow:ellipsis">/g)).toHaveLength(2);
  });

  it("without lines keeps the one-line toast as it was", () => {
    const html = draw({ title: "Moved to Trash" });
    expect(html).not.toContain("data-lines");
    expect(html).not.toContain("sq-toast-description");
  });
});
