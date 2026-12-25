// The list under the search capsule: what a typed form offers, a color said in plain words, or an
// empty search's recent ones and conditions. The capsule decides what stands in it and takes the
// keys, and this draws it: a part (parts.ts), since nothing of it is on the first screen.
import type { KeptSearch } from "@squurl/api/types";
import {
  type Choice,
  FORM_LABELS,
  FORM_TEXT,
  FORMS,
  type Form,
  type SaidColor,
  type Search,
  type Typed,
} from "@squurl/data";
import { Icon, Kbd, Tooltip } from "@squurl/ui";
import {
  CalendarDays,
  Folder,
  History,
  type LucideIcon,
  Palette,
  Shapes,
  TagIcon,
  TagX,
  X,
} from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { fullName } from "../collections/names.ts";
import { SearchMark } from "../searches/SearchMark.tsx";
import { marked } from "./marked.tsx";
import type { PickList } from "./PickList.tsx";
import { CHOOSE } from "./SearchCapsule.tsx";
import { type ChipContext, chipIcon, chipName, chipText } from "./searchChip.tsx";

const FORM_ICONS: Record<Form, LucideIcon> = {
  tag: TagIcon,
  in: Folder,
  kind: Shapes,
  added: CalendarDays,
  color: Palette,
  untagged: TagX,
};
// "Tags" and "Added" are the board's; "Collections" is the rail's; the kinds' list has no title.
const TYPED_TITLES: Record<Form, string | undefined> = {
  tag: "Tags",
  in: "Collections",
  kind: undefined,
  added: "Added",
  color: undefined,
  untagged: "Untagged",
};
/** Names heard, never shown, for the lists that carry no title on screen. */
const HEARD_TITLES: Record<Form, string> = {
  tag: "Tags",
  in: "Collections",
  kind: "Kinds",
  added: "Added",
  color: "Colors",
  untagged: "Untagged",
};
const CHOOSE_COLOR = "Choose a Color…";
const items = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;

/** A row, by its place in the list. */
export interface SearchRow {
  key: string;
  choose(): void;
}

export interface SearchListProps {
  list: PickList;
  /** The highlighted row, -1 for none. */
  at: number;
  rows: readonly SearchRow[];
  ctx: ChipContext;
  typed: Typed | null;
  offered: readonly Choice[];
  managing: boolean;
  choosing: boolean;
  colorChoosing: boolean;
  said: SaidColor | null;
  /** Kept searches, over the recent ones. */
  keptOnes: readonly KeptSearch[];
  recent: readonly Search[];
  /** An empty search: its recent ones, then the conditions. */
  empty: boolean;
  onForget(i: number): void;
  onForgetAll(): void;
}

export function SearchList({
  list,
  at,
  rows,
  ctx,
  typed,
  offered,
  managing,
  choosing,
  colorChoosing,
  said,
  keptOnes,
  recent,
  empty,
  onForget,
  onForgetAll,
}: SearchListProps): ReactElement {
  return (
    <div
      className="sq-glass sq-menu sq-shell-suggest"
      data-material="overlay"
      onPointerDown={(e) => e.preventDefault()}
    >
      <div
        role="listbox"
        id={`${list.id}-list`}
        // The list's title names it; a list with no title on screen still has a name to hear.
        aria-label={typed ? (TYPED_TITLES[typed.form] ?? HEARD_TITLES[typed.form]) : "Suggestions"}
      >
        {typed && (offered.length > 0 || choosing) && TYPED_TITLES[typed.form] ? (
          <div className="sq-menu-group-label" role="presentation">
            {TYPED_TITLES[typed.form]}
          </div>
        ) : null}
        {offered.map((c, i) => (
          <Option
            key={rows[i]?.key}
            id={`${list.id}-${i}`}
            on={i === at}
            row={rows[i]}
            list={list}
            i={i}
          >
            <span className="sq-shell-suggest-icon">{chipIcon(c.condition, ctx)}</span>
            <bdi className="sq-menu-label">{marked(c.name, typed?.value ?? "")}</bdi>
            {c.count === undefined ? null : (
              <span className="sq-menu-shortcut">{items(c.count)}</span>
            )}
          </Option>
        ))}
        {said ? (
          <Option id={`${list.id}-0`} on={at === 0} row={rows[0]} list={list} i={0} said>
            <span className="sq-tag sq-shell-search-chip">
              {chipIcon({ type: "color", color: said.color }, ctx)}
              <span className="sq-shell-tag-token-text">Color {said.name}</span>
            </span>
            <bdi className="sq-menu-label">{said.words}</bdi>
            {at === 0 ? (
              <span className="sq-menu-shortcut" aria-hidden="true">
                ↵
              </span>
            ) : null}
          </Option>
        ) : null}
        {managing ? (
          <>
            <div className="sq-menu-separator" role="presentation" />
            <Option
              id={`${list.id}-${offered.length}`}
              on={offered.length === at}
              row={rows[offered.length]}
              list={list}
              i={offered.length}
            >
              {/* No icon (the Inspector's list draws none); the slot keeps the names aligned. */}
              <span className="sq-shell-suggest-icon" style={{ width: 14 }} />
              <span className="sq-menu-label">Manage Tags…</span>
            </Option>
          </>
        ) : null}
        {choosing ? (
          <Option
            id={`${list.id}-${offered.length}`}
            on={offered.length === at}
            row={rows[offered.length]}
            list={list}
            i={offered.length}
          >
            <span className="sq-shell-suggest-icon">
              <Icon icon={CalendarDays} size={14} />
            </span>
            <span className="sq-menu-label">{CHOOSE}</span>
          </Option>
        ) : null}
        {colorChoosing ? (
          <Option
            id={`${list.id}-${offered.length}`}
            on={offered.length === at}
            row={rows[offered.length]}
            list={list}
            i={offered.length}
          >
            <span className="sq-shell-suggest-icon">
              <Icon icon={Palette} size={14} />
            </span>
            <span className="sq-menu-label">{CHOOSE_COLOR}</span>
          </Option>
        ) : null}
        {keptOnes.length > 0 ? (
          <div className="sq-menu-group-label" role="presentation">
            Searches
          </div>
        ) : null}
        {keptOnes.map((s, i) => (
          <Option key={s.id} id={`${list.id}-${i}`} on={i === at} row={rows[i]} list={list} i={i}>
            <SearchMark id={s.id} />
            <bdi className="sq-menu-label">{fullName(s)}</bdi>
          </Option>
        ))}
        {recent.length > 0 ? (
          <div className="sq-menu-group-label sq-shell-suggest-recent" role="presentation">
            Recent
            <button
              type="button"
              className="sq-unbutton sq-shell-suggest-clear sq-reach"
              aria-label="Clear Recent Searches"
              tabIndex={-1}
              onClick={(e) => {
                if (e.detail > 1) return;
                onForgetAll();
                list.setActive(0);
              }}
            >
              Clear
            </button>
          </div>
        ) : null}
        {recent.map((s, j) => {
          const i = keptOnes.length + j;
          return (
            <Option
              key={rows[i]?.key}
              id={`${list.id}-${i}`}
              on={i === at}
              row={rows[i]}
              list={list}
              i={i}
            >
              <Icon icon={History} />
              {s.conditions.map((c) => {
                const name = chipName(c, ctx);
                return (
                  <span key={JSON.stringify(c)} className="sq-tag sq-shell-search-chip">
                    {chipIcon(c, ctx)}
                    <bdi className="sq-shell-tag-token-text">
                      {name === null ? null : chipText(c, name)}
                    </bdi>
                  </span>
                );
              })}
              <bdi className="sq-menu-label">{s.words}</bdi>
              <Tooltip content="Remove from Recent">
                <button
                  type="button"
                  className="sq-unbutton sq-shell-suggest-forget sq-reach"
                  aria-label="Remove from Recent"
                  tabIndex={-1}
                  onClick={(e) => {
                    // Never runs the search; the second click of a double click is not a
                    // second remove.
                    e.stopPropagation();
                    if (e.detail <= 1) onForget(j);
                  }}
                >
                  <Icon icon={X} size={12} />
                </button>
              </Tooltip>
            </Option>
          );
        })}
        {empty ? (
          <>
            {keptOnes.length + recent.length > 0 ? (
              <div className="sq-menu-separator" role="presentation" />
            ) : null}
            <div className="sq-menu-group-label" role="presentation">
              Add a condition
            </div>
            <div className="sq-shell-suggest-forms" role="presentation">
              {FORMS.map((form, j) => {
                const i = keptOnes.length + recent.length + j;
                return (
                  <Option
                    key={form}
                    id={`${list.id}-${i}`}
                    on={i === at}
                    row={rows[i]}
                    list={list}
                    i={i}
                    button
                  >
                    <Icon icon={FORM_ICONS[form]} size={14} />
                    {FORM_LABELS[form]}
                  </Option>
                );
              })}
            </div>
          </>
        ) : null}
      </div>
      {said ? null : (
        <div className="sq-shell-suggest-foot" aria-hidden="true">
          {at < keptOnes.length ? (
            <>
              <Kbd variant="key">↵</Kbd> Search <Kbd variant="key">esc</Kbd> Close
            </>
          ) : at < keptOnes.length + recent.length ? (
            <>
              <Kbd variant="key">↵</Kbd> Search <Kbd variant="key">⌘</Kbd>
              <Kbd variant="key">⌫</Kbd> Remove from Recent <Kbd variant="key">esc</Kbd> Close
            </>
          ) : empty ? (
            <>
              Or type
              {FORMS.map((f) => (
                <Kbd key={f} variant="key">
                  {FORM_TEXT[f]}
                </Kbd>
              ))}
            </>
          ) : typed?.form === "added" ? (
            <>
              <Kbd variant="key">↵</Kbd> Add <Kbd variant="key">↑</Kbd>
              <Kbd variant="key">↓</Kbd> Move
            </>
          ) : (
            <>
              <Kbd variant="key">↵</Kbd> Add <Kbd variant="key">⇥</Kbd> Complete{" "}
              <Kbd variant="key">esc</Kbd> Keep as words
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Option(props: {
  id: string;
  on: boolean;
  row: SearchRow | undefined;
  list: PickList;
  i: number;
  button?: boolean;
  said?: boolean;
  children: ReactNode;
}): ReactElement {
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled by the field.
    // biome-ignore lint/a11y/useFocusableInteractive: focus stays in the field.
    <div
      id={props.id}
      role="option"
      aria-selected={props.on}
      className={
        props.button
          ? "sq-unbutton sq-button sq-shell-suggest-form"
          : `sq-menu-item${props.said ? " sq-shell-suggest-said" : ""}`
      }
      data-variant={props.button ? "neutral" : undefined}
      data-size={props.button ? "sm" : undefined}
      data-highlighted={props.on ? "" : undefined}
      onPointerMove={() => !props.on && props.list.setActive(props.i)}
      // The second click of a double click lands on the row that took this one's place.
      onClick={(e) => e.detail <= 1 && props.row?.choose()}
    >
      {props.children}
    </div>
  );
}
