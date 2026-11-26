import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CardMedia } from "./Card.tsx";

const ratio = (aspect: number) =>
  /aspect-ratio:([^;"]+)/.exec(
    renderToStaticMarkup(createElement(CardMedia, { aspect, alt: "" })),
  )?.[1];

describe("CardMedia", () => {
  it("keeps the stored ratio", () => {
    expect(ratio(0.5)).toBe("0.5");
  });

  it("shows an unsized item (0 by 0, before ingest measures it) at the placeholder ratio", () => {
    for (const aspect of [0 / 0, 0, -1, Number.POSITIVE_INFINITY]) {
      expect(ratio(aspect)).toBe(String(800 / 600));
    }
  });
});
