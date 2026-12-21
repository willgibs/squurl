// Squurl's own updates in the window (round 18, R18-3 B): the note at the rail's foot when an
// update is ready or was not installed, stacked under the reading note, and the toast once after
// an update. The host is the fake one: its state is the story's, and nothing restarts.
import { App, type UpdateState } from "@squurl/app";
import "@squurl/app/styles.css";
import { createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";
import { storyHost, storyMediaUrl } from "./fakeHost.ts";

interface Setup {
  /** The shell's update state, over a ready 1.1. */
  update?: Partial<UpdateState>;
  /** Pictures waiting to be read (100 or more shows the reading note). */
  pending?: number;
}

/** Squurl 1.1 fetched and ready; 1.0 runs. */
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

function UpdatesStory({ update = {}, pending = 0 }: Setup): ReactElement {
  const [env] = useState(() => {
    const library = new MockLibrary({ items: 60, seed: 3, agentAccess: true });
    library.analysis.pendingCount = () => pending;
    const client = createCoreClient(inProcessTransport(library.connect()));
    const host = storyHost({ mediaUrl: storyMediaUrl }, true, {}, { ...READY, ...update });
    return { client, host };
  });
  return <App client={env.client} host={env.host} />;
}

export default {
  title: "App/Updates",
  component: UpdatesStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof UpdatesStory>;
type Story = StoryObj<typeof UpdatesStory>;

/** R18-3 B, w2: the note above Hidden and Trash. */
export const Note: Story = { args: {} };
/** R18-3 B, w6: the update could not be installed. */
export const NoteNotInstalled: Story = {
  args: { update: { phase: "failed", error: "other", current: "1.0.2" } },
};
/** R18-3 B: stacked under the reading note when both show. */
export const NoteAndReading: Story = { args: { pending: 1240 } };
/** A hostile version from the feed: a direction override, a control character, 40 characters. */
export const NoteHostileVersion: Story = {
  args: { update: { available: `\u202E1.1\u0007${"9".repeat(34)}\u202C` } },
};
/** R18-3, What's new B (w8): once after an update, the toast with What's new. */
export const Updated: Story = {
  args: { update: { phase: "idle", available: null, current: "1.1", updatedFrom: "1.0" } },
};
/** For the interaction tests: nothing to say. */
export const Quiet: Story = {
  args: { update: { phase: "idle", available: null } },
  tags: ["no-snap"],
};
