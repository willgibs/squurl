import { describe, expect, it } from "vitest";
import { keepUsed, styleClasses } from "./page-styles.ts";

const flat = (css: string) => css.replace(/\s+/g, " ").trim();

describe("styleClasses", () => {
  it("turns each style into one class, shared by those that say the same", () => {
    const { html, css } = styleClasses(
      `<p style="left: 4px">a</p><p class="b" style="left: 4px">c</p><i style="top: 1px; left: 0"></i>`,
    );
    expect(html).toBe(`<p class="_0">a</p><p class="_0 b">c</p><i class="_1"></i>`);
    expect(css).toBe("._0{left: 4px}\n._1{top: 1px;left: 0}");
  });

  it("reads what the markup escaped, and drops a property that says nothing", () => {
    const { html, css } = styleClasses(
      `<i style="font-family: &quot;A &amp; B&quot;; width: "></i><b style="width: "></b>`,
    );
    expect(html).toBe(`<i class="_0"></i><b></b>`);
    expect(css).toBe(`._0{font-family: "A & B"}`);
  });

  it("leaves words and other attributes alone", () => {
    const same = `<a href="/?style=1" data-style="x">style="no"</a>`;
    expect(styleClasses(same)).toEqual({ html: same, css: "" });
  });
});

describe("keepUsed", () => {
  const page = `<div class="a"><button class="b" data-open=""></button></div>`;
  const kept = (css: string) => flat(keepUsed(css, page));

  it("keeps a rule when every class, attribute and tag it names is on the page", () => {
    expect(kept(".a .b{x:1} .a .c{x:2} button.b[data-open]{x:3} .b[data-shut]{x:4} p.a{x:5}")).toBe(
      ".a .b{x:1} button.b[data-open]{x:3}",
    );
  });

  it("keeps states, what is not there, and the choice that fits", () => {
    expect(kept(".b:hover{x:1} .b:not([data-shut]){x:2} :is(.c, .b) {x:3} :is(.c, .d){x:4}")).toBe(
      ".b:hover{x:1} .b:not([data-shut]){x:2} :is(.c, .b) {x:3}",
    );
  });

  it("keeps what the page's script brings about", () => {
    expect(kept(".b[data-near]{x:1}")).toBe(".b[data-near]{x:1}");
  });

  it("drops what names no class, empty groups, and animations nothing plays", () => {
    const css = `:root{--v:1} @media print{.c{x:1}} @layer l{.b{animation:in 1s}}
      @keyframes in{from{x:0}} @keyframes out{to{x:0}}`;
    expect(kept(css)).toBe("@layer l{.b{animation:in 1s}} @keyframes in{from{x:0}}");
  });
});
