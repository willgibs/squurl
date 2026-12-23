import { Toast as BaseToast } from "@base-ui/react/toast";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { cleanToastText, ToastItem } from "./ToastStack.tsx";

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
    expect(text(html)).toContain("|Harborposter.png is already in the Trash.|");
  });

  it("cleans a refusal's message the same way", () => {
    const html = draw({ title: `The core refused ${RLO}gnp.exe` });
    expect(html).not.toContain(RLO);
    expect(text(html)).toContain("|The core refused gnp.exe.|");
  });

  it("never cuts a long title: the CSS ellipsis does", () => {
    const long = `${"a".repeat(300)}.png is already in your library`;
    expect(text(draw({ title: long }))).toContain(`|${long}.|`);
  });

  it("draws each line of a description as its own block, each cleaned", () => {
    const html = draw({
      title: "Added 1 item",
      description: [
        `Harbor${RLO}poster.png is already in your library`,
        "This address cannot be saved.",
      ],
    });
    expect(html).not.toContain(RLO);
    expect(html).toContain('data-lines="3"');
    expect(text(html)).toContain(
      "|Added 1 item.|Harborposter.png is already in your library.|This address cannot be saved.|",
    );
    expect(html.match(/<div style="overflow:hidden;text-overflow:ellipsis">/g)).toHaveLength(2);
  });

  it("ends its words with one full stop (docs/design/words.md)", () => {
    const drawn = (title: string) => text(draw({ title }));
    expect(drawn("Moved 3 items to Trash")).toBe("|Moved 3 items to Trash.|");
    expect(drawn("Removed the tag “blue”")).toBe("|Removed the tag “blue”.|");
    for (const whole of ["The file for this item is missing.", "Moved \u2068Etc.\u2069", "Found?"])
      expect(drawn(whole)).toBe(`|${whole}|`);
  });

  it("without lines keeps the one-line toast as it was", () => {
    const html = draw({ title: "Moved to Trash" });
    expect(html).not.toContain("data-lines");
    expect(html).not.toContain("sq-toast-description");
  });

  it("keeps the app's own isolates around a name, and cleans inside and around them", () => {
    const FSI = String.fromCharCode(0x2068);
    const PDI = String.fromCharCode(0x2069);
    expect(cleanToastText(`Deleted “${FSI}blue${PDI}” from 6 saves`)).toBe(
      `Deleted “${FSI}blue${PDI}” from 6 saves`,
    );
    expect(cleanToastText(`Added ${FSI}a${RLO}b${PDI} to ${FSI}Interiors${PDI}`)).toBe(
      `Added ${FSI}ab${PDI} to ${FSI}Interiors${PDI}`,
    );
    // A stray isolate, with no pair, goes as the one rule says.
    expect(cleanToastText(`one ${PDI}two${FSI} three`)).toBe("one two three");
  });

  it("keeps nothing of hostile isolates but balanced pairs around something", () => {
    const FSI = String.fromCharCode(0x2068);
    const PDI = String.fromCharCode(0x2069);
    const LRO = String.fromCharCode(0x202d);
    const LRI = String.fromCharCode(0x2066);
    const RLI = String.fromCharCode(0x2067);
    // Nested: the inner pair stays, the outer marks go. Reversed and unpaired marks go.
    expect(cleanToastText(`x${FSI}a${FSI}b${PDI}c${PDI}y`)).toBe(`xa${FSI}b${PDI}cy`);
    expect(cleanToastText(`x${PDI}a${FSI}y`)).toBe("xay");
    expect(cleanToastText(`${FSI.repeat(200)}n${PDI.repeat(200)}`)).toBe(`${FSI}n${PDI}`);
    // Other isolates and overrides, inside a pair or out, go.
    expect(cleanToastText(`a${LRI}b${RLI}c${LRO}${FSI}d${RLO}e${PDI}`)).toBe(`abc${FSI}de${PDI}`);
    // A pair around nothing goes, and leaves one space.
    expect(cleanToastText(`a ${FSI}${PDI} ${FSI} ${RLO}${PDI} b`)).toBe("a b");
    // Marks split across a pair's edges are cut after three, as without the pair.
    const M = String.fromCharCode(0x0301);
    expect(cleanToastText(`x${M}${M}${FSI}${M}${M}${PDI}${M}${M}`)).toBe(
      `x${M}${M}${FSI}${M}${PDI}`,
    );
  });
});
