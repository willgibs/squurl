// What the toolbar's View button opens: on the library its order, the kinds it shows and how large
// its cards are; on the Collections page the shelves' order and how tall they stand; on the Boards
// page the order of the covers.
import type { ItemKind } from "@squurl/api/types";
import { Icon, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuSeparator } from "@squurl/ui";
import { Check } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { KIND_ICONS } from "./kindIcons.ts";
import {
  ALIKE_LABEL,
  ALIKE_ORDERS,
  BOARD_SORT_IDS,
  BOARD_SORT_LABELS,
  type BoardSort,
  CARD_SIZE_LABELS,
  CARD_SIZES,
  type CardSize,
  COLLECTION_SORT_IDS,
  COLLECTION_SORT_LABELS,
  type CollectionSort,
  KEEP_AS_PICTURE,
  kindsOffered,
  ORDER_LABELS,
  ORDERS,
  PLAY,
  SEE_EVERYTHING,
  type SearchOrder,
  type ViewOrder,
} from "./views.ts";

/** What the menu of the page that shows chooses. */
export type ViewChoices =
  | {
      of: "library";
      /** The library's order and the kinds it shows: one choice for the whole window. */
      order: ViewOrder;
      onOrder(order: ViewOrder): void;
      /** A "Like" chip is on: "Most Alike" stands first in the Order. */
      alike: boolean;
      /** The orders the search brings, which stand first: "Closest Color", "Best Match". */
      searchOrders: readonly SearchOrder[];
      kinds: readonly ItemKind[];
      onKinds(kinds: readonly ItemKind[]): void;
      /** The library holds a post. */
      posts: boolean;
      size: CardSize;
      onSize(size: CardSize): void;
      /** Absent where this view cannot be seen so. */
      everything?: { on: boolean; toggle(): void } | undefined;
      /** Opens the panel of its picture; absent unless everything stands there. */
      keepAsPicture?: (() => void) | undefined;
      /** Absent where there is nothing to play. */
      play?: (() => void) | undefined;
    }
  | {
      of: "collections";
      sort: CollectionSort;
      onSort(sort: CollectionSort): void;
      size: CardSize;
      onSize(size: CardSize): void;
    }
  | { of: "boards"; sort: BoardSort; onSort(sort: BoardSort): void };

const tick = (on: boolean): ReactElement => (
  <span className="sq-menu-check" aria-hidden="true">
    {on ? <Icon icon={Check} size={14} /> : null}
  </span>
);

/** One choice of several, under its name. */
function Choices<T extends string>(p: {
  title: string;
  ids: readonly T[];
  labels: Readonly<Record<T, string>>;
  chosen: string;
  onChoose(id: T): void;
}): ReactElement {
  return (
    <MenuGroup>
      <MenuGroupLabel>{p.title}</MenuGroupLabel>
      {p.ids.map((id) => (
        <MenuItem
          key={id}
          icon={tick(id === p.chosen)}
          checked={id === p.chosen}
          onClick={() => p.onChoose(id)}
        >
          {p.labels[id]}
        </MenuItem>
      ))}
    </MenuGroup>
  );
}

export function ViewMenuContent({ view: v }: { view: ViewChoices }): ReactElement {
  const sizes =
    v.of === "boards" ? null : (
      <Choices
        title="Card size"
        ids={CARD_SIZES}
        labels={CARD_SIZE_LABELS}
        chosen={v.size}
        onChoose={v.onSize}
      />
    );
  let rows: ReactNode;
  if (v.of === "library") {
    const { kinds, onKinds } = v;
    rows = (
      <>
        <Choices<keyof typeof ORDER_LABELS | "alike">
          title="Order"
          ids={[
            ...(v.alike ? (["alike"] as const) : []),
            ...v.searchOrders,
            ...(v.alike ? ALIKE_ORDERS : ORDERS),
          ]}
          labels={{ ...ORDER_LABELS, alike: ALIKE_LABEL }}
          chosen={v.order}
          onChoose={v.onOrder}
        />
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>Show</MenuGroupLabel>
          <MenuItem
            multiple
            icon={tick(kinds.length === 0)}
            checked={kinds.length === 0}
            onClick={() => kinds.length > 0 && onKinds([])}
          >
            All Kinds
          </MenuItem>
          {kindsOffered(v.posts, kinds).map((k) => {
            const on = kinds.includes(k.id);
            return (
              <MenuItem
                key={k.id}
                multiple
                icon={
                  <>
                    {tick(on)}
                    <Icon icon={KIND_ICONS[k.id]} />
                  </>
                }
                checked={on}
                onClick={() => onKinds(on ? kinds.filter((x) => x !== k.id) : [...kinds, k.id])}
              >
                {k.label}
              </MenuItem>
            );
          })}
        </MenuGroup>
      </>
    );
  } else if (v.of === "collections") {
    rows = (
      <Choices
        title="Order"
        ids={COLLECTION_SORT_IDS}
        labels={COLLECTION_SORT_LABELS}
        chosen={v.sort}
        onChoose={v.onSort}
      />
    );
  } else {
    rows = (
      <Choices
        title="Order"
        ids={BOARD_SORT_IDS}
        labels={BOARD_SORT_LABELS}
        chosen={v.sort}
        onChoose={v.onSort}
      />
    );
  }
  return (
    // 8 px under the glass, whose edge is 4 px below the button.
    <MenuContent align="end" sideOffset={12} className="sq-shell-view-menu">
      {rows}
      {sizes ? (
        <>
          <MenuSeparator />
          {sizes}
          {v.of === "library" && v.everything ? (
            <MenuItem
              icon={tick(v.everything.on)}
              checked={v.everything.on}
              multiple
              onClick={v.everything.toggle}
            >
              {SEE_EVERYTHING}
            </MenuItem>
          ) : null}
          {v.of === "library" && v.keepAsPicture ? (
            <MenuItem icon={tick(false)} onClick={v.keepAsPicture}>
              {KEEP_AS_PICTURE}
            </MenuItem>
          ) : null}
          {v.of === "library" && v.play ? (
            <MenuItem icon={tick(false)} onClick={v.play}>
              {PLAY}
            </MenuItem>
          ) : null}
        </>
      ) : null}
    </MenuContent>
  );
}
