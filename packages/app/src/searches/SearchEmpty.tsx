// What a kept search's page says where it shows nothing.
import type { KeptSearch } from "@squurl/api/types";
import { Button } from "@squurl/ui";
import type { ReactElement } from "react";
import { Message } from "../shell/States.tsx";
import { goneWord } from "./words.ts";

/** It asks for something that was deleted: why nothing is found, and the way out. */
export function GoneCondition(p: { kept: KeptSearch; onLeaveOut(): void }): ReactElement {
  const what = goneWord(p.kept);
  return (
    <Message
      title={`This search asks for a deleted ${what}`}
      role="status"
      action={
        <Button variant="neutral" size="sm" onClick={p.onLeaveOut}>
          Search Without It
        </Button>
      }
    >
      {what === "picture"
        ? "There is nothing left to look alike, so nothing is found."
        : "Nothing can have it, so nothing is found."}
    </Message>
  );
}

/** A newer Squurl made it, with something this one does not know. */
export function NewerSearch(p: { onLeaveOut: (() => void) | undefined }): ReactElement {
  return (
    <Message
      title="This search needs a newer Squurl"
      role="status"
      action={
        p.onLeaveOut ? (
          <Button variant="neutral" size="sm" onClick={p.onLeaveOut}>
            Search Without It
          </Button>
        ) : undefined
      }
    >
      It asks for something this version does not know, so nothing is found.
    </Message>
  );
}

export function NothingYet(): ReactElement {
  return (
    <Message title="Nothing fits this search yet" role="status">
      Whatever fits it shows here by itself.
    </Message>
  );
}
