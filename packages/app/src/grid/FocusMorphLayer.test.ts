import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FocusMorphLayer, type FocusMorphLayerProps } from "./FocusMorphLayer.tsx";

const markup = (props: Partial<FocusMorphLayerProps<string>>) =>
  renderToStaticMarkup(createElement(FocusMorphLayer<string>, { host: () => null, ...props }));

describe("FocusMorphLayer", () => {
  it("is not a modal dialog while closed, even when labelled", () => {
    const closed = markup({ label: "Dune" });
    expect(closed).not.toContain("aria-modal");
    expect(closed).not.toContain('role="dialog"');
  });

  it("is a named modal dialog while open", () => {
    const open = markup({ label: "Dune", open: true });
    expect(open).toContain('role="dialog"');
    expect(open).toContain('aria-modal="true"');
    expect(open).toContain('aria-label="Dune"');
  });
});
