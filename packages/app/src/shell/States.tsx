// The grid's empty, loading, no-results and error states, the placeholder screens, and a view's
// line under the toolbar.
// DERIVED: the states before board R11-2 are not drawn; they use the quietest form the system
// allows (title type, secondary text, a neutral button), centred in the grid area.
import { Button, Dialog, DialogClose, DialogContent } from "@squurl/ui";
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { TRASH_EMPTY_TEXT } from "./messages.ts";
import { onlyFirstReturn } from "./Trash.tsx";
import type { FixedView } from "./views.ts";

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
  inbox: { title: "Inbox is empty", text: "Items that are in no collection show here." },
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
      // Chips and no words: the built title without its quoted words (round 11, board 3).
      title={text ? `No results for “${text}”` : "No results"}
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
  text: ReactNode;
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

/** The copy a damaged library can go back to, as the failure screen offers it. */
export interface OfferedCopy {
  /** When it was taken, in the person's own words for a day and time. */
  when: string;
  /** Puts it in place; the app then starts again. A rejection closes the question. */
  onOpen(): Promise<void>;
}

const copyLoss = (when: string) =>
  `Saves and changes made after ${when} will not be in the library. Their files stay in the library’s folder, and the damaged library is kept.`;

export function ErrorState({
  title = "The library could not be loaded",
  message,
  onRetry,
  retrying = false,
  onReveal,
  copy,
}: {
  title?: string | undefined;
  message: string;
  onRetry(): void;
  /** "Try again" is starting the app again: busy, and it asks nothing more. */
  retrying?: boolean | undefined;
  /** "Show in Finder": the library's place (a library that did not open, when something is there). */
  onReveal?: (() => void) | undefined;
  /** Only when the database is damaged and a copy passes the check (lane SN1). */
  copy?: OfferedCopy | undefined;
}): ReactElement {
  const [asking, setAsking] = useState(false);
  const retry = (
    <Button
      variant="neutral"
      size="sm"
      aria-disabled={retrying || undefined}
      aria-busy={retrying || undefined}
      onClick={(e) => {
        if (retrying || e.detail > 1) return;
        onRetry();
      }}
      onKeyDown={onlyFirstReturn}
    >
      Try again
    </Button>
  );
  const reveal = onReveal ? (
    <Button
      variant="neutral"
      size="sm"
      onClick={(e) => {
        if (e.detail <= 1) onReveal();
      }}
      onKeyDown={onlyFirstReturn}
    >
      Show in Finder
    </Button>
  ) : null;
  const actions =
    copy || reveal ? (
      <div className="sq-shell-state-actions">
        {copy ? (
          <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
            {`Open the Copy from ${copy.when}`}
          </Button>
        ) : null}
        {retry}
        {reveal}
      </div>
    ) : (
      retry
    );
  return (
    <Message
      title={title}
      role="alert"
      action={
        copy ? (
          <>
            <p className="sq-shell-state-text">{copyLoss(copy.when)}</p>
            {actions}
            <OpenCopyQuestion copy={copy} open={asking} onClose={() => setAsking(false)} />
          </>
        ) : (
          actions
        )
      }
    >
      {message}
    </Message>
  );
}

/** The confirmation before a copy replaces the damaged database; its action acts once. */
export function OpenCopyQuestion({
  copy,
  open,
  onClose,
}: {
  copy: OfferedCopy;
  open: boolean;
  onClose(): void;
}): ReactElement {
  const answered = useRef(false);
  useEffect(() => {
    if (open) answered.current = false;
  }, [open]);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        className="sq-shell-confirm"
        title="Open this copy?"
        description={copyLoss(copy.when)}
        actions={
          <>
            <DialogClose render={<Button variant="neutral">Cancel</Button>} />
            <Button
              variant="ink"
              onClick={() => {
                if (answered.current) return;
                answered.current = true;
                copy.onOpen().catch(() => {
                  answered.current = false;
                  onClose();
                });
              }}
            >
              Open Copy
            </Button>
          </>
        }
      />
    </Dialog>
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
