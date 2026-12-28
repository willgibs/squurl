// Where an item came from, as one line of words (the focused view's caption and the Inspector's
// source). Every string from the record passes the shared cleaner.
import type { Item } from "@squurl/api/types";
import { httpAddress, linkAddress, siteOf } from "./address.ts";
import { cleanName, itemLabel, itemName, spoken } from "./labels.ts";
import { plural } from "./messages.ts";

/**
 * The site an item is from; a source that is no address is the text it is, and one that is a name
 * alone, as the app a screenshot shows, is that name. Empty for none.
 */
export function siteWords(item: Item): string {
  const link = linkAddress(item) ?? item.sourceUrl;
  if (!link) return cleanName(item.sourceTitle);
  return httpAddress(link) ? siteOf(link) : cleanName(link);
}

/** What a run of screenshots is called; `app` is empty where nobody knows what they show. */
export const runWords = (count: number, app: string | undefined): string =>
  `${plural(count, "screenshot")}${app ? ` of ${app}` : ""}`;

/**
 * The site as it is heard after the item's name. Empty where the name says it already: a link with
 * no title goes by its address, and many a page has its site in its title.
 */
export function siteAfterName(item: Item): string {
  const site = siteWords(item);
  const name = itemLabel(item).toLowerCase();
  const said = [name, ...name.split(/[\s/|()]+/)].includes(site.toLowerCase());
  return said ? "" : site;
}

/** What is heard after an item's name: the site, then what its picture shows. */
export const saidAfterName = (item: Item): string =>
  [siteAfterName(item), spoken(item).rest].filter(Boolean).join(". ");

/**
 * The page's title, or its site where the title says nothing new: with no title of its own a
 * picture goes by its page's, and one line should not say it twice. A source that is no address is
 * shown as the text it is. Empty for an item with no source.
 */
export function sourceWords(item: Item): string {
  const site = siteWords(item);
  if (!site || linkAddress(item)) return site;
  const page = cleanName(item.sourceTitle);
  if (page && page !== cleanName(itemName(item))) return page;
  // A name alone has no address to say in its place.
  return item.sourceUrl ? site : "";
}
