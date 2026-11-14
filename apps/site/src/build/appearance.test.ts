import { describe, expect, it } from "vitest";
import { appearanceAttrs } from "../site.config.ts";

describe("appearance", () => {
  it("always light: the root fixes the scheme and only light is declared", () => {
    expect(appearanceAttrs("light")).toEqual({
      html: ' data-scheme="light"',
      colorScheme: "light",
    });
  });

  it("system: no root attribute, both schemes declared, so the tokens follow the system", () => {
    expect(appearanceAttrs("system")).toEqual({ html: "", colorScheme: "light dark" });
  });
});
