import { Pencil, Search, Tag, Trash2, TriangleAlert, X } from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { inRows } from "../inRows.ts";
import { useOneStop } from "../oneStop.ts";
import type { AgentsNotice } from "./AgentsPage.tsx";
import { Button, IconButton } from "./Button.tsx";
import { Kbd } from "./Kbd.tsx";
import { type RenameClose, useRenameField } from "./renameField.ts";
import { SegmentedControl } from "./SegmentedControl.tsx";
import { Tooltip } from "./Tooltip.tsx";
import { Icon } from "./util.tsx";

/** One tag as the page shows it; every word is the host's. */
export interface TagRowView {
  id: string;
  /** The name as the row shows it, cleaned and cut for display; it ends in “…” by its width too. */
  name: string;
  /** The whole name, cleaned for display: the tooltip's and the rename field's. */
  fullName: string;
  /** "212 saves". */
  count: string;
  /** The trash can's tip: "Delete “blue” · 164 items lose it". */
  deleteTip: string;
}

export type TagsOrder = "used" | "name";

export interface TagsPageProps {
  /** The page heading, where focus starts. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** Until the library's tags are read, and when they cannot be, only the header shows. */
  status: "loading" | "ready" | "error";
  /** The library has no tag: the empty box, and no bar. */
  none: boolean;
  /** The tags found, in the order chosen. */
  rows: readonly TagRowView[];
  /** "412 tags"; while finding, "4 of 412". */
  count: string;
  query: string;
  onQuery: (query: string) => void;
  order: TagsOrder;
  onOrder: (order: TagsOrder) => void;
  /** One line in place of the list when finding matches nothing. */
  noMatch?: string | undefined;
  /**
   * Return in the rename field, or leaving it. Answers the sentence to show under the field (after
   * Return it stays open; left, it closes with the old name), or null when the field closes
   * (renamed, unchanged, or refused with a notice).
   */
  onRename: (id: string, text: string) => Promise<string | null>;
  /** The trash can: the row leaves at once and the host offers Undo. */
  onDelete: (id: string) => void;
  notices?: readonly AgentsNotice[];
  onDismissNotice?: (id: string) => void;
}

interface Editing {
  id: string;
  text: string;
}

/** Rename and Delete, on each row. */
const TWO_ACROSS = inRows(2);

/**
 * Settings → Tags: every tag with how many saves carry it, found by the field
 * and ordered Most used or by Name. The pencil (or a double click on the name) renames in the row;
 * the trash can deletes at once, its tip saying how many saves lose the tag. The list scrolls
 * inside the page while the bar stays. ⌘F focuses the field.
 */
export function TagsPage(props: TagsPageProps): ReactElement {
  const id = useId();
  const page = useRef<HTMLElement>(null);
  const find = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  // Where focus goes once the list has drawn: a row's control, else the heading.
  const focusNext = useRef<{ id: string | null; act: "rename" | "delete" } | null>(null);

  useLayoutEffect(() => {
    const next = focusNext.current;
    if (!next) return;
    focusNext.current = null;
    const el = next.id
      ? page.current?.querySelector<HTMLElement>(
          `[data-tag-id="${CSS.escape(next.id)}"] [data-act="${next.act}"]`,
        )
      : null;
    (el ?? page.current?.querySelector<HTMLElement>("h1"))?.focus();
  });

  // ⌘F focuses the field while the page is open; ⌃⌘F is the Mac's full screen.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key.toLowerCase() !== "f" || e.metaKey === e.ctrlKey || e.shiftKey || e.altKey) return;
      if (!find.current) return;
      e.preventDefault();
      e.stopPropagation();
      find.current.focus();
      find.current.select();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  const startEditing = (row: TagRowView) => {
    setEditing({ id: row.id, text: row.fullName });
  };
  const leave = (rowId: string, how: RenameClose) => {
    // Another row's field may have opened meanwhile: only this one closes.
    setEditing((now) => (now?.id === rowId ? null : now));
    // Left by a click or Tab, focus stays where it went; otherwise it goes back to the pencil.
    if (how !== "left") focusNext.current = { id: rowId, act: "rename" };
  };
  const remove = (rowId: string) => {
    const i = props.rows.findIndex((r) => r.id === rowId);
    const holding = page.current?.querySelector(`[data-tag-id="${CSS.escape(rowId)}"]`);
    // Focus in the row, or around it (WebKit gives a clicked button no focus, only the nearest
    // focusable ancestor): it goes to the row that takes this one's place.
    const at = document.activeElement;
    if (holding && (!at || at.contains(holding) || holding.contains(at))) {
      const next = props.rows[i + 1] ?? props.rows[i - 1];
      focusNext.current = { id: next?.id ?? null, act: "delete" };
    }
    if (editing?.id === rowId) setEditing(null);
    props.onDelete(rowId);
  };

  const ready = props.status === "ready";
  return (
    <section ref={page} className="sq-settings-page sq-tags" aria-labelledby={id}>
      <header className="sq-settings-page-header">
        <h1 id={id} ref={props.headingRef} tabIndex={-1} className="sq-settings-title">
          Tags
        </h1>
        <p className="sq-settings-lede">
          Rename or delete the tags on your items. A change reaches every item that carries the tag.
        </p>
      </header>
      {(props.notices ?? []).map((n) => (
        <div
          key={n.id}
          className="sq-settings-panel sq-settings-banner sq-tags-notice"
          role="alert"
        >
          <span className="sq-settings-grow">{n.text}</span>
          <Button variant="neutral" onClick={() => props.onDismissNotice?.(n.id)}>
            Dismiss
          </Button>
        </div>
      ))}
      {!ready ? null : props.none ? (
        <div className="sq-settings-panel sq-capture-empty">
          <Icon icon={Tag} size={22} />
          <h3 className="sq-capture-empty-title">No tags yet</h3>
          <p className="sq-settings-row-detail">
            Add tags to an item in its Inspector or from the selection bar. They are listed here to
            rename or delete.
          </p>
        </div>
      ) : (
        <>
          <div className="sq-tags-bar">
            <label className="sq-tags-find">
              <Icon icon={Search} size={14} />
              <input
                ref={find}
                type="search"
                aria-label="Find a tag"
                placeholder="Find a tag"
                value={props.query}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => props.onQuery(e.target.value)}
                onKeyDown={(e) => {
                  // Escape clears what was typed; with nothing typed it closes Settings.
                  if (e.key === "Escape" && props.query) {
                    e.preventDefault();
                    e.stopPropagation();
                    props.onQuery("");
                  }
                }}
              />
              {props.query ? (
                <button
                  type="button"
                  className="sq-unbutton sq-tags-clear sq-reach"
                  aria-label="Clear Search"
                  onClick={() => {
                    props.onQuery("");
                    find.current?.focus();
                  }}
                >
                  <Icon icon={X} size={10} />
                </button>
              ) : null}
            </label>
            <span className="sq-tags-count">{props.count}</span>
            <SegmentedControl
              className="sq-tags-order"
              label="Order"
              options={[
                { value: "used", label: "Most Used" },
                { value: "name", label: "Name" },
              ]}
              value={props.order}
              onValueChange={(v) => props.onOrder(v as TagsOrder)}
            />
          </div>
          {props.noMatch ? (
            <div className="sq-settings-panel sq-tags-none">
              <p>{props.noMatch}</p>
            </div>
          ) : (
            <TagList>
              {props.rows.map((row) =>
                editing?.id === row.id ? (
                  <RenameRow
                    key={row.id}
                    row={row}
                    editing={editing}
                    onText={(text) => setEditing({ ...editing, text })}
                    onKeep={(text) => props.onRename(row.id, text)}
                    onClose={(how) => leave(row.id, how)}
                  />
                ) : (
                  <TagRow
                    key={row.id}
                    row={row}
                    onRename={() => startEditing(row)}
                    onDelete={() => remove(row.id)}
                  />
                ),
              )}
            </TagList>
          )}
        </>
      )}
    </section>
  );
}

/** One stop of Tab, however many tags: up and down go from tag to tag, left and right between the two. */
function TagList({ children }: { children: ReactNode }): ReactElement {
  const box = useRef<HTMLUListElement>(null);
  useOneStop(box, "[data-act]", TWO_ACROSS);
  return (
    <ul ref={box} className="sq-settings-panel sq-settings-list sq-tags-list">
      {children}
    </ul>
  );
}

function TagRow(props: {
  row: TagRowView;
  onRename: () => void;
  onDelete: () => void;
}): ReactElement {
  const { row } = props;
  const name = useRef<HTMLSpanElement>(null);
  const [tip, setTip] = useState(false);
  return (
    <li className="sq-tags-row" data-tag-id={row.id}>
      {/* The whole name in a tooltip, only when the row ends it in “…”. */}
      <Tooltip
        content={row.fullName}
        open={tip}
        onOpenChange={(next) => {
          const el = name.current;
          const cut = row.fullName !== row.name || (!!el && el.scrollWidth > el.clientWidth);
          setTip(next && cut);
        }}
      >
        {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; the pencil is the keyboard's way. */}
        <span ref={name} className="sq-tags-name" dir="auto" onDoubleClick={props.onRename}>
          {row.name}
        </span>
      </Tooltip>
      <span className="sq-tags-saves">{row.count}</span>
      <span className="sq-tags-acts">
        <IconButton
          label={`Rename “${row.name}”`}
          size={24}
          tone="muted"
          data-act="rename"
          onClick={(e) => e.detail <= 1 && props.onRename()}
        >
          <Icon icon={Pencil} size={15} />
        </IconButton>
        <Tooltip content={row.deleteTip}>
          <IconButton
            label={`Delete “${row.name}”`}
            size={24}
            tone="muted"
            data-act="delete"
            onClick={(e) => e.detail <= 1 && props.onDelete()}
          >
            <Icon icon={Trash2} size={15} />
          </IconButton>
        </Tooltip>
      </span>
    </li>
  );
}

function RenameRow(props: {
  row: TagRowView;
  editing: Editing;
  onText: (text: string) => void;
  onKeep: (text: string) => Promise<string | null>;
  onClose: (how: RenameClose) => void;
}): ReactElement {
  const field = useRef<HTMLInputElement>(null);
  const errorId = useId();
  // Return keeps once (a held Return sends once); Escape leaves the field, never Settings; leaving
  // keeps a name that can be kept, else closes with the old one and no sentence.
  const rule = useRenameField({ keep: props.onKeep, close: props.onClose });
  // The name selected as the field opens.
  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const error = rule.message;
  return (
    <li className="sq-tags-row sq-tags-editing" data-tag-id={props.row.id}>
      <div className="sq-tags-edit">
        <input
          ref={field}
          className="sq-tags-field"
          aria-label={`Rename “${props.row.name}”`}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          value={props.editing.text}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            rule.typed();
            props.onText(e.target.value);
          }}
          onKeyDown={rule.onKeyDown}
          onBlur={rule.onBlur}
        />
        <span className="sq-tags-hint" aria-hidden="true">
          <Kbd variant="key">↵</Kbd>Keep<Kbd variant="key">esc</Kbd>Leave
        </span>
      </div>
      {error ? (
        <p id={errorId} className="sq-tags-error" role="alert">
          <Icon icon={TriangleAlert} size={14} />
          <span>{error}</span>
        </p>
      ) : null}
    </li>
  );
}
