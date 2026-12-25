// The window while the library is somewhere else: its own words in the middle, and nothing around
// them that needs a library.
import type { EarlierLibrary, LibraryPlace } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { Button, Dialog, DialogClose, DialogContent, Icon } from "@squurl/ui";
import { FolderSearch, HardDrive } from "lucide-react";
import { type ReactElement, useState } from "react";
import { ErrorState } from "../shell/States.tsx";
import type { CopiesHost } from "./copyOfChosen.ts";
import { ChooseButton, EarlierButtons, Said } from "./OtherLibraries.tsx";
import { type DamagedChoice, useChoice } from "./useChoice.ts";
import { awayWords, newLibraryText } from "./words.ts";

export interface AwayPageProps {
  place: LibraryPlace;
  /** Those that were left for another. The ones that are there can be opened from here. */
  earlier: readonly EarlierLibrary[];
  client: CoreClient;
  /** The Mac's open panel for a library; absent where there is none. */
  chooseLibrary?: (() => Promise<string | null>) | undefined;
  /** The copies of one that was chosen and is damaged. */
  copies: CopiesHost;
}

export function AwayPage({
  place,
  earlier,
  client,
  chooseLibrary,
  copies,
}: AwayPageProps): ReactElement {
  const [asking, setAsking] = useState(false);
  const [damaged, setDamaged] = useState<DamagedChoice | null>(null);
  const { said, isLong, forget, open } = useChoice(copies, setDamaged);
  const ways = { client, open, isLong };
  if (damaged) return <ErrorState {...damaged} onBack={() => setDamaged(null)} />;
  const words = awayWords(place);
  return (
    <div className="sq-shell-state sq-away">
      <Icon icon={place.state === "disk_away" ? HardDrive : FolderSearch} size={28} />
      {/* What is said aloud when it changes: the words alone, not what can be pressed below them. */}
      <div className="sq-away-words" role="status">
        <h2 className="sq-shell-state-title">{words.title}</h2>
        <p className="sq-shell-state-text">{words.text}</p>
      </div>
      {/* First what needs no looking for. */}
      <EarlierButtons {...ways} earlier={earlier} />
      <div className="sq-shell-state-actions">
        {chooseLibrary ? <ChooseButton {...ways} choose={chooseLibrary} /> : null}
        <Button
          size="sm"
          variant="quiet"
          aria-disabled={isLong || undefined}
          onClick={() => {
            if (isLong) return;
            forget();
            setAsking(true);
          }}
        >
          New Library…
        </Button>
      </div>
      <Said>{said}</Said>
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
                  void open((begins) => {
                    begins();
                    return client.call("place.openNew", {});
                  });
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
