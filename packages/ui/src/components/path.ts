// A file path another program's request carries (the pairing panel's "file asking"). It is
// untrusted like the program's name: cleaned the same way, shown only as text, and shortened in
// the middle so the part people recognise, the last one, always shows whole.
import { cleanUntrustedText } from "./untrusted.ts";

/** Paths are at most this long in the contract. */
const PATH_MAX = 4096;

/**
 * The path to show for a requesting executable: cleaned, and for a program inside an app bundle
 * the bundle itself (`/Applications/Claude.app`, not `.../Contents/MacOS/Claude`). The outermost
 * bundle wins, since that is what the person installed. Empty when nothing usable is left.
 */
export function displayPath(raw: string | null | undefined): string {
  if (!raw) return "";
  const clean = cleanUntrustedText(raw, PATH_MAX);
  if (!clean.startsWith("/")) return clean;
  const parts = clean.split("/");
  const bundle = parts.findIndex((p, i) => i > 0 && i < parts.length - 1 && /\.app$/i.test(p));
  return bundle > 0 ? parts.slice(0, bundle + 1).join("/") : clean;
}

/** The library folder's path as `library.storage` gives it, at most this long. */
const LIBRARY_PATH_MAX = 1024;

/**
 * The library folder's path to show (Settings → General): text from outside, so cleaned like any
 * untrusted text (a newline, a direction override or an invisible character never reaches the
 * page) and kept whole otherwise. Empty when nothing usable is left.
 */
export function libraryPath(raw: string | null | undefined): string {
  return raw ? cleanUntrustedText(raw, LIBRARY_PATH_MAX) : "";
}

/**
 * The longest form of `path` that `fits`, shortened in the middle: as many leading folders as
 * fit, an ellipsis, then the last two parts (or the last one) whole. When even the last part
 * alone does not fit, its end is kept, so the name's ending still shows.
 */
export function middleTruncatePath(path: string, fits: (text: string) => boolean): string {
  if (fits(path)) return path;
  const absolute = path.startsWith("/");
  const parts = (absolute ? path.slice(1) : path).split("/");
  const lead = absolute ? "/" : "";
  for (const tail of [2, 1]) {
    if (parts.length <= tail) continue;
    const end = parts.slice(-tail).join("/");
    for (let head = parts.length - tail - 1; head >= 0; head--) {
      const start = parts.slice(0, head).join("/");
      const text = head > 0 ? `${lead}${start}/…/${end}` : `…/${end}`;
      if (fits(text)) return text;
    }
  }
  // The last part alone is too long: keep as much of its end as fits.
  const last = Array.from(parts.at(-1) ?? path);
  for (let keep = last.length - 1; keep > 0; keep--) {
    const text = `…${last.slice(-keep).join("")}`;
    if (fits(text)) return text;
  }
  return "…";
}
