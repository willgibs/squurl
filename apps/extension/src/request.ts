// Builds Core API requests from what the browser tells us about a right-click.
// Everything the page supplies (titles, URLs) is data: capped, stripped, never interpreted.
import type { AddUrlInput, ItemsAddParams, RequestEnvelope } from "@squurl/api/types";

/** Limits from the Core API contract (`HttpUrl` 4096, titles 500 code points). */
export const MAX_URL_LENGTH = 4096;
export const MAX_TITLE_CODE_POINTS = 500;

export type SaveKind = "image" | "link" | "page";

/** What a context-menu click gives us, narrowed to the fields we read. */
export interface ClickInfo {
  srcUrl?: string | undefined;
  linkUrl?: string | undefined;
  pageUrl?: string | undefined;
}

export type UrlProblem = "unsupported_url" | "url_too_long";

export type BuildResult =
  | { ok: true; request: RequestEnvelope<ItemsAddParams> }
  | { ok: false; reason: UrlProblem };

/** An http or https URL of at most 4096 characters, normalised by the URL parser. */
export function cleanUrl(raw: unknown): { url: string } | { error: UrlProblem } {
  if (typeof raw !== "string" || raw.length > MAX_URL_LENGTH * 3) {
    return { error: "unsupported_url" };
  }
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
  if (parsed.href.length > MAX_URL_LENGTH) return { error: "url_too_long" };
  return { url: parsed.href };
}

/** A page title as plain text: control characters removed, at most 500 code points. */
export function cleanTitle(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  // Control characters, line separators and bidi overrides become one space.
  const text = raw.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_C}]+/gu, " ").trim();
  if (text === "") return undefined;
  const points = Array.from(text);
  return points.length > MAX_TITLE_CODE_POINTS
    ? points.slice(0, MAX_TITLE_CODE_POINTS).join("")
    : text;
}

let counter = 0;
/** Unique per service-worker lifetime and unlikely to repeat across them; under 64 characters. */
export function nextRequestId(now: number = Date.now()): string {
  counter = (counter + 1) % 1_000_000;
  return `x-${now.toString(36)}-${counter.toString(36)}`;
}

/**
 * The `items.add` request for one save. Images and links are `url` inputs with the page they came
 * from as the source; a page saves its own address with its title. The extension sends no bytes
 * and fetches nothing itself.
 */
export function buildSave(
  kind: SaveKind,
  info: ClickInfo,
  tabTitle: unknown,
  id: string = nextRequestId(),
): BuildResult {
  const raw = kind === "image" ? info.srcUrl : kind === "link" ? info.linkUrl : info.pageUrl;
  const target = cleanUrl(raw);
  if ("error" in target) return { ok: false, reason: target.error };
  const title = cleanTitle(tabTitle);

  const input: AddUrlInput = { kind: "url", url: target.url };
  if (kind === "page") {
    if (title !== undefined) input.title = title;
  } else {
    // The page is context only: if its address is unusable the save goes ahead without it.
    const page = cleanUrl(info.pageUrl);
    if ("url" in page) {
      input.sourceUrl = page.url;
      if (title !== undefined) input.sourceTitle = title;
    }
  }
  return { ok: true, request: { v: 1, id, command: "items.add", params: { inputs: [input] } } };
}

export const STATUS_REQUEST = { host: "status" } as const;
