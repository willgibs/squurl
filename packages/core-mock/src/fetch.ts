// The mock's url fetcher: a deterministic fake with no network. One reserved host serves fixtures
// and every other address is unreachable; the address rules are the real core's, so conformance
// pins the same outcomes on both (packages/api/README.md, "Fetching a url input").
import {
  type FetchFailureReason,
  URL_FETCH_MAX_BYTES,
  URL_FETCH_MAX_REDIRECTS,
  VISIT_PICTURE_MAX_BYTES,
  VISIT_PICTURE_MIN_SIDE,
} from "@squurl/api/limits";
import type { ApiError } from "@squurl/api/types";
import { base64Bytes, textBytes } from "./ids.ts";
import { probeLinkPicture } from "./media.ts";

/** The reserved test host (`.test` is reserved by RFC 6761, so it never resolves for real). */
export const FAKE_FETCH_HOST = "media.squurl.test";

/** A 4x2 PNG, the same bytes the scenarios add as data. */
export const FAKE_PNG = base64Bytes(
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4YaMBRwzIHAB++glhzkZgJwAAAABJRU5ErkJggg==",
);

/** A 240x126 PNG of one color: the picture the fixture pages offer for sharing. */
export const FAKE_COVER = base64Bytes(
  "iVBORw0KGgoAAAANSUhEUgAAAPAAAAB+CAIAAACVjQttAAABBklEQVR42u3SQQ0AAAjEsBOENqxgGRO8SJMqWJbqgTciAYYGQ4OhwdAYGgwNhgZDg6ExNBgaDA2GBkNjaDA0GBoMDYbG0GBoMDQYGgyNocHQYGgwNBgaQ4OhwdBgaDA0hgZDg6HB0BgaDA2GBkODoTE0GBoMDYYGQ2NoMDQYGgwNhsbQYGgwNBgaDI2hwdBgaDA0GBpDg6HB0GBoMDSGBkODocHQYGgMDYYGQ4OhMTQYGgwNhgZDY2gwNBgaDA2GxtBgaDA0GBoMjaHB0GBoMDQYGkODocHQYGgwNIYGQ4OhwdBgaAwNhgZDg6ExtAoYGgwNhgZDY2gwNBgaDA2GxtBgaDA03Fu97RMo47q7+wAAAABJRU5ErkJggg==",
);

export type FetchResult =
  | { ok: true; bytes: Uint8Array; mime: string; finalUrl: URL }
  | { ok: false; error: ApiError };

type Served =
  | { status: number; location?: string; body?: Uint8Array; bodySize?: number; connected?: string }
  | "timeout";

/** A page of the reserved host, with what its head says. */
const page = (...head: string[]): Served => ({
  status: 200,
  body: textBytes(`<!doctype html><html><head>${head.join("")}</head><body>A page</body></html>`),
});
const offers = (address: string) => `<meta property="og:image" content="${address}">`;

function serve(path: string): Served {
  const redirect = /^\/redirect\/([0-9]+)$/.exec(path);
  if (redirect) {
    const n = Number(redirect[1]);
    return { status: 302, location: n <= 1 ? "/image.png" : `/redirect/${n - 1}` };
  }
  const status = /^\/status\/([0-9]{3})$/.exec(path);
  if (status) return { status: Number(status[1]), body: textBytes("status") };
  switch (path) {
    case "/image.png":
      return { status: 200, body: FAKE_PNG };
    case "/page.html":
      return { status: 200, body: textBytes("<!doctype html><title>Not media</title>") };
    case "/cover.png":
      return { status: 200, body: FAKE_COVER };
    case "/shared":
      return page(
        "<title>A page | Its site</title>",
        '<meta property="og:title" content="Type &amp; margins">',
        offers("/cover.png"),
      );
    case "/titled":
      return page("<title> A page without\n a picture </title>");
    case "/bare":
      return page();
    case "/icon":
      return page(offers("/image.png"));
    case "/lost-picture":
      return page(offers("/status/404"));
    case "/local-picture":
      return page(offers("https://10.0.0.1/image.png"));
    case "/redirect-to-sign-in":
      return { status: 302, location: "/account/sign-in?next=%2F" };
    case "/account/sign-in":
      return page("<title>Sign in</title>", offers("/cover.png"));
    case "/redirect-to-page-over-http":
      return { status: 302, location: "http://media.squurl.test/shared" };
    case "/huge":
      return { status: 200, bodySize: URL_FETCH_MAX_BYTES + 1 };
    case "/redirect-to-private":
      return { status: 302, location: "https://10.0.0.1/image.png" };
    case "/redirect-to-ftp":
      return { status: 302, location: "ftp://media.squurl.test/image.png" };
    case "/redirect-to-http":
      return { status: 302, location: "http://media.squurl.test/image.png" };
    case "/empty":
      return { status: 200, body: new Uint8Array() };
    case "/rebind":
      return { status: 200, body: FAKE_PNG, connected: "127.0.0.1" };
    case "/slow":
      return "timeout";
    default:
      return { status: 404, body: textBytes("not found") };
  }
}

const MESSAGES: Record<FetchFailureReason, string> = {
  blocked_address: "that address is not allowed",
  unreachable: "the address could not be reached",
  timed_out: "the download took too long",
  http_status: "the server did not return the file",
  too_large: "the file is larger than the download limit",
  not_media: "the address is not an image or video",
  too_many_redirects: "the address redirected too many times",
};

/** The outcome error. `final`: the address was upgraded from http, so it is never retryable. */
export function fetchFailure(reason: FetchFailureReason, status?: number, final = false): ApiError {
  const retryable =
    !final &&
    (reason === "unreachable" ||
      reason === "timed_out" ||
      (status !== undefined && (status === 408 || status === 429 || status >= 500)));
  return {
    code: "FETCH_FAILED",
    message: status !== undefined ? `${MESSAGES[reason]} (HTTP ${status})` : MESSAGES[reason],
    ...(retryable ? { retryable: true } : {}),
    details: status !== undefined ? { reason, status } : { reason },
  };
}

/** The MIME type the bytes show they are, when they are an image or video the core ingests. */
export function sniffMedia(bytes: Uint8Array): string | undefined {
  const at = (i: number) => bytes[i] ?? -1;
  const ascii = (i: number, s: string) => [...s].every((c, k) => at(i + k) === c.charCodeAt(0));
  if (at(0) === 0x89 && ascii(1, "PNG")) return "image/png";
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (ascii(0, "GIF8")) return "image/gif";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  if (ascii(4, "ftyp")) return ascii(8, "qt  ") ? "video/quicktime" : "video/mp4";
  return undefined;
}

type Fetched =
  | { ok: true; bytes: Uint8Array; mime: string; finalUrl: URL }
  | { ok: false; reason: FetchFailureReason; status?: number };

/**
 * Downloads `address` from the fixtures. `guarded`: apply the address rules (every kind but app).
 * Plain http is never requested: http on the default port is fetched over https and its failure
 * is never retryable; other http addresses and redirects to http are refused.
 */
export function fakeFetch(address: string, guarded: boolean): FetchResult {
  const given = new URL(address);
  const upgraded = given.protocol === "http:";
  const result = follow(given, guarded);
  if (result.ok) return result;
  return { ok: false, error: fetchFailure(result.reason, result.status, upgraded) };
}

function follow(given: URL, guarded: boolean): Fetched {
  const got = get(given, { guarded, secured: false, most: URL_FETCH_MAX_BYTES });
  if (!got.ok) return got;
  const mime = sniffMedia(got.bytes);
  return mime ? { ...got, mime } : { ok: false, reason: "not_media" };
}

type Got =
  | { ok: true; bytes: Uint8Array; finalUrl: URL }
  | { ok: false; reason: FetchFailureReason; status?: number };

/** An http address on its own port over https, any other http address not at all. */
function secure(url: URL): URL | undefined {
  if (url.protocol !== "http:") return url;
  if (url.port !== "") return undefined;
  const over = new URL(url);
  over.protocol = "https:";
  return over;
}

/** `secured`: a redirect to http is followed over https too, where a download refuses it. */
function get(given: URL, o: { guarded: boolean; secured: boolean; most: number }): Got {
  const { guarded } = o;
  const first = secure(given);
  if (!first) return { ok: false, reason: "blocked_address" };
  let url = first;
  let redirects = 0;
  for (;;) {
    const refused = refusedUrl(url, guarded);
    if (refused) return { ok: false, reason: refused };
    if (url.hostname !== FAKE_FETCH_HOST) return { ok: false, reason: "unreachable" };
    const served = serve(url.pathname);
    if (served === "timeout") return { ok: false, reason: "timed_out" };
    // A response from a refused address is never used: nothing else about it is reported.
    if (guarded && served.connected && isRefusedHost(served.connected)) {
      return { ok: false, reason: "blocked_address" };
    }
    if (served.status >= 300 && served.status < 400 && served.location !== undefined) {
      redirects++;
      if (redirects > URL_FETCH_MAX_REDIRECTS) return { ok: false, reason: "too_many_redirects" };
      const to = new URL(served.location, url);
      const next = o.secured ? secure(to) : to;
      if (next?.protocol !== "https:") return { ok: false, reason: "blocked_address" };
      url = next;
      continue;
    }
    if (served.status < 200 || served.status > 299) {
      return { ok: false, reason: "http_status", status: served.status };
    }
    if ((served.bodySize ?? served.body?.length ?? 0) > o.most) {
      return { ok: false, reason: "too_large" };
    }
    return { ok: true, bytes: served.body ?? new Uint8Array(), finalUrl: url };
  }
}

/** What a visit to a link's page brought: the picture the page offers, and its title. */
export type Visited =
  | { page: "failed"; error: ApiError }
  | {
      page: "read";
      title?: string;
      picture: { bytes: Uint8Array } | "none" | { error: ApiError };
    };

/**
 * Visits the page at `address` from the fixtures (packages/api/README.md, "The picture of a
 * link"). The address rules hold for every client, and http is asked for over https throughout.
 */
export function fakeVisit(address: string): Visited {
  const given = new URL(address);
  const ask = (url: URL, most: number) => get(url, { guarded: true, secured: true, most });
  const why = (got: Extract<Got, { ok: false }>, url: URL) =>
    fetchFailure(got.reason, got.status, url.protocol === "http:");
  const got = ask(given, URL_FETCH_MAX_BYTES);
  if (!got.ok) return { page: "failed", error: why(got, given) };
  // A link that is itself a picture is its own.
  if (sniffMedia(got.bytes)) return { page: "read", picture: usable(got.bytes) };
  const head = headOf(new TextDecoder().decode(got.bytes));
  const own = !isElsewhere(given, got.finalUrl) && head.title ? { title: head.title } : {};
  if (!head.picture) return { page: "read", ...own, picture: "none" };
  let at: URL;
  try {
    at = new URL(head.picture, got.finalUrl);
  } catch {
    return { page: "read", ...own, picture: "none" };
  }
  const picture = ask(at, VISIT_PICTURE_MAX_BYTES);
  if (!picture.ok) return { page: "read", ...own, picture: { error: why(picture, at) } };
  return { page: "read", ...own, picture: usable(picture.bytes) };
}

/** The bytes as a link's picture, or that they are none: another kind of file, or an icon. */
function usable(bytes: Uint8Array): { bytes: Uint8Array } | { error: ApiError } {
  const facts = probeLinkPicture(bytes);
  return facts && Math.max(facts.width, facts.height) >= VISIT_PICTURE_MIN_SIDE
    ? { bytes }
    : { error: fetchFailure("not_media") };
}

/** A visit that ended somewhere else, or at a form to sign in, has read another page's title. */
function isElsewhere(given: URL, final: URL): boolean {
  const site = (url: URL) => url.hostname.replace(/^www\./, "");
  const asked = secure(given) ?? given;
  if (asked.host === final.host && asked.pathname === final.pathname) return false;
  const signsIn = final.pathname
    .toLowerCase()
    .split("/")
    .some((part) => /^(login|signin|sso)(\.\w+)?$/.test(part.replace(/[-_]/g, "")));
  return site(asked) !== site(final) || signsIn;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** What a fixture page's head offers: enough for the pages above, no reader of real ones. */
function headOf(html: string): { title?: string; picture?: string } {
  const head = html.split("</head>")[0] ?? "";
  const text = (s: string | undefined) =>
    s
      ?.replace(/&(\w+);/g, (whole, name: string) => ENTITIES[name] ?? whole)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500) || undefined;
  const meta = (name: string) =>
    text(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`).exec(head)?.[1]);
  const title = meta("og:title") ?? text(/<title>([^<]*)<\/title>/.exec(head)?.[1]);
  const picture = meta("og:image") ?? meta("twitter:image");
  return { ...(title ? { title } : {}), ...(picture ? { picture } : {}) };
}

/** Why an address is refused before connecting, or undefined. */
function refusedUrl(url: URL, guarded: boolean): FetchFailureReason | undefined {
  if (url.protocol !== "https:") return "blocked_address";
  if (url.username || url.password) return "blocked_address";
  if (guarded && isRefusedHost(url.hostname)) return "blocked_address";
  return undefined;
}

/**
 * Loopback, link-local, private, unique-local, shared (CGNAT), multicast, broadcast, reserved and
 * unspecified addresses, `localhost` and `.local` names. WHATWG URL parsing has already turned
 * decimal, hex and octal IPv4 forms into dotted decimal.
 */
export function isRefusedHost(host: string): boolean {
  let h = host.toLowerCase();
  if (h.startsWith("[") && h.endsWith("]")) h = h.slice(1, -1);
  while (h.endsWith(".")) h = h.slice(0, -1);
  if (h === "localhost" || h.endsWith(".localhost") || h === "local" || h.endsWith(".local")) {
    return true;
  }
  const v4 = parseIPv4(h);
  if (v4) return isRefusedIPv4(v4);
  if (h.includes(":")) {
    const v6 = parseIPv6(h);
    return v6 ? isRefusedIPv6(v6) : true;
  }
  return false;
}

function parseIPv4(h: string): number[] | undefined {
  const parts = h.split(".");
  if (parts.length !== 4) return undefined;
  const out = parts.map((p) => (/^[0-9]{1,3}$/.test(p) ? Number(p) : Number.NaN));
  return out.every((n) => n >= 0 && n <= 255) ? out : undefined;
}

function isRefusedIPv4([a, b, c]: number[]): boolean {
  if (a === undefined || b === undefined || c === undefined) return true;
  return (
    a === 0 || // "this network", unspecified
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // shared address space (CGNAT)
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    a >= 224 // multicast, reserved, broadcast
  );
}

/** Eight 16-bit groups, or undefined when the text is not an IPv6 address. */
function parseIPv6(text: string): number[] | undefined {
  let h = text.split("%")[0] ?? "";
  // A trailing dotted quad (::ffff:127.0.0.1) becomes its two hex groups.
  const last = h.lastIndexOf(":");
  if (h.slice(last + 1).includes(".")) {
    const v4 = parseIPv4(h.slice(last + 1));
    if (!v4) return undefined;
    const [a = 0, b = 0, c = 0, d = 0] = v4;
    h = `${h.slice(0, last + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = h.split("::");
  if (halves.length > 2) return undefined;
  const groups = (s: string) => (s === "" ? [] : s.split(":"));
  const head = groups(halves[0] ?? "");
  const rest = halves.length === 2 ? groups(halves[1] ?? "") : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return undefined;
  const all = [...head, ...Array<string>(fill).fill("0"), ...rest];
  const out = all.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? Number.parseInt(g, 16) : Number.NaN));
  return out.length === 8 && out.every((n) => !Number.isNaN(n)) ? out : undefined;
}

function isRefusedIPv6(g: number[]): boolean {
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
  const v4 = [g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff];
  const zeroHead = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0;
  if (zeroHead && g4 === 0 && g5 === 0) return true; // ::, ::1 and IPv4-compatible (deprecated)
  if (zeroHead && g4 === 0 && g5 === 0xffff) return isRefusedIPv4(v4); // mapped
  if (zeroHead && g4 === 0xffff && g5 === 0) return isRefusedIPv4(v4); // translated
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isRefusedIPv4(v4); // NAT64
  }
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 1) return true; // local-use NAT64
  if (g0 === 0x100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // discard-only
  if (g0 === 0x2002) return isRefusedIPv4([g1 >> 8, g1 & 0xff, g2 >> 8, g2 & 0xff]); // 6to4
  if (g0 === 0x2001 && g1 === 0) return true; // Teredo
  // Only 2000::/3 is global unicast: unique local, link-local, site-local, multicast and the
  // rest of the reserved space fall outside it.
  return (g0 & 0xe000) !== 0x2000;
}
