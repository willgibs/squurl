import {
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuTrigger,
} from "@squurl/ui";
import { Check, LayoutGrid } from "lucide-react";
import type { ReactElement } from "react";
import { BOARD_SORT_IDS, BOARD_SORT_LABELS, type BoardSort } from "./views.ts";

export interface BoardsViewChoices {
  sort: BoardSort;
  onSort(sort: BoardSort): void;
}

/** The toolbar's View menu on the Boards page: the order of the covers. */
export function BoardsViewMenu({ sort, onSort }: BoardsViewChoices): ReactElement {
  return (
    <Menu>
      <MenuTrigger render={<IconButton label="View" />}>
        <Icon icon={LayoutGrid} />
      </MenuTrigger>
      <MenuContent align="end" className="sq-shell-view-menu">
        <MenuGroup>
          <MenuGroupLabel>Order</MenuGroupLabel>
          {BOARD_SORT_IDS.map((s) => (
            <MenuItem
              key={s}
              icon={
                <span className="sq-menu-check" aria-hidden="true">
                  {s === sort ? <Icon icon={Check} size={14} /> : null}
                </span>
              }
              checked={s === sort}
              onClick={() => onSort(s)}
            >
              {BOARD_SORT_LABELS[s]}
            </MenuItem>
          ))}
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}
