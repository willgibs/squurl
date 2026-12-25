// What a person hears of the library's daily copies once they have failed for days, and of a library
// that was mended as it opened: the note at the rail's foot, and the toast that stands in for it
// while the rail is hidden. Settings' row is in Settings.stories.tsx.
import type { BackupState, TransientPlace } from "@squurl/api/types";
import { App, type UpdateState } from "@squurl/app";
import "@squurl/app/styles.css";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";
import { storyHost, storyMediaUrl } from "./fakeHost.ts";

declare global {
  interface Window {
    /**
     * Test hook: how the daily copies are doing from now on, heard as the window comes back, or,
     * when it does not, as the app next asks.
     */
    __backupMock?: { set(backup: BackupState, comesBack?: boolean): void };
    /** Test hook: each time the person was told of what was left out, whether they asked to see it. */
    __toldOfMended?: boolean[];
  }
}

interface Setup {
  backup?: BackupState;
  /** The rail hidden by hand. */
  hidden?: boolean;
  /** Pictures waiting to be read (100 or more shows the reading note). */
  pending?: number;
  place?: TransientPlace;
  /** An update is ready as well. */
  update?: boolean;
  /** Part of the library was left out as it opened. */
  leftOut?: boolean;
  /** The same failure was read in another library. */
  toldElsewhere?: boolean;
}

/** Long enough ago that the story reads the same on any day. */
const FAILED: BackupState = {
  lastAt: "2026-11-02T14:12:00.000Z",
  failing: { since: "2026-11-03T14:13:00.000Z", reason: "no_room", bytesNeeded: 214_300_000 },
};
const SINCE = JSON.stringify(FAILED.failing?.since);
const NO_ACCESS: BackupState = {
  lastAt: "2026-11-02T14:12:00.000Z",
  failing: { since: "2026-11-03T14:13:00.000Z", reason: "no_access" },
};

const READY: UpdateState = {
  phase: "ready",
  reason: null,
  automatic: true,
  current: "1.0",
  available: "1.1",
  lastChecked: "2026-11-13T09:12:00.000Z",
  error: null,
  noteDismissed: false,
  updatedFrom: null,
};

function BackupsStory({
  backup = FAILED,
  hidden = false,
  pending = 0,
  place,
  update = false,
  leftOut = false,
  toldElsewhere = false,
}: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items: 60, seed: 3, agentAccess: true });
    library.analysis.pendingCount = () => pending;
    library.backup = backup;
    library.service.appInfo = {
      version: "1.0.0",
      build: "214",
      ...(place ? { transientPlace: place } : {}),
    };
    window.__backupMock = {
      set(next, comesBack = true) {
        library.backup = next;
        if (comesBack) window.dispatchEvent(new Event("focus"));
      },
    };
    const client = createCoreClient(inProcessTransport(library.connect()));
    const host = storyHost(
      { mediaUrl: storyMediaUrl },
      true,
      {
        ...(hidden ? { "rail.hidden": "true" } : {}),
        ...(toldElsewhere ? { "backups.told": SINCE, "backups.told:lib_another": SINCE } : {}),
      },
      update ? READY : { ...READY, phase: "idle", available: null },
    );
    if (leftOut) {
      host.libraryMended = async () => true;
      host.libraryMendedTold = async (show) => {
        window.__toldOfMended = [...(window.__toldOfMended ?? []), show];
      };
    }
    return { client, host };
  });
  return <App client={env.client} host={env.host} />;
}

export default {
  title: "App/Backups",
  component: BackupsStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof BackupsStory>;
type Story = StoryObj<typeof BackupsStory>;

const SMALL = ["snap-width-720", "snap-height-500"];

/** The disk is too full for a copy. */
export const NoRoom: Story = { args: {} };
/** The longest words, in the window at its smallest, under the reading note. */
export const NoAccessSmall: Story = {
  args: { backup: NO_ACCESS, pending: 1240 },
  tags: SMALL,
};
/** The card of an app in a temporary place waits for it: both would leave the list no room. */
export const WithPlaceSmall: Story = {
  args: { backup: NO_ACCESS, place: "translocated" },
  tags: SMALL,
};
/** None was ever made, for no reason that is known. */
export const NeverMade: Story = {
  args: { backup: { failing: { since: "2026-11-03T14:13:00.000Z", reason: "failed" } } },
};
/** The rail is hidden, and the note with it: a toast that stays. */
export const RailHidden: Story = { args: { hidden: true } };
export const RailHiddenSmall: Story = {
  args: { backup: NO_ACCESS, hidden: true },
  tags: SMALL,
};
/** Part of the library was left out as it opened: said once, before anything else. */
export const LeftOut: Story = { args: { leftOut: true } };
export const LeftOutSmall: Story = {
  args: { leftOut: true, pending: 1240 },
  tags: SMALL,
};
export const LeftOutRailHidden: Story = { args: { leftOut: true, hidden: true } };
/** For the interaction tests: an update is ready too, and waits. */
export const WithUpdate: Story = { args: { update: true }, tags: ["no-snap"] };
/** For the interaction tests: copies work, and an update is ready while the rail is hidden. */
export const RailHiddenWithUpdate: Story = {
  args: { backup: { lastAt: "2026-11-02T14:12:00.000Z" }, hidden: true, update: true },
  tags: ["no-snap"],
};
/** For the interaction tests: what was read in one library is still news in another. */
export const ToldElsewhere: Story = { args: { toldElsewhere: true }, tags: ["no-snap"] };
/** For the interaction tests: copies work. */
export const Quiet: Story = {
  args: { backup: { lastAt: "2026-11-02T14:12:00.000Z" } },
  tags: ["no-snap"],
};
