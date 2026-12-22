import {
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@squurl/ui";
import { Check, LayoutGrid } from "lucide-react";
import type { ReactElement } from "react";
import {
  CARD_SIZE_LABELS,
  CARD_SIZES,
  type CardSize,
  COLLECTION_SORT_IDS,
  COLLECTION_SORT_LABELS,
  type CollectionSort,
} from "./views.ts";

export interface CollectionsViewChoices {
  sort: CollectionSort;
  onSort(sort: CollectionSort): void;
}

/** The toolbar's View menu on the Collections page: the shelves' order and how tall they stand. */
export function CollectionsViewMenu(
  p: CollectionsViewChoices & { size: CardSize; onSize(size: CardSize): void },
): ReactElement {
  const item = (label: string, on: boolean, choose: () => void) => (
    <MenuItem
      key={label}
      icon={
        <span className="sq-menu-check" aria-hidden="true">
          {on ? <Icon icon={Check} size={14} /> : null}
        </span>
      }
      checked={on}
      onClick={choose}
    >
      {label}
    </MenuItem>
  );
  return (
    <Menu>
      <MenuTrigger render={<IconButton label="View" />}>
        <Icon icon={LayoutGrid} />
      </MenuTrigger>
      <MenuContent align="end" className="sq-shell-view-menu">
        <MenuGroup>
          <MenuGroupLabel>Order</MenuGroupLabel>
          {COLLECTION_SORT_IDS.map((s) =>
            item(COLLECTION_SORT_LABELS[s], s === p.sort, () => p.onSort(s)),
          )}
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>Card size</MenuGroupLabel>
          {CARD_SIZES.map((s) => item(CARD_SIZE_LABELS[s], s === p.size, () => p.onSize(s)))}
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}
