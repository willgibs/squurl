// The ways from a page that shows no library to one that can be opened: those that were left and are
// there, and the Mac's panel for any other.
import type { EarlierLibrary } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { Button } from "@squurl/ui";
import type { ReactElement } from "react";
import { onlyFirstReturn } from "../shell/keys.ts";
import type { CopiesHost } from "./copyOfChosen.ts";
import { type DamagedChoice, type OpensLibrary, useChoice } from "./useChoice.ts";
import { openWords } from "./words.ts";

interface WaysProps {
  client: CoreClient;
  open: (run: OpensLibrary) => Promise<void>;
  /** One is being opened, and that takes a while. */
  isLong: boolean;
}

/** A button for each library that was left and is there now. */
export function EarlierButtons(
  p: WaysProps & { earlier: readonly EarlierLibrary[] },
): ReactElement | null {
  const others = openWords(p.earlier.filter((one) => one.there));
  if (others.length === 0) return null;
  return (
    <div className="sq-away-others">
      {others.map(({ id, label }) => (
        <Button
          key={id}
          size="sm"
          aria-disabled={p.isLong || undefined}
          onClick={(e) => {
            if (e.detail > 1) return;
            void p.open((begins) => {
              begins();
              return p.client.call("place.openEarlier", { id });
            });
          }}
          onKeyDown={onlyFirstReturn}
        >
          <span>{label}</span>
        </Button>
      ))}
    </div>
  );
}

export function ChooseButton(
  p: WaysProps & { choose: () => Promise<string | null>; quiet?: boolean },
): ReactElement {
  return (
    <Button
      size="sm"
      variant={p.quiet ? "quiet" : "neutral"}
      aria-disabled={p.isLong || undefined}
      onClick={(e) => {
        if (e.detail > 1) return;
        void p.open(async (begins) => {
          const path = await p.choose();
          if (path === null) return;
          begins();
          await p.client.call("place.open", { path });
        });
      }}
      onKeyDown={onlyFirstReturn}
    >
      Choose Library…
    </Button>
  );
}

/**
 * What another one was refused for, and before that that it takes a while. Here from the start, so that
 * a screen reader says what comes in.
 */
export function Said({ children }: { children: string | null }): ReactElement {
  return (
    <p className="sq-away-refused" role="alert">
      {children}
    </p>
  );
}

export interface OtherLibrariesProps {
  earlier: readonly EarlierLibrary[];
  client: CoreClient;
  chooseLibrary: () => Promise<string | null>;
  copies: CopiesHost;
  onDamaged(choice: DamagedChoice): void;
}

/** Below a library that did not open: nobody has to stay with it. */
export function OtherLibraries(p: OtherLibrariesProps): ReactElement {
  const { said, isLong, open } = useChoice(p.copies, p.onDamaged);
  const ways = { client: p.client, open, isLong };
  return (
    <>
      <EarlierButtons {...ways} earlier={p.earlier} />
      <ChooseButton {...ways} choose={p.chooseLibrary} quiet />
      <Said>{said}</Said>
    </>
  );
}
