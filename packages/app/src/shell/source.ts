// Where an item came from, as one line of words (the focused view's caption and the Inspector's
// source). Every string from the record passes the shared cleaner.
import type { Item } from "@squurl/api/types";
import { httpAddress, linkAddress, siteOf } from "./address.ts";
import { cleanName, itemName } from "./labels.ts";

/**
 * The page's title, or its site where the title says nothing new: with no title of its own a
 * picture goes by its page's, and one line should not say it twice. A source that is no address is
 * shown as the text it is. Empty for an item with no source.
 */
export function sourceWords(item: Item): string {
  const link = linkAddress(item);
  if (link) return siteOf(link);
  if (!item.sourceUrl) return "";
  const site = httpAddress(item.sourceUrl) ? siteOf(item.sourceUrl) : cleanName(item.sourceUrl);
  const page = cleanName(item.sourceTitle);
  return page && page !== cleanName(itemName(item)) ? page : site;
}
