// The grid's empty, loading, no-results and error states, and a view's line under the toolbar. They
// use the quietest form the system allows (title type, secondary text, a neutral button), centered
// in the grid area.
import { Button, Icon } from "@squurl/ui";
import { GalleryVerticalEnd } from "lucide-react";
import { type ReactElement, type ReactNode, type RefObject, useRef, useState } from "react";
import { type LazyPart, usePart } from "../lazy.ts";
import { useGridScroll } from "./headScroll.ts";
import { onlyFirstReturn } from "./keys.ts";
import { noResultsTitle, OPENING_TEXT, TRASH_EMPTY_TEXT, unreadColorText } from "./messages.ts";
import { smallPart } from "./parts.ts";
import type { FixedView } from "./views.ts";

export function Message({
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

/** The views that say they are empty here; an empty All shows the start (Start.tsx). */
type EmptyKind = Exclude<FixedView, "all"> | "collection" | "tag";

const EMPTY: Record<EmptyKind, { title: string; text: string }> = {
  inbox: { title: "The Inbox is empty", text: "Items that are in no collection show here." },
  hidden: {
    title: "Nothing is hidden",
    text: "Hidden items stay out of the library until you unhide them.",
  },
  // The line says how long items wait.
  trash: { title: "The Trash is empty", text: TRASH_EMPTY_TEXT },
  collection: {
    title: "This collection is empty",
    text: "Select items and choose Add to Collection.",
  },
  // A tag view (from the command palette) whose items have all gone.
  tag: { title: "Nothing has this tag", text: "Items you tag show here." },
};

export function EmptyState({
  view,
  onRediscover,
}: {
  view: EmptyKind;
  /** The Inbox, emptied: a few old saves to look at, where the library has any. */
  onRediscover?: (() => void) | undefined;
}): ReactElement {
  const m = EMPTY[view];
  return (
    <Message
      title={m.title}
      role="status"
      action={
        view === "inbox" && onRediscover ? (
          <Button
            variant="neutral"
            size="sm"
            icon={<Icon icon={GalleryVerticalEnd} size={14} />}
            onClick={onRediscover}
          >
            Rediscover
          </Button>
        ) : undefined
      }
    >
      {m.text}
    </Message>
  );
}

export function NoResults({
  text,
  unreadColor,
  onClear,
  onShowAllKinds,
}: {
  text: string;
  /** The words end in a `color:` that is no color (`unreadColor`): the line says what works. */
  unreadColor?: string | null | undefined;
  onClear(): void;
  /** Kinds are chosen too: a second way out. */
  onShowAllKinds?: (() => void) | undefined;
}): ReactElement {
  const clear = (
    <Button variant="neutral" size="sm" onClick={onClear}>
      Clear Search
    </Button>
  );
  return (
    <Message
      // Said by useFoundSaid.ts: words that come together with their region are not always read.
      title={noResultsTitle(text)}
      action={
        onShowAllKinds ? (
          <div className="sq-shell-state-actions">
            {clear}
            <Button variant="neutral" size="sm" onClick={onShowAllKinds}>
              Show All Kinds
            </Button>
          </div>
        ) : (
          clear
        )
      }
    >
      {unreadColor ? unreadColorText(unreadColor) : "Try fewer words, or search another view."}
    </Message>
  );
}

/**
 * Nothing of the chosen kinds in this view, and both ways out. In All there is no whole library to
 * look in, so neither that button nor the line that offers it.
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
      action={
        <div className="sq-shell-state-actions">
          <Button variant="neutral" onClick={onShowAll}>
            Show All Kinds
          </Button>
          {onSearchLibrary ? (
            <Button variant="outline" onClick={onSearchLibrary}>
              Search the Library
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
 * The line under the toolbar that says what a view holds, with an action at its right when the view
 * has one (the Trash's Empty Trash…). It sits in the grid's top inset and moves with the grid's
 * scroll, so the cards never run under its words; focus on its action scrolls the grid back to the
 * top, so the action is never focused out of sight.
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
  useGridScroll(line, area);
  return (
    <p ref={line} className="sq-shell-view-line">
      {text}
      {action}
    </p>
  );
}

/** The copy a damaged library can go back to, as the failure screen offers it. */
export interface OfferedCopy {
  /** When it was taken, as a sentence has it. */
  when: string;
  /** What its button says. */
  label: string;
  /** What the page says of it: when it was taken, and what came after. */
  text: string;
  /** Puts it in place, and the library opens with it. A rejection closes the question. */
  onOpen(): Promise<void>;
}

export interface ErrorStateProps {
  message: string;
  onRetry?: (() => void) | undefined;
  /** "Go Back", for a library that was chosen somewhere, in place of trying again. */
  onBack?: (() => void) | undefined;
  /** "Try Again" is starting the app again: busy, and it asks nothing more. */
  retrying?: boolean | undefined;
  /** "Show in Finder": the library's place (a library that did not open, when something is there). */
  onReveal?: (() => void) | undefined;
  /** Only when the database is damaged and a copy passes the check. */
  copy?: OfferedCopy | undefined;
  /** It was open in this window before. */
  wasOpen?: boolean | undefined;
  /** The ways to another library; null while they are on their way. */
  others?: ReactNode;
}

export function ErrorState({
  message,
  onRetry,
  onBack,
  retrying = false,
  onReveal,
  copy,
  wasOpen = false,
  others,
}: ErrorStateProps): ReactElement {
  const [asking, setAsking] = useState(false);
  // The copy is the way out: beside it the others stand back.
  const beside = copy ? "quiet" : "neutral";
  const Small = usePart(smallPart, asking);
  const retry = (
    <Button
      variant={beside}
      size="sm"
      aria-disabled={retrying || undefined}
      aria-busy={retrying || undefined}
      onClick={(e) => {
        if (retrying || e.detail > 1) return;
        (onBack ?? onRetry)?.();
      }}
      onKeyDown={onlyFirstReturn}
    >
      {onBack ? "Go Back" : "Try Again"}
    </Button>
  );
  const reveal = onReveal ? (
    <Button
      variant={beside}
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
          <Button variant="ink" size="sm" onClick={() => setAsking(true)}>
            {copy.label}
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
      title={wasOpen ? "The library was closed" : "The library could not be opened"}
      role="alert"
      action={
        <>
          {copy ? <p className="sq-shell-state-text">{copy.text}</p> : null}
          {actions}
          {copy && Small ? (
            <Small.OpenCopyQuestion copy={copy} open={asking} onClose={() => setAsking(false)} />
          ) : null}
          {/* Here from the start and quiet: what comes into it is not read out with the words above. */}
          {others === undefined ? null : (
            <div className="sq-state-others" aria-live="off">
              {others}
            </div>
          )}
        </>
      }
    >
      {message}
    </Message>
  );
}

/**
 * Shown only if loading takes a moment (the caption fades in after a delay, in CSS). It is `silent`
 * between one search and the next: what that finds is what is said. `opening`: it is the library that
 * is on its way, which takes long when it is very large and has to be looked through or brought up to
 * date.
 */
export function LoadingState({
  silent = false,
  opening = false,
}: {
  silent?: boolean;
  opening?: boolean;
}): ReactElement {
  return (
    <div
      className="sq-shell-state sq-shell-loading"
      role={silent ? undefined : "status"}
      data-opening={opening ? "" : undefined}
    >
      <p className="sq-shell-state-text">{opening ? OPENING_TEXT : "Loading"}</p>
    </div>
  );
}

/** In a page's place while its part (parts.ts) is on its way, or could not be fetched. */
export function PageComing({ part }: { part: LazyPart<unknown> }): ReactElement {
  if (!part.failed()) return <LoadingState />;
  return (
    <Message title="This page could not be opened" role="alert">
      Squurl is trying again.
    </Message>
  );
}
