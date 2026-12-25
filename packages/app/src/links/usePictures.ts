// Get Picture in the window: who asks for it (the card's menu, the command palette, the page of a link
// that is open) and what they ask. What becomes of it is LinksLayer.tsx's.
import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { ToastAlso } from "@squurl/ui";
import { useCallback, useMemo, useRef, useState } from "react";
import type { HostServices } from "../host.ts";
import { AT_ONCE, onlyFirst } from "../shell/messages.ts";
import type { GridSelection } from "../shell/useSelection.ts";
import type { Stage } from "../shell/useStage.ts";
import { getWords, type Press, VisitsBoard, wantsPicture } from "./board.ts";

export function usePictures(o: {
  host: HostServices;
  /** The person's own library. */
  real: CoreClient;
  selection: GridSelection;
  /** The records the grid has. */
  recordOf(id: ItemID): Item | undefined;
  stage: Stage;
  notice(title: string): void;
}) {
  const { real, selection, recordOf, stage, notice } = o;
  const can = o.host.visitsPages === true;
  const [board] = useState(() => new VisitsBoard());
  const [presses, setPresses] = useState<readonly Press[]>([]);
  const press = useCallback((p: Press) => setPresses((before) => [...before, p]), []);
  const { ids: selectedIds } = selection;
  /** Of these, the links that can be asked for a picture and that none is on its way for. */
  const of = useCallback(
    (items: Iterable<Item>): Item[] => {
      const { waiting } = board.get();
      return [...items].filter((item) => wantsPicture(item) && !waiting.has(item.id));
    },
    [board],
  );
  const get = useCallback(
    (links: readonly Item[]) => {
      const first = onlyFirst("Get Picture", selectedIds().length);
      if (first) notice(first);
      press({ links, on: "cards" });
    },
    [selectedIds, notice, press],
  );
  const stopOpen = useRef<(id: ItemID) => void>(() => {});
  const onStop = useCallback((stop: (id: ItemID) => void) => {
    stopOpen.current = stop;
  }, []);

  /** For links that were added by hand just now: it stands in the toast that says so. */
  const offer = useCallback(
    (ids: readonly ItemID[]): ToastAlso | undefined => {
      if (!can || ids.length === 0 || ids.length > AT_ONCE) return undefined;
      return {
        label: getWords(ids.length),
        run: () =>
          void real.call("items.get", { ids: [...ids] }).then(
            ({ items }) => press({ links: of(items), on: "cards" }),
            () => {},
          ),
      };
    },
    [can, real, of, press],
  );

  /** What the command palette would ask for now. */
  const asked = (): Item[] => {
    if (stage.id !== null) return stage.item?.id === stage.id ? of([stage.item]) : [];
    return of(
      selectedIds()
        .slice(0, AT_ONCE)
        .flatMap((id) => recordOf(id) ?? []),
    );
  };
  return {
    board,
    presses,
    onStop,
    offer,
    menu: useMemo(() => (can ? { of, get } : undefined), [can, of, get]),
    stage: useMemo(
      () =>
        can
          ? {
              board,
              get: (link: Item) => press({ links: [link], on: "page" }),
              stop: (id: ItemID) => stopOpen.current(id),
            }
          : undefined,
      [can, board, press],
    ),
    command: can
      ? {
          count: () => asked().length,
          run: () => {
            const links = asked();
            if (stage.id !== null) press({ links, on: "page" });
            else get(links);
          },
        }
      : undefined,
  };
}
