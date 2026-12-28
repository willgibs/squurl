// What a collection's head says beside its count. Where new items go while it is not the Inbox: in the head of the collection they go to, and
// in the Inbox they do not come to. Each ends it on the spot.
import type { Collection } from "@squurl/api/types";
import { Icon } from "@squurl/ui";
import { EyeOff, Inbox } from "lucide-react";
import type { ReactElement } from "react";
import { displayName, fullName } from "../collections/names.ts";
import { SAVES_HERE } from "./messages.ts";
import { collectionView } from "./views.ts";

function Stop({ label, onEnd }: { label: string; onEnd(): void }): ReactElement {
  return (
    <button
      type="button"
      className="sq-unbutton sq-shell-head-link sq-saves-stop"
      aria-label={label}
      // The second click of a double click would press what comes in its place.
      onClick={(e) => e.detail <= 1 && onEnd()}
    >
      Stop
    </button>
  );
}

export function SavesHere({ onEnd }: { onEnd(): void }): ReactElement {
  return (
    <span className="sq-saves">
      <Icon icon={Inbox} size={14} />
      <span>{SAVES_HERE}</span>
      <Stop label="Stop Saving New Items Here" onEnd={onEnd} />
    </span>
  );
}

/** In the head of a hidden collection: that it is, or with which one, and what brings it back. */
export function HiddenSign(p: {
  /** The one it lies in. */
  with: Collection | undefined;
  onUnhide: (() => void) | undefined;
}): ReactElement {
  const { onUnhide } = p;
  return (
    <span className="sq-saves">
      {/* Alone at the top level its name says it already: "Hidden / Northlight". */}
      {onUnhide && !p.with ? null : (
        <>
          <Icon icon={EyeOff} size={14} />
          <span>{onUnhide || !p.with ? "Hidden" : `Hidden with ${displayName(p.with)}`}</span>
        </>
      )}
      {onUnhide ? (
        <button
          type="button"
          className="sq-unbutton sq-shell-head-link sq-saves-stop"
          data-alone={p.with ? undefined : ""}
          onClick={(e) => e.detail <= 1 && onUnhide()}
        >
          Unhide
        </button>
      ) : null}
    </span>
  );
}

/** The Inbox's line: which collection has its place. A hidden one is not named there. */
export function SavesElsewhere({
  c,
  isHidden,
  onOpen,
  onEnd,
}: {
  c: Collection;
  isHidden: boolean;
  onOpen(): void;
  onEnd(): void;
}): ReactElement {
  return (
    <span className="sq-saves">
      {/* The space is for whoever hears or copies it; the row has its own gaps. */}
      <span className="sq-saves-words">New items go to </span>
      <a
        href={`#${collectionView(c.id)}`}
        className="sq-shell-head-link sq-saves-to"
        draggable={false}
        onClick={(e) => {
          e.preventDefault();
          onOpen();
        }}
      >
        <span className="sq-shell-head-link-name">
          {isHidden ? "a hidden collection" : fullName(c)}
        </span>
      </a>
      <Stop
        label={`Stop Saving New Items to ${isHidden ? "a Hidden Collection" : displayName(c)}`}
        onEnd={onEnd}
      />
    </span>
  );
}
