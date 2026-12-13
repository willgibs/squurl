import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { iphoneCodeModule, iphoneRows } from "../../scripts/iphone-code.ts";
import { SITE_URL } from "./AboutPage.tsx";
import { IPHONE_CODE_ADDRESS, IPHONE_CODE_ROWS } from "./iphoneCode.ts";

describe("the iPhone's QR code", () => {
  it("opens the site's /iphone page", () => {
    expect(IPHONE_CODE_ADDRESS).toBe(`${SITE_URL}/iphone`);
  });

  it("is version 2 (25 modules a side), as round 16 draws it", () => {
    expect(IPHONE_CODE_ROWS).toHaveLength(25);
    for (const row of IPHONE_CODE_ROWS) expect(row).toMatch(/^[01]{25}$/);
  });

  it("is exactly the code qrcode-generator makes for the address, and the committed file is its", () => {
    expect([...IPHONE_CODE_ROWS]).toEqual(iphoneRows(IPHONE_CODE_ADDRESS));
    const committed = readFileSync(new URL("./iphoneCode.ts", import.meta.url), "utf8");
    expect(committed).toBe(iphoneCodeModule());
  });
});
