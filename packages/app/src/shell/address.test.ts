import type { Item } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { addressParts, decodeCodes, httpAddress, shortAddress, siteOf } from "./address.ts";
import { foundOnPage } from "./foundOnPage.ts";

// The board's window 5 address, as stored.
const BOARD5 =
  "https://www.archive.example.co.uk/collections/2026/posters/swiss-style/plakat-f%C3%BCr-die-ausstellung-%E2%80%9Eform%E2%80%9C-z%C3%BCrich?ref=feed&page=2#detail";

describe("shortAddress", () => {
  it.each([
    // the board's windows 1 and 4
    [
      "https://studio.example.com/work/harbour-festival-posters",
      "studio.example.com/work/harbour-festival-posters",
    ],
    // the board's window 5: past two lines the middle of the path goes
    [BOARD5, "archive.example.co.uk/…/plakat-für-die-ausstellung-„form“-zürich"],
    ["http://WWW.Example.com", "example.com"], // the parser's form: lower case
    ["https://example.com/", "example.com"],
    ["https://example.com/a/b/", "example.com/a/b/"],
    ["https://example.com?q=1#top", "example.com"],
    ["https://example.com:8443/x", "example.com:8443/x"],
    // user info is not the site
    ["https://trusted.example@evil.example/x", "evil.example/x"],
    // a punycode host stays punycode
    ["https://xn--bcher-kva.example/b%C3%BCcher", "xn--bcher-kva.example/bücher"],
    // reserved characters and %25 stay coded
    ["https://example.com/a%2Fb%3Fc%25d", "example.com/a%2Fb%3Fc%25d"],
    // malformed codes stay as they are; the rest still decodes
    ["https://example.com/%E2%80x%C3%BC%ZZ%C3", "example.com/%E2%80xü%ZZ%C3"],
    // a decoded space, control, bidi override or zero-width space would be hidden or changed:
    // that segment stays coded, the others decode
    ["https://example.com/%C3%BC/a%E2%80%AEb", "example.com/ü/a%E2%80%AEb"],
    ["https://example.com/a%00b/c%E2%80%8Bd/%20x", "example.com/a%00b/c%E2%80%8Bd/%20x"],
    ["https://example.com/a%20b", "example.com/a b"],
    // a raw override or zero-width character in a stored address shows as its %-code
    ["https://example.com/gnp\u202e.exe", "example.com/gnp%E2%80%AE.exe"],
    ["https://example.com/pay\u200bpal", "example.com/pay%E2%80%8Bpal"],
    // %-codes that decode to something hidden or changed stay coded
    ["https://example.com/a%0Ab", "example.com/a%0Ab"],
    ["https://example.com/a%0D%0Ab", "example.com/a%0D%0Ab"],
    ["https://example.com/a%7Fb", "example.com/a%7Fb"],
    ["https://example.com/a%C2%85b", "example.com/a%C2%85b"],
    ["https://example.com/a%E2%81%A6b", "example.com/a%E2%81%A6b"],
    ["https://example.com/a%E2%80%8Fb", "example.com/a%E2%80%8Fb"],
    ["https://example.com/a%EF%BB%BFb", "example.com/a%EF%BB%BFb"],
    ["https://example.com/a%C2%ADb", "example.com/a%C2%ADb"],
    ["https://example.com/a%E2%80%A8b", "example.com/a%E2%80%A8b"],
    ["https://example.com/a%C2%A0b", "example.com/a%C2%A0b"],
    // invalid UTF-8, a lone %, %u and overlong forms stay as they are
    ["https://example.com/%FF/%C0%AF/100%/%u0041/%", "example.com/%FF/%C0%AF/100%/%u0041/%"],
    // reserved characters stay coded one by one
    ["https://example.com/%25%2F%3F%23", "example.com/%25%2F%3F%23"],
    // the user part is never the site, however it is dressed
    ["https://good.example@evil.example/", "evil.example"],
    ["https://good.example:443@evil.example/", "evil.example"],
    ["https://www.good.example%40x@evil.example/", "evil.example"],
    ["https://a@b@evil.example/x", "evil.example/x"],
    // hosts: punycode, a port, IPv6, a trailing dot, www. only at the start
    ["https://www.xn--80ak6aa92e.com/", "xn--80ak6aa92e.com"],
    ["http://[2001:db8::1]:8080/x", "[2001:db8::1]:8080/x"],
    ["https://example.com./x", "example.com./x"],
    ["https://shop.www.example/x", "shop.www.example/x"],
    ["https://wwwexample.com/", "wwwexample.com"],
    ["https://www./", "www."],
    // right-to-left letters decode (the Inspector isolates the site and each segment)
    ["https://example.com/%D7%A9%D7%9C%D7%95%D7%9D/2026", "example.com/שלום/2026"],
  ])("%s", (url, shown) => {
    expect(shortAddress(url)).toBe(shown);
  });

  it("keeps the site and cuts a long last segment in its middle", () => {
    const shown = shortAddress(`https://example.com/a/${"x".repeat(60)}${"y".repeat(60)}`);
    expect(shown.startsWith("example.com/…/xxx")).toBe(true);
    expect(shown.endsWith("yyy")).toBe(true);
    expect(Array.from(shown).length).toBeLessThanOrEqual(80);
  });

  it("cuts a very long host in its middle, keeping its end, and never for the path", () => {
    const site = siteOf(`https://${"a".repeat(120)}.example/x`);
    expect(Array.from(site).length).toBe(80);
    expect(site.endsWith("aaa.example")).toBe(true);
    const shown = shortAddress(`https://${"a".repeat(120)}.example/${"p/".repeat(50)}last`);
    expect(shown).toBe(`${site}/…/last`);
    // a site of 50 characters is shown whole, the path is what gives way
    const host = `${"b".repeat(42)}.example`;
    expect(shortAddress(`https://${host}/${"x".repeat(400)}`).startsWith(`${host}/xxx`)).toBe(true);
  });

  it("holds the rule for a segment thousands long and a path of hundreds of segments", () => {
    const one = shortAddress(`https://example.com/${"z".repeat(4000)}`);
    expect(Array.from(one).length).toBeLessThanOrEqual(80);
    expect(one.startsWith("example.com/zz")).toBe(true);
    expect(one).toContain("…");
    const many = shortAddress(`https://example.com/${"seg/".repeat(900)}end`);
    expect(many).toBe("example.com/…/end");
    const parts = addressParts(`https://example.com/${"seg/".repeat(900)}end`);
    expect(parts).toEqual(["example.com", "…", "end"]);
  });
});

describe("decodeCodes", () => {
  it("decodes like decodeURI and never throws", () => {
    expect(decodeCodes("f%C3%BCr")).toBe("für");
    expect(decodeCodes("%F0%9F%8E%A8")).toBe("🎨");
    expect(decodeCodes("%ED%A0%80")).toBe("%ED%A0%80"); // a lone surrogate
    expect(decodeCodes("100%")).toBe("100%");
  });
});

describe("siteOf", () => {
  it("is the host as stored, without www. or user info", () => {
    expect(siteOf("https://www.journal.example.org/2026/11/x")).toBe("journal.example.org");
    expect(siteOf("https://a:b@xn--bcher-kva.example")).toBe("xn--bcher-kva.example");
  });

  it("is the parser's form: letters outside ASCII as punycode, so a look-alike shows", () => {
    // a Cyrillic "а" in place of the Latin one
    expect(siteOf("https://exаmple.com/a")).toBe("xn--exmple-4nf.com");
    expect(siteOf("https://bücher.example/x")).toBe("xn--bcher-kva.example");
    expect(siteOf("https://B%C3%BCcher.Example:8080/")).toBe("xn--bcher-kva.example:8080");
    expect(shortAddress("https://www.bücher.example/b%C3%BCcher")).toBe(
      "xn--bcher-kva.example/bücher",
    );
  });
});

describe("httpAddress", () => {
  it("passes http and https as stored, and nothing else", () => {
    expect(httpAddress("https://example.com/a%20b")).toBe("https://example.com/a%20b");
    expect(httpAddress("HTTP://example.com")).toBe("HTTP://example.com");
    const refused = [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)//https://x.example",
      " https://example.com",
      "data:text/html,x",
      "file:///etc/hosts",
      "blob:https://example.com/x",
      "ftp://example.com/",
      "https:example.com",
      "https:///example.com",
      "https://",
      "",
      undefined,
    ];
    for (const bad of refused) {
      expect(httpAddress(bad)).toBeUndefined();
    }
  });
});

describe("foundOnPage", () => {
  const link = (url: string | undefined, sourceUrl?: string, kind = "url") =>
    ({ kind, url, sourceUrl }) as unknown as Item;
  it("is the page only when it is a different page from the link", () => {
    const url = "https://studio.example.com/work/posters";
    expect(foundOnPage(link(url, url))).toBeUndefined();
    expect(foundOnPage(link(url))).toBeUndefined();
    expect(foundOnPage(link(url, "HTTPS://Studio.example.com:443/work/posters#x"))).toBeUndefined();
    expect(foundOnPage(link(url, "https://journal.example.org/"))).toBe(
      "https://journal.example.org/",
    );
    expect(foundOnPage(link(url, `${url}?ref=1`))).toBe(`${url}?ref=1`);
    expect(foundOnPage(link(url, "https://journal.example.org/", "post"))).toBeDefined();
    // each difference the parser folds away is the same page
    expect(foundOnPage(link("https://a.example", "https://a.example/"))).toBeUndefined();
    expect(foundOnPage(link("https://a.example/x", "https://A.EXAMPLE/x"))).toBeUndefined();
    expect(foundOnPage(link("http://a.example/x", "http://a.example:80/x"))).toBeUndefined();
    expect(foundOnPage(link("https://a.example/x#one", "https://a.example/x#two"))).toBeUndefined();
    // a trailing slash on a non-empty path, a scheme or another port is a different page
    expect(foundOnPage(link("https://a.example/x", "https://a.example/x/"))).toBeDefined();
    expect(foundOnPage(link("https://a.example/x", "http://a.example/x"))).toBeDefined();
    expect(foundOnPage(link("https://a.example/x", "https://a.example:8443/x"))).toBeDefined();
    // an address that does not parse is compared as stored
    expect(foundOnPage(link("https://[bad/x", "https://[bad/x"))).toBeUndefined();
    expect(foundOnPage(link("https://[bad/x", "https://a.example/x"))).toBe("https://a.example/x");
    // not a link, or a link from before 0.5.0
    expect(foundOnPage(link(url, "https://journal.example.org/", "image"))).toBeUndefined();
    expect(foundOnPage(link(undefined, "https://journal.example.org/"))).toBeUndefined();
  });
});
