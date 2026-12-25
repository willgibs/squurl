import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// While a stylesheet is on its way, WebKit's `checkVisibility()` is false for whatever has come into
// the page since, and Base UI finds no control in a dialog or a menu that opens then: the focus
// stays on its frame. So a part that comes after the first screen has its styles in styles.css.

const packages = new URL("../../", import.meta.url);
/** What a window of its own starts with. */
const FIRST = ["app/src/any-app/AnyApp.tsx"];

describe("the styles", () => {
  it("are all there with the first screen: no part brings a stylesheet of its own", () => {
    const bring = ["app", "ui", "canvas"].flatMap((name) =>
      readdirSync(new URL(`${name}/src/`, packages), { recursive: true, encoding: "utf8" })
        .filter(
          (file) => /\.tsx?$/.test(file) && !/^stories\/|\.(test|stories|d)\.tsx?$/.test(file),
        )
        .map((file) => `${name}/src/${file}`)
        .filter((file) =>
          /^import .*\.css["'];/m.test(readFileSync(new URL(file, packages), "utf8")),
        ),
    );
    expect(bring).toEqual(FIRST);
  });
});
