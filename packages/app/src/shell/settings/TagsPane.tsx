import { CoreError } from "@squurl/core-client";
import type { LibraryStore } from "@squurl/data";
import { type TagsOrder, TagsPage } from "@squurl/ui";
import { type ReactElement, useState } from "react";
import { tagName } from "../labels.ts";
import {
  tagDeleted,
  tagDeleteTip,
  tagNameEmpty,
  tagNameTaken,
  tagRefused,
  tagSaves,
  tagsCount,
  tagsNoMatch,
} from "../settingsWords.ts";
import { checkRename, findTags, orderTags, tagShownName, useTagList } from "../tagsPage.ts";
import { type OnChanged, type PaneProps, useKeptFocus, Waiting, why } from "./pane.tsx";

/** What was looked for and in which order: as it was when the page is opened again. */
export interface TagsSought {
  query: string;
  order: TagsOrder;
}

export function TagsPane({
  client,
  open,
  heading,
  told,
  library,
  sought: { query, order },
  onSought,
  onChanged,
}: PaneProps & {
  library: LibraryStore | null;
  sought: TagsSought;
  onSought: (next: TagsSought) => void;
  onChanged: OnChanged | undefined;
}): ReactElement {
  useKeptFocus({ open, heading });
  const { status, tags } = useTagList(client, library, true);
  // Deleted tags leave the list at once, before the store reads the list again; a refusal or an undo
  // brings them back.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const all = tags.filter((t) => !gone.has(t.id));
  const shown = orderTags(findTags(all, query), order);
  const wanted = query.trim();
  const show = (id: string, isGone: boolean) =>
    setGone((was) => {
      const next = new Set(was);
      if (isGone) next.add(id);
      else next.delete(id);
      return next;
    });
  // Answers the sentence under the field, or null when the field closes. Nothing is sent for an
  // unchanged name, an empty one, or one another tag has (or looks like).
  const rename = async (id: string, text: string): Promise<string | null> => {
    const tag = all.find((t) => t.id === id);
    if (!tag) return null;
    const check = checkRename(all, tag, text);
    if (check.kind === "unchanged") return null;
    if (check.kind === "empty") return tagNameEmpty(tagShownName(tag));
    if (check.kind === "taken") return tagNameTaken(tagShownName(check.tag), tagShownName(tag));
    try {
      const { activityId } = await client.call("tags.rename", { id: tag.id, name: check.name });
      // No toast: the row itself shows the new name.
      if (activityId) onChanged?.([activityId]);
      return null;
    } catch (e) {
      if (e instanceof CoreError && e.error.details?.reason === "name_taken") {
        const other = all.find((t) => t.id === e.error.details?.existingId);
        return tagNameTaken(other ? tagShownName(other) : check.name, tagShownName(tag));
      }
      told.say(tagRefused("rename", tagShownName(tag), why(e)));
      return null;
    }
  };
  const remove = (id: string) => {
    const tag = all.find((t) => t.id === id);
    if (!tag) return;
    show(tag.id, true);
    client.call("tags.delete", { id: tag.id }).then(
      ({ untagged, activityId }) =>
        onChanged?.([activityId], {
          title: tagDeleted(tag.name, untagged),
          onUndone: () => show(tag.id, false),
        }),
      (e: unknown) => {
        show(tag.id, false);
        told.say(tagRefused("delete", tagShownName(tag), why(e)));
      },
    );
  };
  return (
    <>
      <TagsPage
        headingRef={heading}
        status={status}
        none={all.length === 0}
        rows={shown.map((t) => ({
          id: t.id,
          name: tagName(t),
          fullName: tagShownName(t),
          count: tagSaves(t.itemCount),
          deleteTip: tagDeleteTip(t.name, t.itemCount),
        }))}
        count={wanted ? tagsCount(all.length, shown.length) : tagsCount(all.length)}
        query={query}
        onQuery={(next) => onSought({ query: next, order })}
        order={order}
        onOrder={(next) => onSought({ query, order: next })}
        noMatch={wanted && shown.length === 0 ? tagsNoMatch(wanted) : undefined}
        onRename={rename}
        onDelete={remove}
        notices={told.notices}
        onDismissNotice={told.dismiss}
      />
      <Waiting until={status !== "loading"} />
    </>
  );
}
