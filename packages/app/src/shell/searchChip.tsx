// A search's chips as they are drawn, in the toolbar's search and in the command palette alike:
// which come first, each one's mark and words, and the chip itself. Every switch here answers for
// each type of condition, so a new type does not compile until it has a mark, a name and words.
import {
  type Catalog,
  type Condition,
  colorHex,
  conditionName,
  LIKE_UNTITLED,
  type SearchClock,
  sortConditions,
} from "@squurl/data";
import { AgentMark, Icon, Tooltip } from "@squurl/ui";
import { CalendarDays, History, TagIcon, TagX, X } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { CollectionPicture } from "../collections/CollectionPicture.tsx";
import { roomOn } from "../grid/tile.ts";
import { KIND_ICONS } from "./kindIcons.ts";
import { tagName } from "./labels.ts";
import { agentName } from "./messages.ts";
import { kindsChip } from "./views.ts";

/** What the marks and names are read from. */
export interface ChipContext {
  catalog: Catalog;
  /** Today, the time zone and the locale the dates are read and named by. */
  clock: SearchClock;
  /**
   * What the search asks for that is deleted, by id, with the last name it is known by: a kept search
   * shows a chip for it, and finds nothing until it is taken away.
   */
  gone?: ReadonlyMap<string, string | undefined> | undefined;
  /** The picture a "Like" chip stands for (round 14): its title and its card image. */
  like?: { title: string | null; src: string | undefined; color: string } | null | undefined;
}

export interface ShownChip {
  condition: Condition;
  name: string;
}

/** The mark a condition's chip starts with. */
export function chipIcon(c: Condition, ctx: ChipContext): ReactElement {
  switch (c.type) {
    case "like":
      return (
        <span className="sq-shell-search-chip-thumb" style={{ background: ctx.like?.color }}>
          {ctx.like?.src ? (
            <img
              className="sq-shell-thumb-img"
              src={ctx.like.src}
              alt=""
              draggable={false}
              style={roomOn(ctx.like.color)}
            />
          ) : null}
        </span>
      );
    case "picture":
      return (
        <span className="sq-shell-search-chip-thumb">
          <img className="sq-shell-thumb-img" src={c.src} alt="" draggable={false} />
        </span>
      );
    case "tag":
      return <Icon icon={TagIcon} size={14} />;
    case "collection":
      return <CollectionPicture id={c.id} />;
    case "batch":
      return <AgentMark size={14} />;
    case "change":
      return <Icon icon={History} size={14} />;
    case "kinds":
      return <Icon icon={KIND_ICONS[c.kinds[0] ?? "image"]} size={14} />;
    case "added":
      return <Icon icon={CalendarDays} size={14} />;
    case "color":
      return (
        <span
          className="sq-shell-search-chip-swatch"
          style={{ background: `#${colorHex(c.color)}` }}
        />
      );
    case "untagged":
      return <Icon icon={TagX} size={14} />;
  }
}

/** What a chip is called whose tag, collection or picture is deleted. */
const GONE = { tag: "Deleted tag", collection: "Deleted collection", like: "Deleted picture" };
type Named = Extract<Condition, { type: keyof typeof GONE }>;

/** Whether what a condition asks for is deleted, as a kept search says it. */
export const isGone = (c: Condition, gone: ChipContext["gone"]): boolean =>
  c.type in GONE && gone?.has((c as Named).id) === true;

/** A chip's tooltip: its words whole, the digits of its color, or the name of what is deleted. */
export function chipTip(c: Condition, name: string, ctx: ChipContext): string {
  const was = isGone(c, ctx.gone) ? ctx.gone?.get((c as Named).id) : undefined;
  if (was) return `“${tagName({ name: was })}” was deleted`;
  if (c.type === "change") return c.words;
  return c.type === "color" ? `#${colorHex(c.color)}` : chipText(c, name);
}

/** A condition's name, or null when its tag or collection no longer exists. */
export function chipName(c: Condition, ctx: ChipContext): string | null {
  if (isGone(c, ctx.gone)) return GONE[(c as Named).type];
  switch (c.type) {
    case "like":
      return `Like ${ctx.like?.title || LIKE_UNTITLED}`;
    case "picture":
      return `Like ${LIKE_UNTITLED}`;
    case "batch":
      return agentName(c.clientName);
    case "change":
      return "Activity";
    case "kinds":
      return kindsChip(c.kinds);
    case "tag":
    case "collection":
    case "added":
    case "color":
    case "untagged":
      return conditionName(c, ctx.catalog, ctx.clock);
  }
}

/** A chip's words: "Orange", "Color F05A28" where digits were typed, "From Cursor" for a session. */
export function chipText(c: Condition, name: string): string {
  switch (c.type) {
    case "color":
      return name === colorHex(c.color) ? `Color ${name}` : name;
    case "batch":
      return `From ${name}`;
    case "change":
    case "like":
    case "picture":
    case "tag":
    case "collection":
    case "kinds":
    case "added":
    case "untagged":
      return name;
  }
}

/** The chips to draw, in their order: a tag or a collection that no longer exists has none. */
export function shownChips(list: readonly Condition[], ctx: ChipContext): ShownChip[] {
  return sortConditions(list).flatMap((condition) => {
    const name = chipName(condition, ctx);
    return name === null ? [] : [{ condition, name }];
  });
}

/** One chip: its name isolated from the line's direction, stopping at 170 px, with its ×. */
export function SearchChip(props: {
  icon: ReactNode;
  name: string;
  /** What the × is called. */
  label: string;
  tip?: string;
  onRemove(): void;
  collapsed?: boolean;
  scope?: boolean;
  /** Out of the tab order: the palette keeps the focus in its field. */
  untabbed?: boolean;
  /** Chosen dates and colors: a click on the chip opens their picker again, filled. */
  onOpen?(): void;
}): ReactElement {
  const tabIndex = props.collapsed || props.untabbed ? -1 : undefined;
  const chip = (
    <span
      className="sq-tag sq-shell-search-chip"
      data-removable=""
      data-scope={props.scope ? "" : undefined}
      data-collapsible={props.scope ? undefined : ""}
      data-collapsed={props.collapsed ? "" : undefined}
    >
      {props.onOpen ? (
        <button
          type="button"
          className="sq-unbutton sq-shell-search-chip-open sq-reach"
          tabIndex={tabIndex}
          onClick={(e) => e.detail <= 1 && props.onOpen?.()}
          onMouseDown={(e) => e.preventDefault()}
        >
          {props.icon}
          <bdi className="sq-shell-tag-token-text">{props.name}</bdi>
        </button>
      ) : (
        <>
          {props.icon}
          <bdi className="sq-shell-tag-token-text">{props.name}</bdi>
        </>
      )}
      <button
        type="button"
        className="sq-unbutton sq-tag-remove sq-reach"
        aria-label={props.label}
        tabIndex={tabIndex}
        // The second click of a double click lands on the chip that took this one's place.
        onClick={(e) => e.detail <= 1 && props.onRemove()}
        // A pointer leaves focus where it was, in the words.
        onMouseDown={(e) => e.preventDefault()}
      >
        <Icon icon={X} size={10} />
      </button>
    </span>
  );
  return props.tip === undefined ? chip : <Tooltip content={props.tip}>{chip}</Tooltip>;
}
