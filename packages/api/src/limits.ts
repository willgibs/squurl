// Limits every transport shares, without Zod, so clients can check them without loading the
// schemas (`@squurl/api/limits`). Re-exported from the package root as well.
import type { ApiError } from "../generated/types.gen.ts";

/**
 * The largest encoded request envelope (UTF-8 JSON) any transport carries: 32 MiB. A larger
 * request fails with INVALID and one issue at `$`. Send bulk byte adds in several calls.
 */
export const MAX_REQUEST_BYTES = 32 * 1024 * 1024;

/**
 * The deepest a request envelope may nest arrays and objects, its own object counting as 1: 64.
 * A deeper request fails with INVALID, one issue at `$` and `details.reason: "too_deep"`, before
 * anything parses it further. Why 64:
 *
 * - The deepest request any command accepts is 5 levels (`sync.upsert`: envelope, params, records,
 *   a record, its input), and so is the deepest request in the conformance scenarios.
 * - The Inbox refuses an entry nested more than 32 deep, so every entry it accepts still imports.
 * - It stays well below where a recursive parser runs out of a 512 KiB thread stack (Swift's
 *   decoder into free JSON at about 150 levels in a debug build, JSONSerialization at about 460),
 *   so no core needs a bigger stack and no free-JSON field can be nested deep enough to hurt.
 */
export const MAX_JSON_DEPTH = 64;

/**
 * Whether a parsed JSON value nests arrays and objects more than `limit` deep. Iterative, so it
 * answers for any depth, and it stops at the first level past the limit.
 */
export function nestedDeeperThan(value: unknown, limit: number = MAX_JSON_DEPTH): boolean {
  const stack: Array<[unknown, number]> = [[value, 0]];
  while (stack.length > 0) {
    const [v, depth] = stack.pop() as [unknown, number];
    if (v === null || typeof v !== "object") continue;
    if (depth >= limit) return true;
    for (const child of Object.values(v)) {
      if (child !== null && typeof child === "object") stack.push([child, depth + 1]);
    }
  }
  return false;
}

/** The INVALID error for a request envelope nested deeper than MAX_JSON_DEPTH, or null. */
export function requestTooDeep(request: unknown): ApiError | null {
  if (!nestedDeeperThan(request, MAX_JSON_DEPTH)) return null;
  const message = `the request nests arrays and objects more than ${MAX_JSON_DEPTH} deep`;
  return {
    code: "INVALID",
    message,
    issues: [{ path: "$", message }],
    details: { reason: "too_deep" },
  };
}

/** Half of a surrogate pair: with the `u` flag a whole pair is one code point, and no match. */
const HALF_PAIR = /\p{Surrogate}/u;

/**
 * The INVALID error for a request holding a text, or a member name, with half of a surrogate pair
 * (an emoji cut in two), or null. JSON can carry one as an escape, but it is no Unicode text, and a
 * core whose strings are Unicode cannot read the request at all. Iterative, as `nestedDeeperThan`.
 */
export function requestUnreadable(request: unknown): ApiError | null {
  const stack: unknown[] = [request];
  while (stack.length > 0) {
    const v = stack.pop();
    if (typeof v === "string" && HALF_PAIR.test(v)) {
      return {
        code: "INVALID",
        message: "the request cannot be read as a JSON object",
        issues: [{ path: "$", message: "expected an object" }],
      };
    }
    if (v === null || typeof v !== "object") continue;
    if (!Array.isArray(v)) for (const key of Object.keys(v)) stack.push(key);
    for (const child of Object.values(v)) stack.push(child);
  }
  return null;
}

/**
 * A `url` input with `expect: "media"` is downloaded during `items.add`. These bound one
 * download (packages/api/README.md, "Fetching a url input"):
 *
 * - 64 MiB of body: twice the request limit, so a capture the extension could not send as
 *   bytes still fits, and large enough for a short screen recording or a 100-megapixel JPEG.
 *   Counted while reading; a Content-Length is never trusted.
 * - 30 seconds from the first byte sent to the last byte stored, redirects included: 64 MiB
 *   at about 20 Mbit/s, and short enough that a stalled server cannot hold a command open.
 * - 5 redirects: what browsers' image loaders meet in practice (http to https, a CDN hop, a
 *   signed-URL hop) with room to spare; the sixth fails.
 */
export const URL_FETCH_MAX_BYTES = 64 * 1024 * 1024;
export const URL_FETCH_TIMEOUT_MS = 30_000;
export const URL_FETCH_MAX_REDIRECTS = 5;

/**
 * `details.reason` of a FETCH_FAILED outcome. `http_status` also carries `details.status`.
 * No reason carries a response body, a header or the address that was connected to.
 */
export const FETCH_FAILURE_REASONS = [
  "blocked_address",
  "unreachable",
  "timed_out",
  "http_status",
  "too_large",
  "not_media",
  "too_many_redirects",
] as const;
export type FetchFailureReason = (typeof FETCH_FAILURE_REASONS)[number];

/**
 * One visit to the page of a saved link for its picture, `items.fetchPicture`
 * (packages/api/README.md, "The picture of a link"):
 *
 * - 1 MiB of the page: its head is what is read, and some carry their styles before it says
 *   anything. Reading ends with the head, wherever that is.
 * - 10 MiB of the picture, for a photograph a portfolio names whole.
 * - 20 seconds for the page and the picture together, redirects included.
 * - Four visits at once in one library, and one at a time to a host.
 * - Under 200 pixels on its longer side a picture is an icon, and not used.
 */
export const VISIT_PAGE_MAX_BYTES = 1024 * 1024;
export const VISIT_PICTURE_MAX_BYTES = 10 * 1024 * 1024;
export const VISIT_TIMEOUT_MS = 20_000;
export const VISITS_AT_ONCE = 4;
export const VISIT_PICTURE_MIN_SIDE = 200;

/** UTF-8 length of a string, without encoding it. */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      n += 4; // a surrogate pair is one 4-byte code point
      i++;
    } else n += 3;
  }
  return n;
}

/** The INVALID error for a request envelope (already encoded as JSON) over the limit, or null. */
export function requestTooLarge(json: string): ApiError | null {
  // Each UTF-16 unit is at most 3 bytes, so short strings need no counting.
  if (json.length * 3 <= MAX_REQUEST_BYTES) return null;
  return requestOfBytesTooLarge(utf8Length(json));
}

/**
 * The same for a request that has not been encoded, counted without recursion, so a value
 * nested thousands deep (which `JSON.stringify` cannot encode) is still measured: the size is
 * checked before the depth on every core, so a request over both is refused for its size.
 */
export function requestValueTooLarge(request: unknown): ApiError | null {
  return requestOfBytesTooLarge(encodedLength(request));
}

/** The UTF-8 length of `JSON.stringify(value)`, without recursion and without building it. */
export function encodedLength(value: unknown): number {
  const skipped = (v: unknown) =>
    v === undefined || typeof v === "function" || typeof v === "symbol";
  let n = 0;
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const v = stack.pop();
    if (
      v === null ||
      typeof v !== "object" ||
      typeof (v as { toJSON?: unknown }).toJSON === "function"
    ) {
      n += utf8Length(JSON.stringify(v) ?? "");
    } else if (Array.isArray(v)) {
      n += 2 + Math.max(0, v.length - 1);
      for (const child of v) stack.push(skipped(child) ? null : child);
    } else {
      const members = Object.entries(v).filter(([, child]) => !skipped(child));
      n += 2 + Math.max(0, members.length - 1);
      for (const [key, child] of members) {
        n += utf8Length(JSON.stringify(key)) + 1;
        stack.push(child);
      }
    }
  }
  return n;
}

function requestOfBytesTooLarge(bytes: number): ApiError | null {
  if (bytes <= MAX_REQUEST_BYTES) return null;
  const message = `the request is ${bytes} bytes; the limit is ${MAX_REQUEST_BYTES} (send bulk adds in several calls)`;
  return { code: "INVALID", message, issues: [{ path: "$", message }] };
}

/** The most text `items.imageText` returns for one item, in code points (cut at a line end). */
export const IMAGE_TEXT_MAX = 20_000;

/** The most pages of a PDF the core knows of: a longer one is taken as its first 10,000. */
export const PDF_PAGES_MAX = 10_000;
/** The most text kept of one PDF, in code points: whole pages from the first, then no more. */
export const PDF_TEXT_MAX = 1_000_000;
/** The most text kept of one page, in code points (cut at a line end). */
export const PAGE_TEXT_MAX = 20_000;
/** The most pages `items.pageText` takes in one call. */
export const PAGE_TEXT_PAGES_MAX = 20;
/** The most runs of page sizes in one answer of `items.pages`. */
export const PAGE_SIZES_MAX = 1000;

/** The most details on one item. */
export const DETAILS_MAX = 50;
/** The most characters (code points) in the words of one detail. */
export const DETAIL_WORDS_MAX = 2000;
/** The most in the words of all the details of one item together: as many as a note holds. */
export const DETAILS_WORDS_MAX = 20_000;

/** The most characters (code points) in one description. */
export const DESCRIPTION_MAX = 300;
/** The most descriptions one `descriptions.write` takes: as many as a contact sheet shows items. */
export const DESCRIPTIONS_MAX = 50;
/** The most descriptions one `descriptions.removeAll` removes, so that no other write waits long. */
export const DESCRIPTIONS_REMOVE_MAX = 1000;

/** The most ids the window says are selected, or not selected, one by one (`view.set`). */
export const VIEW_SELECTED_MAX = 50_000;
/** Selected things `view.get` returns when no limit is given, and the most it returns. */
export const VIEW_GET_DEFAULT = 100;
export const VIEW_GET_MAX = 500;

/** How many of a client's latest saves `items.amendSave` still changes. */
export const SAVES_REMEMBERED_MAX = 1000;

/**
 * A run of screenshots (`items.runs`): the most seconds between one and the next, and the most items
 * in all the runs of one answer.
 */
export const RUN_GAP_SECONDS = 300;
export const RUN_ITEMS_MAX = 20_000;
/**
 * What a screenshot is called, before the date in its file name: by macOS in each of its languages, now
 * and in earlier versions, by the simulators and by CleanShot. In lower case, without soft hyphens. A
 * name that has none of these is no screenshot's, however like one it looks: phones and messengers
 * put a date and a time in the names of photos too.
 */
export const SCREENSHOT_NAMES = [
  "screenshot",
  "screen shot",
  "cleanshot",
  "bildschirmfoto",
  "captura de ecrã",
  "captura de pantalla",
  "captura de tela",
  "captură de ecran",
  "capture d’écran",
  "ekran resmi",
  "képernyőfotó",
  "näyttökuva",
  "posnetek zaslona",
  "schermafbeelding",
  "schermata",
  "skärmavbild",
  "skjermbilde",
  "skærmbillede",
  "slika zaslona",
  "snímek obrazovky",
  "snímka obrazovky",
  "tangkapan layar",
  "tangkapan skrin",
  "zrzut ekranu",
  "ảnh màn hình",
  "στιγμιότυπο οθόνης",
  "знімок екрана",
  "снимок экрана",
  "צילום מסך",
  "لقطة الشاشة",
  "स्क्रीनशॉट",
  "ภาพถ่ายหน้าจอ",
  "スクリーンショット",
  "屏幕快照",
  "截屏",
  "截圖",
  "스크린샷",
] as const;

/** Rows `items.similar` returns when no limit is given, and the most it returns. */
export const SIMILAR_LIMIT_DEFAULT = 50;
export const SIMILAR_LIMIT_MAX = 200;
/** The longest side of the small copy `items.likePicture` answers of a picture it was given, in px. */
export const LIKE_PREVIEW_SIDE = 192;
/** The largest file `items.likePicture` reads, in bytes: it is held whole while it is. */
export const LIKE_FILE_MAX_BYTES = 256 * 1024 * 1024;
/** The longest `look` of a picture, as base64. */
export const LIKE_LOOK_MAX = 8_000;

/**
 * Pictures of a color (`ItemFilter.color`): a palette entry counts when it covers at least this
 * many thousandths of the picture, and matches when its CIEDE2000 distance from the picked color,
 * rounded to one decimal, is at most COLOR_MATCH_DISTANCE. A palette's vivid color counts whatever it
 * covers. See the API README, "Pictures of a color" and "The vivid color".
 */
export const COLOR_MATCH_MIN_SHARE = 50;
export const COLOR_MATCH_DISTANCE = 14.4;

/**
 * What comes closest (`items.query` with `closest`), when no item has every word: the most items
 * listed, and how many with at least half of the words are enough not to go on with fewer of them.
 * See the API README, "What comes closest".
 */
export const CLOSEST_MAX = 60;
export const CLOSEST_ENOUGH = 12;
/** The most colors `library.colors` returns. */
export const LIBRARY_COLORS_MAX = 12;

/** The items on one contact sheet (`items.sheet`) when no limit is given, and the most on one. */
export const SHEET_ITEMS_MAX = 50;
/** The longest side of a contact sheet, in pixels, when none is given: as large as agents are sent. */
export const SHEET_SIDE_DEFAULT = 1568;
export const SHEET_SIDE_MIN = 256;
export const SHEET_SIDE_MAX = 4096;
/** The longest name in a contact sheet's list: enough to know an item by. */
export const SHEET_NAME_MAX = 200;

/**
 * Days an item stays in the trash before the core deletes it forever. Fixed: there is no setting.
 * A client works out the days left from `trashedAt` and this number; it never types 30 itself.
 */
export const TRASH_DAYS_BEFORE_DELETION = 30;

/**
 * Days the activity log keeps an activity (and the change feed a deletion's marker). Older ones
 * are removed when the library opens and once a day while it is open.
 */
export const ACTIVITY_KEEP_DAYS = 30;

/**
 * The most things one board holds, and the most operations one boards.applyOps takes: the same,
 * so any gesture on a whole board is one command and one undo.
 */
export const BOARD_NODES_MAX = 5000;
/** The furthest a coordinate or a side goes on a board, in its own pixels, either way from 0. */
export const BOARD_COORD_MAX = 1_000_000;
/** The most characters (code points) in one text on a board. */
export const BOARD_TEXT_MAX = 10_000;
/**
 * The most characters (code points) in all the texts of one board together. With this a change to
 * a whole board always fits in one request, and what is kept of it for undo stays in the megabytes.
 */
export const BOARD_WORDS_MAX = 1_000_000;
/** The most characters (code points) in the line that says what a picture on a board is for. */
export const BOARD_TAKE_WORDS_MAX = 140;
/** The most things a board's preview holds: past it, those nearest the top left corner. */
export const BOARD_PREVIEW_MAX = 60;
/** The most things a board.changed event carries; past it, `truncated` says to read the board. */
export const BOARD_EVENT_NODES_MAX = 500;
/**
 * How much one agent, or the command line, may change on boards, in bytes of what is kept so that
 * the change can be undone (for ACTIVITY_KEEP_DAYS): this much at once, and then this much a day,
 * made good evenly. An undo keeps as much as what it takes back, and counts too. A thing takes about
 * 400 bytes and its words on top, so a program that rearranges a full board over and over would
 * otherwise fill the disk by gigabytes an hour. With this, thirty days of one agent's changes stay
 * near 1.2 GB. Ten changes to a full board still run one after another, and a board of a hundred
 * things can be rearranged five hundred times. The person in the app is never limited.
 */
export const BOARD_BYTES_AT_ONCE = 20_000_000;
export const BOARD_BYTES_PER_DAY = 40_000_000;
/** The most parts of pictures one items.partColors call measures. */
export const PART_COLORS_MAX = 24;
/** The longest side of a board's picture, in pixels; a larger one is drawn at a smaller scale. */
export const BOARD_PICTURE_MAX_SIDE = 8192;
/** The most pages a board's PDF has (`boards.pdf`): one for each frame with something in it. */
export const BOARD_PDF_PAGES_MAX = 300;

/** The longest base64 of a picture sent with a link: about 2 MB of bytes. */
export const LINK_PICTURE_MAX_BASE64 = 2_800_000;
/** The longest side of one, in pixels. */
export const LINK_PICTURE_MAX_SIDE = 4096;

/** The most files one move brings in (`moves.look`), however many folders they lie in. */
export const MOVE_FILES_MAX = 100_000;

/**
 * The most items in a collection saved as one file (`collections.saveFile`), and the most bytes of it.
 * The file is a plain ZIP, whose sizes and places are 32 bits wide: 4 GB is as far as they reach.
 */
export const COLLECTION_FILE_ITEMS_MAX = 2000;
export const COLLECTION_FILE_BYTES_MAX = 4_000_000_000;

/** The most paths `moves.look` takes: as many files as one drop on the window can have. */
export const MOVE_PATHS_MAX = 10_000;

/** The most files `moves.files` names of a group. */
export const MOVE_NAMES_MAX = 1000;

/**
 * A move that touched more items than this is taken back in parts, so that other changes need not
 * wait for it, and cannot be done again.
 */
export const MOVE_WHOLE_MAX = 300;
