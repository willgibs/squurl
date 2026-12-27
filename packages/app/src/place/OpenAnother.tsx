// Opening another library while one is in the window: the command that asks the Mac for it, a library
// that Finder gave the app, and the one question before anything changes.
import type { PlaceAboutResult } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { Button, Dialog, DialogClose, DialogContent, useToast } from "@squurl/ui";
import { FolderOpen } from "lucide-react";
import { type ReactElement, useEffect, useEffectEvent, useRef, useState } from "react";
import type { HostServices } from "../host.ts";
import { usePaletteCommands } from "../palette/registry.ts";
import { errorText } from "../shell/messages.ts";
import { OpenCopyQuestion } from "../shell/OpenCopyQuestion.tsx";
import { type AnotherWords, anotherWords } from "./another.ts";
import { type DamagedChoice, useChoice } from "./useChoice.ts";
import type { WhereItIs } from "./usePlace.ts";

export interface OpenAnotherProps {
  client: CoreClient;
  host: Pick<
    HostServices,
    "chooseLibrary" | "givenLibrary" | "onLibraryGiven" | "libraryCopies" | "openLibraryCopy"
  >;
  where: WhereItIs | null;
  /** Clock and time zone for the dates (stories pin both). */
  now?: number;
  timeZone?: string;
}

/**
 * What is asked about and not answered yet. The window begins anew when its own library comes or goes,
 * and the question with it, which stands again then.
 */
const unanswered = new WeakMap<CoreClient, string>();

interface Asked {
  path: string;
  about: PlaceAboutResult;
}

export function OpenAnother({
  client,
  host,
  where,
  now,
  timeZone,
}: OpenAnotherProps): ReactElement {
  const toasts = useToast();
  const [asked, setAsked] = useState<Asked | null>(null);
  const [isAsking, setAsking] = useState(false);
  const [damaged, setDamaged] = useState<DamagedChoice | null>(null);
  const [asksForCopy, setAsksForCopy] = useState(false);
  const choice = useChoice(host, (one) => {
    // Its copy is asked about instead.
    setAsking(false);
    setDamaged(one);
    setAsksForCopy(true);
  });

  // The last that is asked about counts.
  const turn = useRef(0);
  const ask = useEffectEvent(async (path: string) => {
    if (choice.isOpening()) return;
    turn.current += 1;
    const mine = turn.current;
    unanswered.set(client, path);
    try {
      const about = await client.call("place.about", { path });
      if (mine !== turn.current || choice.isOpening()) return;
      choice.forget();
      setAsksForCopy(false);
      setAsked({ path, about });
      setAsking(true);
    } catch (error) {
      if (mine !== turn.current) return;
      unanswered.delete(client);
      toasts.add({ title: errorText(error) });
    }
  });

  const state = where?.place.state;
  const isKnown = state !== undefined && state !== "opening";
  const { givenLibrary, onLibraryGiven } = host;
  useEffect(() => {
    if (!isKnown) return;
    const left = unanswered.get(client);
    if (left !== undefined) void ask(left);
    const take = () => {
      givenLibrary?.().then(
        (path) => {
          if (path !== null) void ask(path);
        },
        () => {},
      );
    };
    take();
    return onLibraryGiven?.(take);
  }, [isKnown, client, givenLibrary, onLibraryGiven]);

  const { chooseLibrary } = host;
  usePaletteCommands([
    {
      id: "library.openAnother",
      label: "Open Another Library…",
      keywords: ["switch", "change", "choose", "disk", "copy", "backup"],
      icon: FolderOpen,
      available: () => chooseLibrary !== undefined && isKnown && !isAsking,
      run: () => {
        chooseLibrary?.().then(
          (path) => {
            if (path !== null) void ask(path);
          },
          // Another panel of the Mac's is open.
          () => {},
        );
      },
      order: 22,
    },
  ]);

  const cancel = useRef<HTMLButtonElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  const words =
    asked && where ? anotherWords(asked.about, where.place, now ?? Date.now(), timeZone) : null;
  return (
    <>
      <Dialog
        open={isAsking && words !== null}
        onOpenChange={(next) => {
          // It is being opened: what is asked is answered.
          if (next || choice.isOpening()) return;
          unanswered.delete(client);
          setAsking(false);
        }}
      >
        <DialogContent
          className="sq-shell-confirm sq-another"
          title={words?.title ?? ""}
          description={words?.text}
          initialFocus={words?.isOlder ? cancel : open}
          actions={
            <>
              <DialogClose
                render={
                  <Button ref={cancel} aria-disabled={choice.isLong || undefined}>
                    Cancel
                  </Button>
                }
              />
              <Button
                ref={open}
                variant="ink"
                aria-disabled={choice.isLong || undefined}
                onClick={() => {
                  if (!asked) return;
                  void choice.open((begins) => {
                    unanswered.delete(client);
                    begins();
                    return client.call("place.open", { path: asked.path }).then(() => {
                      setAsking(false);
                    });
                  });
                }}
              >
                Open
              </Button>
            </>
          }
        >
          {words && words.two.length > 0 ? <TheTwo two={words.two} /> : null}
          <p className="sq-another-said" role="alert">
            {choice.said}
          </p>
        </DialogContent>
      </Dialog>
      {damaged ? (
        <OpenCopyQuestion
          copy={damaged.copy}
          why={damaged.message}
          open={asksForCopy}
          onClose={() => setAsksForCopy(false)}
        />
      ) : null}
    </>
  );
}

/** The copy and the library it is a copy of, one over the other: when each was changed, and where it is. */
function TheTwo({ two }: Pick<AnotherWords, "two">): ReactElement {
  return (
    <dl className="sq-another-two">
      {two.map(({ name, when, where }) => (
        <div key={name}>
          <dt>{name}</dt>
          {when ? <dd className="sq-another-when">{when}</dd> : null}
          <dd className="sq-another-where">{where}</dd>
        </div>
      ))}
    </dl>
  );
}
