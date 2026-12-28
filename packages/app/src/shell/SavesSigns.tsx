// What says where new items go while it is not the Inbox: in the head of the collection they go to, and
// in the Inbox they do not come to. Each ends it on the spot.
import type { Collection } from "@squurl/api/types";
import { Icon } from "@squurl/ui";
import { Inbox } from "lucide-react";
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

/** The Inbox's line: which collection has its place. */
export function SavesElsewhere({
  c,
  onOpen,
  onEnd,
}: {
  c: Collection;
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
        <span className="sq-shell-head-link-name">{fullName(c)}</span>
      </a>
      <Stop label={`Stop Saving New Items to ${displayName(c)}`} onEnd={onEnd} />
    </span>
  );
}
