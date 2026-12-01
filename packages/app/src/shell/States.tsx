// The grid's empty, loading, no-results and error states, the placeholder screens, and what the
// grid says about a view (its line under the toolbar, a card's view count).
// DERIVED: the states before board R11-2 are not drawn; they use the quietest form the system
// allows (title type, secondary text, a neutral button), centred in the grid area.
import { Button, Glass, Icon } from "@squurl/ui";
import { History } from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { TRASH_EMPTY_TEXT } from "./messages.ts";
import { type FixedView, viewedCaption } from "./views.ts";

function Message({
  title,
  children,
  action,
  role,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  role?: "status" | "alert";
}): ReactElement {
  return (
    <div className="sq-shell-state" role={role}>
      <h2 className="sq-shell-state-title">{title}</h2>
      {children ? <p className="sq-shell-state-text">{children}</p> : null}
      {action}
    </div>
  );
}

const EMPTY: Record<FixedView | "collection" | "tag", { title: string; text: string }> = {
  all: { title: "Your library is empty", text: "Drop images here, paste one, or choose Add." },
  rediscover: { title: "Nothing to rediscover yet", text: "Saved items come back here over time." },
  inbox: { title: "Inbox is empty", text: "Items that are in no collection show here." },
  // Board R11-2: in the built form, with no button.
  unsorted: { title: "Everything is in a collection.", text: "" },
  hidden: {
    title: "Nothing is hidden",
    text: "Hidden items stay out of the library until you show them.",
  },
  // Board R11-1 w7: the built title; the line says how long items wait.
  trash: { title: "Trash is empty", text: TRASH_EMPTY_TEXT },
  collection: {
    title: "This collection is empty",
    text: "Select items and choose Add to collection.",
  },
  // DERIVED: a tag view (from the command palette) whose items have all gone.
  tag: { title: "Nothing has this tag", text: "Items you tag show here." },
};

export function EmptyState({ view }: { view: FixedView | "collection" | "tag" }): ReactElement {
  const m = EMPTY[view];
  return (
    <Message title={m.title} role="status">
      {m.text}
    </Message>
  );
}

export function NoResults({
  text,
  onClear,
  onShowAllKinds,
}: {
  text: string;
  onClear(): void;
  /** Kinds are chosen too: a second way out (board R11-2, as chosen). */
  onShowAllKinds?: (() => void) | undefined;
}): ReactElement {
  const clear = (
    <Button variant="neutral" size="sm" onClick={onClear}>
      Clear search
    </Button>
  );
  return (
    <Message
      title={`No results for “${text}”`}
      role="status"
      action={
        onShowAllKinds ? (
          <div className="sq-shell-state-actions">
            {clear}
            <Button variant="neutral" size="sm" onClick={onShowAllKinds}>
              Show all kinds
            </Button>
          </div>
        ) : (
          clear
        )
      }
    >
      Try fewer words, or search another view.
    </Message>
  );
}

/**
 * Board R11-2, w7: nothing of the chosen kinds in this view, and both ways out. In All there is
 * no whole library to look in, so neither that button nor the line that offers it.
 */
export function NoKindResults({
  title,
  onShowAll,
  onSearchLibrary,
}: {
  title: string;
  onShowAll(): void;
  onSearchLibrary?: (() => void) | undefined;
}): ReactElement {
  return (
    <Message
      title={title}
      role="status"
      action={
        <div className="sq-shell-state-actions">
          <Button variant="neutral" onClick={onShowAll}>
            Show all kinds
          </Button>
          {onSearchLibrary ? (
            <Button variant="outline" onClick={onSearchLibrary}>
              Search the library
            </Button>
          ) : null}
        </div>
      }
    >
      {onSearchLibrary ? "Show every kind, or look in the whole library." : null}
    </Message>
  );
}

/**
 * The line under the toolbar that says what a view holds (board R11-2, w3), with an action at its
 * right when the view has one (the Trash's Empty Trash…, board R11-1 w1). It sits in the grid's
 * top inset and moves with the grid's scroll, so the cards never run under its words; focus on
 * its action scrolls the grid back to the top, so the action is never focused out of sight.
 */
export function ViewLine({
  text,
  area,
  action,
}: {
  text: string;
  area: RefObject<HTMLElement | null>;
  action?: ReactNode;
}): ReactElement {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const scroller = area.current?.querySelector<HTMLElement>(".sq-shell-grid");
    const el = line.current;
    if (!scroller || !el) return;
    const follow = () => {
      el.style.transform = `translateY(${-Math.min(scroller.scrollTop, 120)}px)`;
    };
    const reveal = () => {
      if (scroller.scrollTop > 0) scroller.scrollTop = 0;
    };
    follow();
    scroller.addEventListener("scroll", follow, { passive: true });
    el.addEventListener("focusin", reveal);
    return () => {
      scroller.removeEventListener("scroll", follow);
      el.removeEventListener("focusin", reveal);
    };
  }, [area]);
  return (
    <p ref={line} className="sq-shell-view-line">
      {text}
      {action}
    </p>
  );
}

const CARD = ".sq-shell-grid [role='option'][data-idx]";

/**
 * Under Most viewed, the card under the pointer says how often it was viewed (board R11-2, w8),
 * in the card's source-chip recipe at its foot. It lives in that card while the pointer does.
 */
export function ViewedCaption({
  area,
  countAt,
}: {
  area: RefObject<HTMLElement | null>;
  /** The view count of the item at a grid index, once its record has loaded. */
  countAt(idx: number): number | undefined;
}): ReactElement | null {
  const [card, setCard] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const over = (e: PointerEvent) =>
      setCard((e.target as Element | null)?.closest?.<HTMLElement>(CARD) ?? null);
    const leave = () => setCard(null);
    el.addEventListener("pointerover", over);
    el.addEventListener("pointerleave", leave);
    return () => {
      el.removeEventListener("pointerover", over);
      el.removeEventListener("pointerleave", leave);
    };
  }, [area]);
  const text = card?.isConnected ? viewedCaption(countAt(Number(card.dataset.idx)) ?? 0) : null;
  if (!card || !text) return null;
  return createPortal(
    <Glass
      material="chip"
      shape="none"
      className="sq-card-source sq-shell-viewed"
      aria-hidden="true"
    >
      <Icon icon={History} size={14} />
      <span>{text}</span>
    </Glass>,
    card,
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry(): void;
}): ReactElement {
  return (
    <Message
      title="The library could not be loaded"
      role="alert"
      action={
        <Button variant="neutral" size="sm" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      {message}
    </Message>
  );
}

/** Shown only if loading takes a moment (the caption fades in after a delay, in CSS). */
export function LoadingState(): ReactElement {
  return (
    <div className="sq-shell-state sq-shell-loading" role="status">
      <p className="sq-shell-state-text">Loading</p>
    </div>
  );
}

export function PlaceholderScreen({ mode }: { mode: "collections" | "boards" }): ReactElement {
  return mode === "collections" ? (
    <Message title="Collections" role="status">
      The Collections screen is not built yet. Your collections are in the sidebar.
    </Message>
  ) : (
    <Message title="Boards" role="status">
      Boards are not built yet.
    </Message>
  );
}
