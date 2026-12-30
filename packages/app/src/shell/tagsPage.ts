// Settings → Tags: the order, the finding and the rename rules, kept apart from
// the page so they are tested without a DOM. Every act on a tag is a command of the contract
// (`tags.rename`, `tags.delete`, `history.undo`); the list is the library store's.
import type { Tag } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type LibrarySnapshot, LibraryStore } from "@squurl/data";
import { cleanUntrustedText } from "@squurl/ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import { tagName } from "./labels.ts";
import { tagMatches, typedTagName } from "./tagPicking.ts";

export type TagOrder = "used" | "name";

/** The longest tag name the contract allows; the page shows it whole and lets CSS end it. */
const NAME_MAX = 100;

/**
 * A tag's whole name as the page shows it: cleaned as `tagName` cleans it (one line, no invisible
 * or direction characters) but not cut at the chip's 60, so the tooltip holds all of it.
 */
export function tagShownName(tag: { readonly name: string }): string {
  return cleanUntrustedText(tag.name, NAME_MAX) || tagName(tag);
}

/** Most used: by count, most first, ties by name; Name: by name ignoring case. */
export function orderTags(tags: readonly Tag[], order: TagOrder): Tag[] {
  const byName = (a: Tag, b: Tag) =>
    tagShownName(a).localeCompare(tagShownName(b), undefined, { sensitivity: "base" }) ||
    a.name.localeCompare(b.name);
  return [...tags].sort(
    order === "used" ? (a, b) => b.itemCount - a.itemCount || byName(a, b) : byName,
  );
}

/** Finding: the tag picker's matching, in the order that was chosen for the page. */
export function findTags(tags: readonly Tag[], query: string): Tag[] {
  const found = new Set(tagMatches(tags, query));
  return tags.filter((tag) => found.has(tag));
}

export type RenameCheck =
  | { kind: "unchanged" }
  | { kind: "empty" }
  | { kind: "taken"; tag: Tag }
  | { kind: "send"; name: string };

/**
 * What a typed name does before anything is sent. The name sent is trimmed and cut as the tag
 * picker cuts it. A name in use, ignoring case, by another tag's stored or shown name is refused
 * (the picker's rule: no look-alike tags). A change of case alone is a rename.
 */
export function checkRename(all: readonly Tag[], tag: Tag, text: string): RenameCheck {
  const name = typedTagName(text);
  // What the typed name shows as: a name that holds characters the list never shows is judged
  // by what a person sees, so it can neither look empty nor look like another tag.
  const shown = cleanUntrustedText(name, NAME_MAX);
  if (!shown) return { kind: "empty" };
  if (name === tag.name || shown === tagShownName(tag)) return { kind: "unchanged" };
  const keys = [name.toLowerCase(), shown.toLowerCase()];
  const taken = all.find(
    (t) =>
      t.id !== tag.id &&
      [t.name, tagName(t), tagShownName(t)].some((n) => keys.includes(n.toLowerCase())),
  );
  return taken ? { kind: "taken", tag: taken } : { kind: "send", name };
}

const noop = () => () => {};

/**
 * The library's tags for the page: the shell's library store when it hands one over, else (the
 * page shown on its own) a store of the page's own while `active`. "loading" until the first read
 * has answered. The store reads again on the core's change events; nothing here polls.
 */
export function useTagList(
  client: CoreClient,
  library: LibraryStore | null | undefined,
  active: boolean,
): { status: LibrarySnapshot["status"]; tags: readonly Tag[] } {
  const [own, setOwn] = useState<LibraryStore | null>(null);
  useEffect(() => {
    if (library || !active) return;
    const s = new LibraryStore(client);
    setOwn(s);
    void s.start();
    return () => {
      s.dispose();
      setOwn(null);
    };
  }, [client, library, active]);
  const store = library ?? own;
  const snap: LibrarySnapshot | null = useSyncExternalStore(
    store ? store.subscribe : noop,
    () => store?.getSnapshot() ?? null,
    () => store?.getSnapshot() ?? null,
  );
  return { status: snap?.status ?? "loading", tags: snap?.tags ?? [] };
}
