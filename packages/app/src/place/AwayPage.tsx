// The window while the library is somewhere else: its own words in the middle, and nothing around
// them that needs a library.
import type { EarlierLibrary, LibraryPlace } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { Button, Dialog, DialogClose, DialogContent, Icon } from "@squurl/ui";
import { FolderSearch, HardDrive } from "lucide-react";
import { type ReactElement, useRef, useState } from "react";
import { onlyFirstReturn } from "../shell/keys.ts";
import { errorText } from "../shell/messages.ts";
import { awayWords, newLibraryText, openWords } from "./words.ts";

export interface AwayPageProps {
  place: LibraryPlace;
  /** Those that were left for another. The ones that are there can be opened from here. */
  earlier: readonly EarlierLibrary[];
  client: CoreClient;
  /** The Mac's open panel for a library; absent where there is none. */
  chooseLibrary?: (() => Promise<string | null>) | undefined;
}

export function AwayPage({ place, earlier, client, chooseLibrary }: AwayPageProps): ReactElement {
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  // One thing at a time: what opens a library ends this page.
  const busy = useRef(false);
  const once = async (open: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    setRefused(null);
    try {
      await open();
    } catch (error) {
      setRefused(errorText(error));
    } finally {
      busy.current = false;
    }
  };
  const words = awayWords(place);
  const others = openWords(earlier.filter((one) => one.there));
  return (
    <div className="sq-shell-state sq-away">
      <Icon icon={place.state === "disk_away" ? HardDrive : FolderSearch} size={28} />
      {/* What is said aloud when it changes: the words alone, not what can be pressed below them. */}
      <div className="sq-away-words" role="status">
        <h2 className="sq-shell-state-title">{words.title}</h2>
        <p className="sq-shell-state-text">{words.text}</p>
      </div>
      {/* First what needs no looking for. */}
      {others.length > 0 ? (
        <div className="sq-away-others">
          {others.map(({ id, label }) => (
            <Button
              key={id}
              size="sm"
              onClick={(e) => {
                if (e.detail > 1) return;
                void once(() => client.call("place.openEarlier", { id }));
              }}
              onKeyDown={onlyFirstReturn}
            >
              <span>{label}</span>
            </Button>
          ))}
        </div>
      ) : null}
      <div className="sq-shell-state-actions">
        {chooseLibrary ? (
          <Button
            size="sm"
            onClick={(e) => {
              if (e.detail > 1) return;
              void once(async () => {
                const path = await chooseLibrary();
                if (path !== null) await client.call("place.open", { path });
              });
            }}
            onKeyDown={onlyFirstReturn}
          >
            Choose Library…
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="quiet"
          onClick={() => {
            setRefused(null);
            setAsking(true);
          }}
        >
          New Library…
        </Button>
      </div>
      {/* Here from the start, so that a screen reader says what comes into it. */}
      <p className="sq-away-refused" role="alert">
        {refused}
      </p>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent
          className="sq-shell-confirm"
          title="Make a new library?"
          description={newLibraryText(place)}
          actions={
            <>
              <DialogClose render={<Button>Cancel</Button>} />
              <Button
                variant="ink"
                onClick={() => {
                  setAsking(false);
                  void once(() => client.call("place.openNew", {}));
                }}
              >
                Make New Library
              </Button>
            </>
          }
        />
      </Dialog>
    </div>
  );
}
