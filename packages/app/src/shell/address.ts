// A link's address, for display only (round 9, option A). Addresses are untrusted text: a page,
// an agent or an import chose them. What is opened or copied is always the address exactly as
// stored, never what is shown here.
import type { Item } from "@squurl/api/types";
import { cleanUntrustedText } from "@squurl/ui";
import { connectedHost } from "../host.ts";

/** Characters, as the person sees them, that fit about two lines of the Inspector's address. */
export const ADDRESS_MAX = 80;

const NO_CAP = Number.MAX_SAFE_INTEGER;
const HTTP = /^https?:\/\/[^/?#]/i;

/**
 * The one check before anything is opened: the address as stored if it is http or https, else
 * undefined. The contract already refuses other schemes; this is the belt to its braces.
 */
export function httpAddress(url: string | undefined): string | undefined {
  if (!url || !HTTP.test(url)) return undefined;
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:" ? url : undefined;
  } catch {
    return undefined;
  }
}

/** Link and post items: their own address, if they have one (records before 0.5.0 may not). */
export function linkAddress(item: Item | null | undefined): string | undefined {
  if (!item || (item.kind !== "url" && item.kind !== "post")) return undefined;
  return item.url || undefined;
}

// Two addresses name the same page when they parse to the same href without the `#` part
// (URL parsing folds the scheme and host case, the default port and an empty path).
function samePage(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    x.hash = "";
    y.hash = "";
    return x.href === y.href;
  } catch {
    return a === b;
  }
}

/**
 * The page a link was found on, only when it differs from the link's own address. A link saved
 * on its own has `sourceUrl` equal to `url`, so it never has one.
 */
export function foundOnPage(item: Item | null | undefined): string | undefined {
  const url = linkAddress(item);
  const page = item?.sourceUrl;
  if (!url || !page || samePage(url, page)) return undefined;
  return page;
}

function graphemes(text: string): string[] {
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (!Segmenter) return Array.from(text);
  return Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => {
    return s.segment;
  });
}

const length = (text: string) => graphemes(text).length;

/** Keeps the start and the end of `text`, with "…" between, in `max` characters. */
export function middle(text: string, max: number): string {
  const chars = graphemes(text);
  if (chars.length <= max) return text;
  const keep = Math.max(2, max - 1);
  const head = Math.ceil(keep / 2);
  return `${chars.slice(0, head).join("")}…${chars.slice(chars.length - (keep - head)).join("")}`;
}

// UTF-8 sequence length from its first byte; 0 for a byte that cannot start one.
const seqLength = (b: number) =>
  b < 0x80
    ? 1
    : b >= 0xc2 && b < 0xe0
      ? 2
      : b >= 0xe0 && b < 0xf0
        ? 3
        : b >= 0xf0 && b < 0xf5
          ? 4
          : 0;

/**
 * %-codes as letters, the way `decodeURI` does (reserved characters and `%25` stay coded); a
 * malformed code stays as it is, and the rest of the text still decodes.
 */
export function decodeCodes(text: string): string {
  return text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    const codes = run.match(/%[0-9A-Fa-f]{2}/g) ?? [];
    let out = "";
    let i = 0;
    while (i < codes.length) {
      const code = codes[i] ?? "";
      const n = seqLength(Number.parseInt(code.slice(1), 16));
      let decoded: string | undefined;
      if (n > 0 && i + n <= codes.length && code.toUpperCase() !== "%25") {
        try {
          decoded = decodeURI(codes.slice(i, i + n).join(""));
        } catch {
          decoded = undefined;
        }
      }
      out += decoded ?? code;
      i += decoded === undefined ? 1 : n;
    }
    return out;
  });
}

const bytes = new TextEncoder();

/** Every character outside printable ASCII as its %-codes (a lone surrogate as U+FFFD's). */
function encodeOdd(text: string): string {
  return text.replace(/[^\x21-\x7e]/gu, (ch) =>
    Array.from(bytes.encode(ch), (b) => `%${b.toString(16).toUpperCase().padStart(2, "0")}`).join(
      "",
    ),
  );
}

// A path segment with its %-codes as letters, unless cleaning would remove or change anything in
// it: then the segment is shown with every character beyond printable ASCII as its %-code, so
// nothing hidden (a direction override, a zero-width character, a control) is decoded into view
// or silently dropped.
function segment(raw: string): string {
  const decoded = decodeCodes(raw);
  if (cleanUntrustedText(decoded, NO_CAP) === decoded) return decoded;
  return encodeOdd(raw);
}

/** The host and port as the URL parser gives them (punycode, lower case), else from the text. */
function hostOf(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.host) return parsed.host;
  } catch {
    // Not an address the parser takes: read the authority from the text.
  }
  const authority = /^[a-z][a-z0-9+.-]*:\/\/([^/?#\\]*)/i.exec(url)?.[1] ?? url;
  return authority.slice(authority.lastIndexOf("@") + 1);
}

/**
 * The site of an address in the form the URL parser gives it: the host and port after any user
 * part, without a leading www. A host with letters outside ASCII shows as punycode (never decoded
 * from it), so a look-alike host never reads as the real one. Past `max` characters its middle
 * becomes "…", so its end (the part that says whose site it is) always shows.
 */
export function siteOf(url: string, max = ADDRESS_MAX): string {
  const host = hostOf(url);
  const site = cleanUntrustedText(/^www\.[^.:]/i.test(host) ? host.slice(4) : host, NO_CAP);
  return middle(site, max);
}

/**
 * An address shortened for display, as its parts: the site, then each path segment (the cut
 * middle of the path as one "…" part). No scheme, no leading www., no query and no `#` part,
 * %-codes as letters. Past `max` characters the middle of the path becomes "…", keeping the
 * whole site and the last segment (cut in its middle if it alone is too long). The site is never
 * cut to make room for the path.
 */
export function addressParts(url: string, max = ADDRESS_MAX): string[] {
  const site = siteOf(url, max);
  const rest = /^[a-z][a-z0-9+.-]*:\/\/[^/?#\\]*(.*)$/is.exec(url)?.[1] ?? "";
  const path = rest.split(/[?#]/, 1)[0] ?? "";
  const parts = path === "/" ? [] : path.split(/[/\\]/).slice(1).map(segment);
  if (length([site, ...parts].join("/")) <= max) return [site, ...parts];
  const last = [...parts].reverse().find((p) => p !== "") ?? "";
  const lead = parts.length > 1 ? [site, "…"] : [site];
  const room = max - length(lead.join("/")) - 1;
  return [...lead, middle(last, Math.max(8, room))];
}

/** The address shortened for display, as one string (see `addressParts`). */
export function shortAddress(url: string, max = ADDRESS_MAX): string {
  return addressParts(url, max).join("/");
}

/** Whether the host opens addresses itself (the Mac app), so a link's own click must not. */
export function hostOpensAddresses(): boolean {
  return connectedHost()?.host.openExternal !== undefined;
}

/**
 * Opens an http or https address in the person's browser: through the host where it has a
 * command for it (the Mac app; a refusal shows "Could not open the link."), else as a click on a
 * `target="_blank"` link, which a browser opens in a new tab. Anything else is refused. Returns
 * whether it asked.
 */
export function openAddress(url: string | undefined): boolean {
  const href = httpAddress(url);
  if (!href) return false;
  const connected = connectedHost();
  const open = connected?.host.openExternal;
  if (connected && open) {
    open(href).catch(() => connected.failed("Could not open the link."));
    return true;
  }
  const a = document.createElement("a");
  a.href = href;
  a.target = "_blank";
  a.rel = "noreferrer"; // the same rel as the Inspector's links
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  return true;
}
