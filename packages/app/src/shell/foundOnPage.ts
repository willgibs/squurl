import type { Item } from "@squurl/api/types";
import { linkAddress } from "./address.ts";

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
