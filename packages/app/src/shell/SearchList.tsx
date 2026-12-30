// The list under the search field, drawn: what a typed form offers, a color said in plain words, or an
// empty search's recent ones and conditions (searchOptions.ts says which). The field takes the keys.
// A part (parts.ts), since nothing of it is on the first screen.
import { FORM_LABELS, FORM_TEXT, FORMS, type Form, type Typed } from "@squurl/data";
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
import { Fragment, type ReactElement, type ReactNode } from "react";
import { fullName } from "../collections/names.ts";
import { SearchMark } from "../searches/SearchMark.tsx";
import { marked } from "./marked.tsx";
import type { PickList } from "./PickList.tsx";
import { type ChipContext, chipIcon, chipName, chipText } from "./searchChip.tsx";
import { CHOOSE_DATES, type SearchOption } from "./searchOptions.ts";

const FORM_ICONS: Record<Form, LucideIcon> = {
  tag: TagIcon,
  in: Folder,
  kind: Shapes,
  added: CalendarDays,
  color: Palette,
  untagged: TagX,
};
// Kinds and colors say by themselves what they are, so their lists show no title.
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
const items = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;

export interface SearchListProps {
  list: PickList;
  options: readonly SearchOption[];
  /** The highlighted option, -1 for none. */
  at: number;
  ctx: ChipContext;
  typed: Typed | null;
  onChoose(option: SearchOption): void;
  /** Forgets the recent search at this place. */
  onForget(i: number): void;
  onForgetAll(): void;
}

export function SearchList(p: SearchListProps): ReactElement {
  const { options, typed, list } = p;
  const row = (o: SearchOption, i: number) => (
    <Option
      key={keyOf(o, i)}
      id={`${list.id}-${i}`}
      type={o.type}
      on={i === p.at}
      onPoint={() => list.setActive(i)}
      onChoose={() => p.onChoose(o)}
    >
      {inside(o, i, p)}
    </Option>
  );
  const firstForm = options.findIndex((o) => o.type === "form");
  const rows = firstForm < 0 ? options : options.slice(0, firstForm);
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
        {typed && TYPED_TITLES[typed.form] ? <Title>{TYPED_TITLES[typed.form]}</Title> : null}
        {rows.map((o, i) => (
          <Fragment key={keyOf(o, i)}>
            {o.type === options[i - 1]?.type ? null : above(o.type, p)}
            {row(o, i)}
          </Fragment>
        ))}
        {firstForm < 0 ? null : (
          <>
            {firstForm > 0 ? <div className="sq-menu-separator" role="presentation" /> : null}
            <Title>Add a condition</Title>
            <div className="sq-shell-suggest-forms" role="presentation">
              {options.slice(firstForm).map((o, j) => row(o, firstForm + j))}
            </div>
          </>
        )}
      </div>
      {options[0]?.type === "said" ? null : (
        <div className="sq-shell-suggest-foot" aria-hidden="true">
          {foot(options[p.at]?.type, typed)}
        </div>
      )}
    </div>
  );
}

const keyOf = (o: SearchOption, i: number) => (o.type === "kept" ? o.search.id : `${o.type}${i}`);

function Title({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="sq-menu-group-label" role="presentation">
      {children}
    </div>
  );
}

/** What stands over the first option of a type. */
function above(type: SearchOption["type"], p: SearchListProps): ReactNode {
  switch (type) {
    case "manageTags":
      return <div className="sq-menu-separator" role="presentation" />;
    case "kept":
      return <Title>Searches</Title>;
    case "recent":
      return (
        <div className="sq-menu-group-label sq-shell-suggest-recent" role="presentation">
          Recent
          <button
            type="button"
            className="sq-unbutton sq-shell-suggest-clear sq-reach"
            aria-label="Clear Recent Searches"
            tabIndex={-1}
            onClick={(e) => {
              if (e.detail > 1) return;
              p.onForgetAll();
              p.list.setActive(0);
            }}
          >
            Clear
          </button>
        </div>
      );
    default:
      return null;
  }
}

function inside(o: SearchOption, i: number, { at, ctx, typed, onForget }: SearchListProps) {
  switch (o.type) {
    case "value":
      return (
        <>
          <span className="sq-shell-suggest-icon">{chipIcon(o.choice.condition, ctx)}</span>
          <bdi className="sq-menu-label">{marked(o.choice.name, typed?.value ?? "")}</bdi>
          {o.choice.count === undefined ? null : (
            <span className="sq-menu-shortcut">{items(o.choice.count)}</span>
          )}
        </>
      );
    case "said":
      return (
        <>
          <span className="sq-tag sq-shell-search-chip">
            {chipIcon({ type: "color", color: o.said.color }, ctx)}
            <span className="sq-shell-tag-token-text">Color {o.said.name}</span>
          </span>
          <bdi className="sq-menu-label">{o.said.words}</bdi>
          {i === at ? (
            <span className="sq-menu-shortcut" aria-hidden="true">
              ↵
            </span>
          ) : null}
        </>
      );
    case "manageTags":
      return (
        <>
          {/* No icon (the Inspector's list draws none); the slot keeps the names aligned. */}
          <span className="sq-shell-suggest-icon" style={{ width: 14 }} />
          <span className="sq-menu-label">Manage Tags…</span>
        </>
      );
    case "chooseDates":
      return <Chooser icon={CalendarDays}>{CHOOSE_DATES}</Chooser>;
    case "chooseColor":
      return <Chooser icon={Palette}>Choose a Color…</Chooser>;
    case "kept":
      return (
        <>
          <SearchMark id={o.search.id} />
          <bdi className="sq-menu-label">{fullName(o.search)}</bdi>
        </>
      );
    case "recent":
      return (
        <>
          <Icon icon={History} />
          {o.search.conditions.map((c) => {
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
          <bdi className="sq-menu-label">{o.search.words}</bdi>
          <Tooltip content="Remove from Recent">
            <button
              type="button"
              className="sq-unbutton sq-shell-suggest-forget sq-reach"
              aria-label="Remove from Recent"
              tabIndex={-1}
              onClick={(e) => {
                // Never runs the search; the second click of a double click is not a second remove.
                e.stopPropagation();
                if (e.detail <= 1) onForget(i);
              }}
            >
              <Icon icon={X} size={12} />
            </button>
          </Tooltip>
        </>
      );
    case "form":
      return (
        <>
          <Icon icon={FORM_ICONS[o.form]} size={14} />
          {FORM_LABELS[o.form]}
        </>
      );
  }
}

function Chooser({ icon, children }: { icon: LucideIcon; children: string }): ReactElement {
  return (
    <>
      <span className="sq-shell-suggest-icon">
        <Icon icon={icon} size={14} />
      </span>
      <span className="sq-menu-label">{children}</span>
    </>
  );
}

/** The keys that do something with the highlighted option. */
function foot(type: SearchOption["type"] | undefined, typed: Typed | null): ReactNode {
  if (type === "kept")
    return (
      <>
        <Kbd variant="key">↵</Kbd> Search <Kbd variant="key">esc</Kbd> Close
      </>
    );
  if (type === "recent")
    return (
      <>
        <Kbd variant="key">↵</Kbd> Search <Kbd variant="key">⌘</Kbd>
        <Kbd variant="key">⌫</Kbd> Remove from Recent <Kbd variant="key">esc</Kbd> Close
      </>
    );
  if (type === "form")
    return (
      <>
        Or type
        {FORMS.map((f) => (
          <Kbd key={f} variant="key">
            {FORM_TEXT[f]}
          </Kbd>
        ))}
      </>
    );
  if (typed?.form === "added")
    return (
      <>
        <Kbd variant="key">↵</Kbd> Add <Kbd variant="key">↑</Kbd>
        <Kbd variant="key">↓</Kbd> Move
      </>
    );
  return (
    <>
      <Kbd variant="key">↵</Kbd> Add <Kbd variant="key">⇥</Kbd> Complete{" "}
      <Kbd variant="key">esc</Kbd> Keep as words
    </>
  );
}

function Option(props: {
  id: string;
  type: SearchOption["type"];
  on: boolean;
  onPoint(): void;
  onChoose(): void;
  children: ReactNode;
}): ReactElement {
  const isButton = props.type === "form";
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled by the field.
    // biome-ignore lint/a11y/useFocusableInteractive: focus stays in the field.
    <div
      id={props.id}
      role="option"
      aria-selected={props.on}
      className={
        isButton
          ? "sq-unbutton sq-button sq-shell-suggest-form"
          : `sq-menu-item${props.type === "said" ? " sq-shell-suggest-said" : ""}`
      }
      data-variant={isButton ? "neutral" : undefined}
      data-size={isButton ? "sm" : undefined}
      data-highlighted={props.on ? "" : undefined}
      onPointerMove={() => !props.on && props.onPoint()}
      // The second click of a double click lands on the row that took this one's place.
      onClick={(e) => e.detail <= 1 && props.onChoose()}
    >
      {props.children}
    </div>
  );
}
