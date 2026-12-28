// The bar under the save: what Return does, and the field that finds a collection or names one.
import type { Collection } from "@squurl/api/types";
import type { SortingSave } from "@squurl/data";
import { Button, Glass, Icon, Kbd } from "@squurl/ui";
import { Check, CornerDownLeft, FolderPlus, Plus, Search } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { CollectionPicture } from "../collections/CollectionPicture.tsx";
import { CutName } from "../collections/CutName.tsx";
import { displayName, fullName, typedName } from "../collections/names.ts";
import { focusIsFree } from "../shell/focus.ts";
import { type PickOption, usePickList } from "../shell/PickList.tsx";
import { PickListBox } from "../shell/PickListBox.tsx";
import { railOrder } from "../shell/Rail.tsx";
import { runWords } from "../shell/source.ts";
import type { SortPageProps } from "./SortPage.tsx";
import type { SortSession, SortView } from "./session.ts";
import { ONE_BY_ONE } from "./words.ts";

const RETURN = (
  <Kbd variant="key" aria-hidden="true">
    <Icon icon={CornerDownLeft} size={12} />
  </Kbd>
);

/**
 * With nothing offered Return opens the list. Pressed again before this long it is the rhythm of
 * the saves before, or a double press, and not an answer to a list nobody has read yet.
 */
const LIST_READ_MS = 400;

/** What became of the save by another hand while it stood on the stage. */
const ELSEWHERE = {
  trashed: "This item is in the Trash now.",
  hidden: "This item is hidden now.",
  deleted: "This item was deleted.",
} as const;

export function SortBar(
  p: SortPageProps & {
    current: SortingSave;
    /** What stands over the bar: the pictures of a run. */
    children: ReactNode;
  },
): ReactElement {
  const { session, view, current, collections } = p;
  const { place } = current;
  // With no collection yet there is only one thing to do: name the first.
  const naming = view.field === "name" || (collections.length === 0 && place === "inbox");
  const finding = view.field === "find" && !naming && (place === "inbox" || place === "filed");
  let inside: ReactNode;
  if (place === "trashed" || place === "hidden" || place === "deleted") {
    inside = (
      <>
        <span className="sq-sort-said" role="status">
          {ELSEWHERE[place]}
        </span>
        <Next session={session} />
      </>
    );
  } else if (naming) {
    inside = (
      <NameField session={session} first={collections.length === 0} asked={view.field === "name"} />
    );
  } else inside = <Actions view={view} current={current} session={session} />;
  // A new save is a new bar: a field left open, or its words, never carry over to it.
  return (
    <div className="sq-sort-bar">
      {p.children}
      {finding ? (
        <FindField key={current.id} {...p} />
      ) : (
        <Glass key={current.id} className="sq-sort-bar-glass">
          {inside}
        </Glass>
      )}
    </div>
  );
}

function Next({ session }: { session: SortSession }): ReactElement {
  return (
    <Button variant="quiet" aria-keyshortcuts="Enter" onClick={() => session.pass()}>
      Next
      {RETURN}
    </Button>
  );
}

function Actions({
  view,
  current,
  session,
}: {
  view: SortView;
  current: SortingSave;
  session: SortSession;
}): ReactElement {
  const { offer } = view;
  const filed = current.place === "filed";
  const first = filed ? (
    <Next session={session} />
  ) : offer ? (
    <Button
      variant="ink"
      className="sq-sort-offer"
      aria-label={`Add to ${displayName(offer)}`}
      aria-keyshortcuts="Enter"
      onClick={(e) => e.detail <= 1 && session.add(offer.id)}
    >
      <CollectionPicture id={offer.id} />
      <span className="sq-sort-offer-name">
        <CutName name={fullName(offer)} />
      </span>
      {RETURN}
    </Button>
  ) : null;
  const many = current.ids.length > 1;
  return (
    <>
      {many ? (
        <span className="sq-sort-said sq-sort-many">
          {runWords(current.ids.length, undefined)}
          {current.app ? <span className="sq-sort-app"> of {current.app}</span> : null}
        </span>
      ) : null}
      {first}
      <Button
        variant="quiet"
        aria-keyshortcuts={first ? "C" : "Enter"}
        onClick={() => session.choose()}
      >
        {first ? (
          "Choose…"
        ) : (
          <span>
            Choose<span className="sq-sort-wide"> a Collection</span>…
          </span>
        )}
        {first ? (
          <Kbd variant="key" aria-hidden="true">
            C
          </Kbd>
        ) : (
          RETURN
        )}
      </Button>
      {many && !filed ? (
        <Button
          variant="quiet"
          aria-keyshortcuts="O"
          onClick={(e) => e.detail <= 1 && session.takeApart()}
        >
          {ONE_BY_ONE}
          <Kbd variant="key" aria-hidden="true">
            O
          </Kbd>
        </Button>
      ) : null}
    </>
  );
}

/** Names a new collection for the save. The first of all is asked for without being opened. */
function NameField({
  session,
  first,
  asked,
}: {
  session: SortSession;
  first: boolean;
  /** A key asked for it: one that was left has the focus again. */
  asked: boolean;
}): ReactElement {
  const [name, setName] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useFieldFocus(field);
  useLayoutEffect(() => {
    if (asked) field.current?.focus({ preventScroll: true });
  }, [asked]);
  const ready = typedName(name) !== "";
  const make = () => ready && session.create(typedName(name));
  return (
    <>
      <label className="sq-sort-field">
        <Icon icon={FolderPlus} />
        <input
          ref={field}
          aria-label="Name of the new collection"
          placeholder={first ? "Name your first collection" : "Name the new collection"}
          value={name}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (e.key === "Enter") {
              e.preventDefault();
              if (!e.repeat) make();
            } else if (e.key === "Escape") leaveField(e, session, "name");
          }}
          onBlur={() => session.closeField("name")}
        />
      </label>
      <Button
        variant="ink"
        aria-disabled={!ready || undefined}
        // The field keeps the focus: a press on a button that waits for words takes nothing.
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => e.detail <= 1 && make()}
      >
        New Collection
        {RETURN}
      </Button>
    </>
  );
}

/** Finds a collection by typing: where similar ones are first, then all, then a new one. */
function FindField({
  session,
  view,
  current,
  collections,
}: SortPageProps & { current: SortingSave }): ReactElement {
  const [text, setText] = useState("");
  /** When the list was first seen: on a busy Mac that can be long after it was made. */
  const seen = useRef<number | null>(null);
  useEffect(() => {
    const see = () => {
      seen.current ??= performance.now();
    };
    const frame = requestAnimationFrame(see);
    // A covered window draws no frames.
    const timer = setTimeout(see, LIST_READ_MS);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, []);
  const list = usePickList();
  const field = useRef<HTMLInputElement>(null);
  useFieldFocus(field);

  const all = railOrder(collections);
  const typed = text.trim().toLowerCase();
  const found = all.filter((c) => fullName(c).toLowerCase().includes(typed));
  const likely = typed ? [] : current.likely.flatMap((l) => all.find((c) => c.id === l.id) ?? []);
  const others = found.filter((c) => !likely.includes(c));
  // Names and words that begin with what was typed come before those that only hold it.
  if (typed) others.sort((a, b) => begins(b, typed) - begins(a, typed));
  const row = (c: Collection, group?: string): PickOption => ({
    key: c.id,
    ...(group ? { group } : {}),
    lead: <CollectionPicture id={c.id} />,
    label: <CutName name={fullName(c)} typed={text} />,
    name: displayName(c),
    ...(current.collections.includes(c.id)
      ? { selected: true, trail: <Icon icon={Check} size={14} /> }
      : {}),
    // Shift keeps the save on the stage here too, as it does with a digit.
    choose: (by) => session.add(c.id, by.shiftKey),
  });
  const exact = all.some((c) => fullName(c).toLowerCase() === typed);
  const name = typedName(text);
  const options: PickOption[] = [
    ...likely.map((c, i) => row(c, i === 0 ? (current.likelyHeading ?? undefined) : undefined)),
    ...others.map((c, i) => row(c, i === 0 && likely.length > 0 ? "Others" : undefined)),
    ...(exact
      ? []
      : [
          {
            key: "new",
            rule: found.length > 0,
            lead: <Icon icon={Plus} size={14} />,
            label: name ? `New Collection “${displayName({ name })}”` : "New Collection…",
            choose: () => (name ? session.create(name) : session.choose("name")),
          } satisfies PickOption,
        ]),
  ];
  return (
    <div className="sq-sort-pair">
      <PickListBox list={list} options={options} label="Collections" className="sq-sort-list" />
      <Glass className="sq-sort-bar-glass">
        <label className="sq-sort-field">
          <Icon icon={Search} />
          <input
            ref={field}
            placeholder="Find a collection"
            aria-label="Find a collection"
            value={text}
            autoComplete="off"
            spellCheck={false}
            {...list.fieldProps(options, true)}
            onChange={(e) => {
              setText(e.target.value);
              list.setActive(0);
            }}
            onBlur={() => session.closeField("find")}
            onKeyDown={(e) => {
              if (composing(e)) return;
              // By when the key was pressed: it can have waited in line until the list was there.
              const unread = seen.current === null || e.timeStamp - seen.current < LIST_READ_MS;
              if (e.key === "Enter" && unread && !view.offer && !typed) {
                e.preventDefault();
                return;
              }
              if (list.onKey(e, options)) return;
              if (e.key === "Escape") leaveField(e, session, "find");
            }}
          />
        </label>
      </Glass>
    </div>
  );
}

/** 2 when the name begins with what was typed, 1 when a word in it does, else 0. */
function begins(c: Collection, typed: string): number {
  const name = fullName(c).toLowerCase();
  if (name.startsWith(typed)) return 2;
  return name.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(typed)) ? 1 : 0;
}

/** An input method is still writing a word: its Return and Escape are its own. */
const composing = (e: KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229;

/** Escape leaves the field, not Sort: the keys are the save's again. */
function leaveField(
  e: KeyboardEvent<HTMLInputElement>,
  session: SortSession,
  field: "find" | "name",
): void {
  e.preventDefault();
  e.stopPropagation();
  session.closeField(field);
  e.currentTarget.blur();
}

/** The field takes the focus as it comes, and gives it back to the stage as it goes. */
function useFieldFocus(field: { current: HTMLInputElement | null }): void {
  useLayoutEffect(() => {
    field.current?.focus({ preventScroll: true });
    // The stage takes the focus as it opens, in the same moment as the first save's bar comes.
    const frame = requestAnimationFrame(() => {
      if (document.activeElement?.matches(".sq-morph")) {
        field.current?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [field]);
  useEffect(
    () => () => {
      requestAnimationFrame(() => {
        if (!focusIsFree()) return;
        document.querySelector<HTMLElement>(".sq-morph[data-open]")?.focus({ preventScroll: true });
      });
    },
    [],
  );
}
