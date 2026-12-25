// What is done with kept searches, each through the Core API and on the session's list for Cmd+Z.
// Part of what comes after the first screen (shell/parts.ts).
import type { KeptSearch, SearchID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type Asked,
  type Catalog,
  changeSearch,
  deleteSearch,
  goneFrom,
  keepSearch,
  type LibraryStore,
  reorderSearches,
  type SearchClock,
  searchName,
  searchQuery,
} from "@squurl/data";
import type { BoardStart } from "../boards/useBoards.ts";
import { TOO_MANY } from "../boards/words.ts";
import { displayName, typedName } from "../collections/names.ts";
import { cleanName } from "../shell/labels.ts";
import { BOARD_THINGS_MOST, errorText } from "../shell/messages.ts";
import type { UndoLog } from "../shell/useUndoLog.ts";
import { type Nothing, nothingToKeep } from "./words.ts";

export interface SearchActions {
  /** Keeps what is asked under the name it is proposed; null when the core refuses. */
  keep(asked: Asked, likeTitle: string | null | undefined): Promise<KeptSearch | null>;
  /** Sets what a kept search asks for. */
  change(kept: KeptSearch, asked: Asked): void;
  rename(id: SearchID, typed: string): void;
  /** Moves it to a place among the others. */
  move(id: SearchID, to: number): void;
  remove(id: SearchID): void;
  /** A board of what it finds now, laid out once. */
  board(kept: KeptSearch, create: (from: BoardStart) => void): void;
  /** Says why there is nothing to keep. */
  refuse(why: Nothing): void;
}

export function searchActions(o: {
  client: CoreClient;
  store: LibraryStore;
  undo: UndoLog;
  notice(title: string): void;
  catalog: Catalog;
  clock: SearchClock;
}): SearchActions {
  const { client, store, undo, notice } = o;
  const list = () => store.getSnapshot().searches;
  const put = (kept: KeptSearch) =>
    store.showSearches(list().map((s) => (s.id === kept.id ? kept : s)));
  const failed = (what: string) => (error: unknown) => notice(`${what}: ${errorText(error)}`);
  return {
    async keep(asked, likeTitle) {
      // Names of tags, titles and words can hold what no name should; an empty one is no name.
      const name = cleanName(searchName(asked, o.catalog, o.clock, likeTitle)) || "Search";
      const kept = keepSearch(client, name, asked);
      undo.begin(kept.then((r) => r.undo));
      try {
        const { search } = await kept;
        store.showSearches([...list(), search]);
        return search;
      } catch (error) {
        failed("Could not keep the search")(error);
        return null;
      }
    },
    change(kept, asks) {
      const change = changeSearch(client, kept.id, { asks });
      undo.begin(change.then((r) => r.undo));
      change.then((r) => put(r.search), failed("Could not keep the change"));
    },
    rename(id, typed) {
      const name = typedName(typed);
      if (!name || name === list().find((s) => s.id === id)?.name) return;
      const change = changeSearch(client, id, { name });
      undo.begin(change.then((r) => r.undo));
      change.then((r) => put(r.search), failed("Could not rename the search"));
    },
    move(id, to) {
      const moved = [...list()];
      const from = moved.findIndex((s) => s.id === id);
      if (from < 0 || from === to || to < 0 || to >= moved.length) return;
      moved.splice(to, 0, ...moved.splice(from, 1));
      store.showSearches(moved);
      const change = reorderSearches(
        client,
        moved.map((s) => s.id),
      );
      undo.begin(change.then((r) => r.undo));
      change.catch((error) => {
        void store.reloadSearches();
        failed("Could not move the search")(error);
      });
    },
    remove(id) {
      const kept = list().find((s) => s.id === id);
      if (!kept) return;
      deleteSearch(client, id).then((r) => {
        store.showSearches(list().filter((s) => s.id !== id));
        undo.toast(`Deleted the search ${displayName(kept)}`, r.undo);
      }, failed("Could not delete the search"));
    },
    async board(kept, create) {
      try {
        const { like, ...query } = searchQuery(kept, o.clock);
        const got =
          goneFrom(kept).size > 0
            ? { rows: [] }
            : like
              ? await client.call("items.similar", { id: like, filter: query.filter })
              : await client.call("items.query", { ...query, limit: BOARD_THINGS_MOST });
        const itemIds = got.rows.map(([item]) => item);
        if ("total" in got && got.total > itemIds.length) notice(TOO_MANY);
        else if (itemIds.length === 0) notice("Nothing fits this search yet");
        else create({ itemIds, name: displayName(kept) });
      } catch (error) {
        failed("Could not create the board")(error);
      }
    },
    refuse: (why) => notice(nothingToKeep(why)),
  };
}
