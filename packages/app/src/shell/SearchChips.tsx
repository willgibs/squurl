// The conditions in the search field, each a chip; those there is no room for wait behind "+N".
import { type Condition, type DateSpan, removeLabel, spanOf, spanTip } from "@squurl/data";
import { Icon, Menu, MenuContent, MenuItem, MenuTrigger, Tag, Tooltip } from "@squurl/ui";
import { X } from "lucide-react";
import type { ReactElement } from "react";
import { batchChipTip } from "./messages.ts";
import {
  type ChipContext,
  chipIcon,
  chipText,
  chipTip,
  SearchChip,
  type ShownChip,
} from "./searchChip.tsx";

type Batch = Extract<Condition, { type: "batch" }>;

export interface SearchChipsProps {
  ctx: ChipContext;
  chips: readonly ShownChip[];
  /** How many there is room for. */
  shown: number;
  /** The live session's batch: its chip tells the count and the time of now. */
  liveBatch: Batch | undefined;
  onOpenDates(span: DateSpan): void;
  onOpenColors(): void;
  onRemove(c: Condition): void;
  /** Gives the focus to the words, once a chip that had it is gone. */
  toWords(): void;
}

export function SearchChips({
  ctx,
  chips,
  shown,
  liveBatch,
  onOpenDates,
  onOpenColors,
  onRemove,
  toWords,
}: SearchChipsProps): ReactElement {
  const hidden = chips.slice(Math.min(shown, chips.length));
  const also = `Also: ${hidden.map((s) => chipText(s.condition, s.name)).join(" · ")}`;
  const { clock } = ctx;
  const tipOf = ({ condition: c, name }: ShownChip) => {
    const span = spanOf(c);
    if (span) return spanTip(span, clock);
    if (c.type !== "batch") return chipTip(c, name, ctx);
    const live = liveBatch?.batchId === c.batchId ? liveBatch : c;
    return batchChipTip(c.clientName, live.items, live.at, clock.timeZone, clock.locale);
  };
  const openerOf = (c: Condition) => {
    const span = spanOf(c);
    if (span) return { onOpen: () => onOpenDates(span) };
    return c.type === "color" ? { onOpen: onOpenColors } : {};
  };
  return (
    <>
      {chips.map((s, i) =>
        s.condition.type === "kinds" ? (
          <Tag
            key="kinds"
            className={`sq-shell-tag-token sq-shell-kind-chip${i >= shown ? " sq-shell-search-chip-collapsed" : ""}`}
            onRemove={() => onRemove(s.condition)}
            removeLabel={`Remove ${s.name}`}
          >
            {chipIcon(s.condition, ctx)}
            <span className="sq-shell-tag-token-text">{s.name}</span>
          </Tag>
        ) : (
          <SearchChip
            key={JSON.stringify(s.condition)}
            icon={chipIcon(s.condition, ctx)}
            name={chipText(s.condition, s.name)}
            label={removeLabel(s.condition, s.name)}
            tip={tipOf(s)}
            collapsed={i >= shown}
            {...openerOf(s.condition)}
            onRemove={() => {
              onRemove(s.condition);
              toWords();
            }}
          />
        ),
      )}
      {hidden.length > 0 ? (
        <Menu>
          <Tooltip content={also}>
            <MenuTrigger
              render={
                <button
                  type="button"
                  className="sq-unbutton sq-tag sq-shell-search-chip-more"
                  aria-label={also}
                />
              }
            >
              +{hidden.length}
            </MenuTrigger>
          </Tooltip>
          {/* 8 px under the glass, as the list; the chip ends 8 px above its edge. */}
          <MenuContent align="start" sideOffset={16}>
            {hidden.map((s) => (
              <MenuItem
                key={JSON.stringify(s.condition)}
                icon={chipIcon(s.condition, ctx)}
                label={removeLabel(s.condition, s.name)}
                onClick={() => {
                  onRemove(s.condition);
                  toWords();
                }}
              >
                <bdi className="sq-shell-search-chip-more-name">
                  {chipText(s.condition, s.name)}
                </bdi>
                <Icon icon={X} size={12} />
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
      ) : null}
    </>
  );
}
