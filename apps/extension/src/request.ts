// Builds Core API requests from what the browser tells us about a right-click.
// Everything the page supplies (titles, URLs) is data: capped, stripped, never interpreted.
import type { AddDataInput, AddUrlInput, ItemsAddParams, RequestEnvelope } from "@squurl/api/types";
import { makerName } from "./maker-name.ts";

/** Limits from the Core API contract (`HttpUrl` 4096, titles 500 code points). */
export const MAX_URL_LENGTH = 4096;
export const MAX_TITLE_CODE_POINTS = 500;

/** What a save is of; `pictures` are those chosen in the wall, `capture` is a picture of what the tab shows and `whole` one of the page from
 * top to bottom (the popup's second and third rows). */
export type SaveKind = "image" | "video" | "link" | "page" | "capture" | "whole" | "pictures";

/** What a context-menu click gives us, narrowed to the fields we read. */
export interface ClickInfo {
  srcUrl?: string | undefined;
  linkUrl?: string | undefined;
  pageUrl?: string | undefined;
  /** Who made what is saved, where the page states it (maker.ts). */
  maker?: string | undefined;
}

/** `streams`: a video that has no file at its address, or no address. */
export type UrlProblem = "unsupported_url" | "url_too_long" | "streams";

export type BuildResult =
  | { ok: true; request: RequestEnvelope<ItemsAddParams> }
  | { ok: false; reason: UrlProblem };

/**
 * An http or https URL of at most 4096 characters, normalised by the URL parser. Any user name
 * or password in it is removed, so credentials a page put in an address never reach the library.
 */
export function cleanUrl(raw: unknown): { url: string } | { error: UrlProblem } {
  if (typeof raw !== "string") return { error: "unsupported_url" };
  // The parser only ever lengthens an address (percent-encoding), so a much longer one cannot fit.
  if (raw.length > MAX_URL_LENGTH * 3) return { error: "url_too_long" };
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { error: "unsupported_url" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { error: "unsupported_url" };
  }
  if (parsed.hostname === "") return { error: "unsupported_url" };
  parsed.username = "";
  parsed.password = "";
  if (parsed.href.length > MAX_URL_LENGTH) return { error: "url_too_long" };
  return { url: parsed.href };
}

/** What the address of a stream ends in: a playlist, or a manifest that names its pieces. */
const PLAYLIST = /\.(?:m3u8?|mpd|f4m|ism|isml)(?:\/manifest)?$/i;

/**
 * Whether a video plays from pieces a script or a playlist puts together, so that there is no file
 * to fetch: it has no address, one that means something only inside its page (`blob:`), or a
 * playlist's.
 */
export function onlyStreams(raw: unknown): boolean {
  if (typeof raw !== "string" || raw === "" || /^(?:blob|mediastream|mediasource):/i.test(raw)) {
    return true;
  }
  const target = cleanUrl(raw);
  return "url" in target && PLAYLIST.test(new URL(target.url).pathname);
}

/** A page title as plain text: control characters removed, at most 500 code points. */
export function cleanTitle(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  // Bound the work on a hostile title before any regex runs (500 code points fit in 1000 units).
  const head =
    raw.length > MAX_TITLE_CODE_POINTS * 4 ? raw.slice(0, MAX_TITLE_CODE_POINTS * 4) : raw;
  // Control characters, line separators, bidi controls and lone surrogates become one space.
  const text = head.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_C}\p{Cs}]+/gu, " ").trim();
  if (text === "") return undefined;
  const points = Array.from(text);
  return points.length > MAX_TITLE_CODE_POINTS
    ? points.slice(0, MAX_TITLE_CODE_POINTS).join("").trimEnd()
    : text;
}

let counter = 0;
/** Unique per service-worker lifetime and unlikely to repeat across them; under 64 characters. */
export function nextRequestId(now: number = Date.now()): string {
  counter = (counter + 1) % 1_000_000;
  return `x-${now.toString(36)}-${counter.toString(36)}`;
}

/**
 * An image or a video is a `url` input with `expect: "media"`: the app's core downloads it during the add
 * and stores the bytes, or fails the input (FETCH_FAILED) and saves nothing. The extension never
 * fetches image bytes itself, and never resends a failed image as a link.
 */
export function imageInput(url: string): AddUrlInput {
  return { kind: "url", url, expect: "media" };
}

/**
 * The `items.add` request for one save:
 * - image, video: the file's address, with the page as its source (address and title); a video that
 *   only streams is refused;
 * - link: the link's address, with no title (Chrome gives no link text, and the page's title
 *   would mislabel it), and the page it was found on as its source (address and title): since
 *   contract 0.5.0 a link item keeps its own address in `url` beside `sourceUrl`;
 * - page: the page's own address with its title, itself as the source, and `picture`, when there
 *   is one, as the picture of the page. An app older than contract 1.1.0 passes over it and saves
 *   the link.
 * Each but the link has its maker, where the page states one: of another page this one knows nothing.
 * The extension fetches nothing itself.
 */
export function buildSave(
  kind: SaveKind,
  info: ClickInfo,
  tabTitle: unknown,
  id: string = nextRequestId(),
  picture?: Picture,
): BuildResult {
  const media = kind === "image" || kind === "video";
  if (kind === "video" && onlyStreams(info.srcUrl)) return { ok: false, reason: "streams" };
  const target = cleanUrl(media ? info.srcUrl : kind === "link" ? info.linkUrl : info.pageUrl);
  if ("error" in target) return { ok: false, reason: target.error };
  const title = cleanTitle(tabTitle);

  const input: AddUrlInput = media ? imageInput(target.url) : { kind: "url", url: target.url };
  // A page is its own title. Images and links get none: Chrome gives no alt or link text.
  if (kind === "page" && title !== undefined) input.title = title;
  if (kind === "page" && picture !== undefined) input.picture = { base64: picture.base64 };
  const maker = kind === "link" || info.maker === undefined ? undefined : makerName([info.maker]);
  if (maker !== undefined) input.author = maker;
  // Every save keeps the page it came from as its source. The page is context only: if its
  // address is unusable the save goes ahead without a source.
  const page = cleanUrl(info.pageUrl);
  if (page && "url" in page) {
    input.sourceUrl = page.url;
    if (title !== undefined) input.sourceTitle = title;
  }
  return { ok: true, request: { v: 1, id, command: "items.add", params: { inputs: [input] } } };
}

/** One picture or video that was chosen in the wall. */
export interface Chosen {
  kind: "image" | "video";
  address: string;
  /** Who made it, where the page states it. */
  maker?: string;
}

/** The chosen pictures in a message or in storage; anything else in it is passed over. */
export function chosenFrom(raw: unknown): Chosen[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((one) => {
    const { kind, address, maker } = (one ?? {}) as Record<string, unknown>;
    const target = cleanUrl(address);
    const name = typeof maker === "string" ? makerName([maker]) : undefined;
    return (kind === "image" || kind === "video") && "url" in target
      ? [{ kind, address: target.url, ...(name !== undefined && { maker: name }) }]
      : [];
  });
}

/**
 * The `items.add` request for several pictures of one page: each as the menu's Save Image to Squurl
 * sends it, in their order.
 */
export function buildPictures(
  chosen: Chosen[],
  info: ClickInfo,
  tabTitle: unknown,
  id: string = nextRequestId(),
): BuildResult {
  const inputs: AddUrlInput[] = [];
  for (const { kind, address, maker } of chosen) {
    const one = buildSave(kind, { srcUrl: address, pageUrl: info.pageUrl, maker }, tabTitle, id);
    if (!one.ok) return one;
    inputs.push(...(one.request.params.inputs as AddUrlInput[]));
  }
  return { ok: true, request: { v: 1, id, command: "items.add", params: { inputs } } };
}

/** A picture of the visible tab, as bytes the browser gave (never fetched). */
export interface Picture {
  mime: "image/png" | "image/jpeg";
  base64: string;
}

/**
 * The `items.add` request for a capture: one `data` input with the picture's bytes, the tab's
 * title as its title, the moment of capture, and the page as its source. No file name. A page
 * that is not http or https is refused before any bytes are sent (the popup dims its rows).
 */
export function buildCapture(
  picture: Picture,
  info: ClickInfo,
  tabTitle: unknown,
  capturedAt: Date,
  id: string = nextRequestId(),
): BuildResult {
  const page = cleanUrl(info.pageUrl);
  if ("error" in page) return { ok: false, reason: page.error };
  const title = cleanTitle(tabTitle);
  const input: AddDataInput = { kind: "data", mime: picture.mime, base64: picture.base64 };
  if (title !== undefined) input.title = title;
  input.sourceUrl = page.url;
  if (title !== undefined) input.sourceTitle = title;
  input.capturedAt = capturedAt.toISOString();
  return { ok: true, request: { v: 1, id, command: "items.add", params: { inputs: [input] } } };
}

export const STATUS_REQUEST = { host: "status" } as const;
