import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { headersFor, parseHeaders } from "./headers.ts";

const text = readFileSync(new URL("../static/_headers", import.meta.url), "utf8");
const rules = parseHeaders(text);

describe("_headers", () => {
  it("stays inside Cloudflare's limits (100 rules, 2,000 characters a line)", () => {
    expect(rules.length).toBeLessThanOrEqual(100);
    for (const line of text.split("\n")) expect(line.length).toBeLessThanOrEqual(2000);
  });

  it("gives content pages a strict policy: no inline script or style, never framed", () => {
    for (const path of [
      "/",
      "/privacy",
      "/agents",
      "/iphone",
      "/work",
      "/guides",
      "/download",
      "/nope",
    ]) {
      const h = headersFor(rules, path);
      const csp = h.get("content-security-policy") ?? "";
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("script-src 'self';");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).not.toContain("unsafe");
      expect(h.get("x-frame-options")).toBe("DENY");
      expect(h.get("x-content-type-options")).toBe("nosniff");
      expect(h.get("referrer-policy")).toBe("no-referrer");
    }
  });

  it("lets only this origin frame the demo, with exactly one policy", () => {
    const h = headersFor(rules, "/demo");
    const csp = h.get("content-security-policy") ?? "";
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).not.toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("worker-src 'self'");
    expect(h.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(h.get("x-content-type-options")).toBe("nosniff");
  });

  it("joins repeated headers and detaches only what earlier rules set", () => {
    const r = parseHeaders("/*\n  A: 1\n/x\n  A: 2\n/y\n  ! A\n  A: 3\n");
    expect(headersFor(r, "/x").get("a")).toBe("1, 2");
    expect(headersFor(r, "/y").get("a")).toBe("3");
  });
});
