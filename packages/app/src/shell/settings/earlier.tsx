import type { EarlierLibrary } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type EarlierLibraryView, useToast } from "@squurl/ui";
import { type ReactElement, useState } from "react";
import type { HostServices } from "../../host.ts";
import { usePart } from "../../lazy.ts";
import { copyOfChosen } from "../../place/copyOfChosen.ts";
import { earlierWords } from "../../place/words.ts";
import { errorText } from "../messages.ts";
import { smallPart } from "../parts.ts";
import type { OfferedCopy } from "../States.tsx";

/**
 * The libraries that were left for another, with the way back to each; and the question that offers a
 * whole copy of one that turns out to be damaged. The answer takes a moment, so the question is the
 * frame's: it comes whatever page shows by then.
 */
export function useEarlier(
  client: CoreClient,
  host: HostServices,
  earlier: readonly EarlierLibrary[] | undefined,
): { earlier: EarlierLibraryView[] | undefined; question: ReactElement | null } {
  const toasts = useToast();
  const [damaged, setDamaged] = useState<{ why: string; copy: OfferedCopy } | null>(null);
  const [asks, setAsks] = useState(false);
  const Small = usePart(smallPart, damaged !== null);
  const refused = async (why: string, opening: boolean) => {
    const copy = opening ? await copyOfChosen(host) : null;
    if (!copy) return void toasts.add({ title: why });
    setDamaged({ why, copy });
    setAsks(true);
  };
  const row = (one: EarlierLibrary): EarlierLibraryView => {
    const run = (command: "place.openEarlier" | "place.forgetEarlier") => () => {
      client
        .call(command, { id: one.id })
        .catch((error: unknown) => refused(errorText(error), command === "place.openEarlier"));
    };
    const words = earlierWords(one);
    return {
      ...words,
      id: one.id,
      onOpen: one.there ? run("place.openEarlier") : undefined,
      forget: { ...words.forget, onForget: run("place.forgetEarlier") },
    };
  };
  return {
    earlier: earlier?.map(row),
    question:
      damaged && Small ? (
        <Small.OpenCopyQuestion {...damaged} open={asks} onClose={() => setAsks(false)} />
      ) : null,
  };
}
