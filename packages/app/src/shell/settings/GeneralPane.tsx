import {
  type AnyAppRowProps,
  type EarlierLibraryView,
  GeneralPage,
  type UpdatesGroupView,
} from "@squurl/ui";
import type { ReactElement } from "react";
import type { HostServices, TextSize } from "../../host.ts";
import { paletteCommands } from "../../palette/registry.ts";
import type { WhereItIs } from "../../place/usePlace.ts";
import { PREFERENCES } from "../../preferences.ts";
import { useAppearance } from "../appearance.ts";
import { backupLine } from "../backupWords.ts";
import { useHostChoice } from "../hostChoice.ts";
import { sizeWords } from "../librarySize.ts";
import { ACTIVITY_KEPT_LINE, libraryContents, TRASH_KEPT_LINE } from "../settingsWords.ts";
import { textSizesFor } from "../textSizes.ts";
import { useUpdateState } from "../updates.ts";
import { noUpdates, type UpdateAction, updatesWords } from "../updateWords.ts";
import type { SettingsFacts } from "./facts.ts";
import { type PaneProps, useKeptFocus, Waiting } from "./pane.tsx";

export function GeneralPane({
  host,
  open,
  heading,
  now,
  timeZone,
  facts,
  where,
  earlier,
  itemCount,
  inboxCount,
  anyApp,
  onWhatsNew,
}: PaneProps & {
  facts: SettingsFacts;
  where: WhereItIs | null;
  earlier: EarlierLibraryView[] | undefined;
  itemCount: number | null;
  inboxCount: number | null;
  anyApp: AnyAppRowProps | undefined;
  onWhatsNew: () => void;
}): ReactElement {
  useKeptFocus({ open, heading });
  const [appearance, chooseAppearance] = useAppearance(host.setAppearance);
  const [textSize, chooseTextSize] = useHostChoice(PREFERENCES.textSize, host.setTextSize);
  const update = useUpdateState(host);
  // Then there is nothing of it to show in Finder.
  const isMissing = where?.place.state === "disk_away" || where?.place.state === "not_there";
  const revealLibrary = host.revealLibrary;
  return (
    <>
      <GeneralPage
        headingRef={heading}
        location={facts.storage?.displayPath ?? where?.place.displayPath ?? null}
        // A refused reveal says nothing: there are no words for it.
        onShowLocation={
          revealLibrary && !isMissing ? () => void revealLibrary().catch(() => {}) : undefined
        }
        onOpenAnother={
          host.chooseLibrary ? () => paletteCommands.run("library.openAnother") : undefined
        }
        earlier={earlier}
        contents={itemCount === null ? null : libraryContents(itemCount, inboxCount)}
        size={sizeWords(facts.storage)}
        appearance={{ value: appearance, onChange: chooseAppearance }}
        textSize={
          host.setTextSize && {
            sizes: textSizesFor(window.screen, textSize),
            value: textSize,
            onChange: (percent) => chooseTextSize(percent as TextSize),
          }
        }
        trashLine={TRASH_KEPT_LINE}
        activityLine={ACTIVITY_KEPT_LINE}
        backupLine={backupLine(facts.library?.backup, now ?? Date.now(), timeZone)}
        anyApp={anyApp}
        updates={updatesGroup(
          host.updates,
          // With no host for updates, this build does not check.
          host.updates ? update : noUpdates(facts.info?.version ?? ""),
          now ?? Date.now(),
          timeZone,
          onWhatsNew,
        )}
      />
      <Waiting
        until={
          facts.storage !== undefined &&
          facts.library !== undefined &&
          (!host.updates || update !== undefined)
        }
      />
    </>
  );
}

function updatesGroup(
  updates: HostServices["updates"],
  state: ReturnType<typeof useUpdateState>,
  now: number,
  timeZone: string | undefined,
  whatsNew: () => void,
): UpdatesGroupView | undefined {
  if (!state) return undefined;
  const words = updatesWords(state, now, timeZone);
  const send = (go: () => Promise<void>) => void go().catch(() => {});
  const press: Record<UpdateAction["does"], () => void> = {
    check: () => updates && send(() => updates.check()),
    restart: () => updates && send(() => updates.restart()),
    whatsNew,
  };
  return {
    status: {
      ...words.status,
      actions: words.status.actions.map(({ does, ...a }) => ({ ...a, onPress: press[does] })),
    },
    statusFirst: words.first,
    automatic:
      words.automatic === null || !updates
        ? undefined
        : { on: words.automatic, onChange: (on) => send(() => updates.setAutomatic(on)) },
  };
}
