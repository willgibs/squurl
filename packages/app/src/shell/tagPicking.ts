// Choosing a tag by typing, shared by the selection bar's tag picker and the Inspector's tag
// field: the same matching, and the same rule that a typed name never makes a look-alike tag.
import { matchByName } from "@squurl/data";
import { tagName } from "./labels.ts";

/**
 * A tag name typed in the tag picker, as sent to the core: trimmed and at most 100 UTF-16 units
 * (the schema's limit), cut between code points so no half of a surrogate pair is sent.
 */
export function typedTagName(text: string): string {
  let out = "";
  for (const ch of text.trim()) {
    if (out.length + ch.length > 100) break;
    out += ch;
  }
  return out.trimEnd();
}

/**
 * The tags whose shown (cleaned) name holds what was typed, the same text the list displays, the
 * nearest first; every tag while nothing is typed.
 */
export function tagMatches<T extends { readonly name: string }>(
  tags: readonly T[],
  text: string,
): T[] {
  return text.trim() ? matchByName(tags, text, (tag) => [tagName(tag)]) : [...tags];
}

/**
 * The name to send for what was typed. The core finds an existing tag by its name, case-folded; a
 * name that only looks like an existing tag (it holds characters the list never shows) would
 * become a second tag that looks the same, so that tag's stored name is sent instead.
 */
export function typedTagTarget(tags: readonly { readonly name: string }[], text: string): string {
  const name = typedTagName(text);
  const key = name.toLowerCase();
  if (!name || tags.some((tag) => tag.name.toLowerCase() === key)) return name;
  return tags.find((tag) => tagName(tag).toLowerCase() === key)?.name ?? name;
}
