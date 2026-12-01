import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, useState } from "react";
import { type PairingLevel, PairingPanel } from "../components/PairingPanel.tsx";
import { ArtGrid } from "./art.tsx";

// Recipes §15, board R4-Pairing option B. The panel over a library-like grid, as drawn; every
// state is static (open, no answer handlers) so the matrix catches any drift.

interface Args {
  name?: string;
  kind?: string;
  /** The file asking; null for a request without one. */
  path?: string | null;
  nameInUse?: boolean;
  level?: PairingLevel;
  busy?: boolean;
  previewRow?: { level: PairingLevel; state: "hover" | "focus" };
}

function Pairing({
  name = "Claude Desktop",
  kind = "agent",
  path = "/Applications/Claude.app/Contents/MacOS/Claude",
  nameInUse = false,
  level: initial = "read",
  busy = false,
  previewRow,
}: Args): ReactElement {
  const [level, setLevel] = useState<PairingLevel>(initial);
  return (
    <div
      style={{
        position: "relative",
        height: "100vh",
        overflow: "hidden",
        background: "var(--sq-ground)",
      }}
    >
      <ArtGrid tone="mixed" columns={4} style={{ position: "absolute", inset: "-60px 16px 0" }} />
      <PairingPanel
        open
        appName={name}
        kind={kind}
        path={path}
        nameInUse={nameInUse}
        level={level}
        onLevelChange={setLevel}
        busy={busy}
        onAllow={() => {}}
        onDecline={() => {}}
        onDismiss={() => {}}
        {...(previewRow ? { previewRow } : {})}
      />
    </div>
  );
}

export default {
  title: "UI/Pairing panel",
  component: Pairing,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof Pairing>;
type Story = StoryObj<typeof Pairing>;

/** As drawn: Read preselected. */
export const Read: Story = { args: {} };
/** Add chosen. */
export const Add: Story = { args: { level: "add" } };
/** Organise chosen. */
export const Organise: Story = { args: { level: "organize" } };
/** Not drawn: pointer over a row (the highlighted-row fill). */
export const RowHover: Story = { args: { previewRow: { level: "add", state: "hover" } } };
/** Not drawn: keyboard focus on a row (the focus ring). */
export const RowFocus: Story = { args: { previewRow: { level: "read", state: "focus" } } };
/** The answer is being sent: the buttons are disabled. */
export const Sending: Story = { args: { level: "add", busy: true } };
/**
 * A hostile name: control and direction-override characters are stripped and the name is cut
 * to 40 characters with an ellipsis.
 */
export const HostileName: Story = {
  args: {
    name: "\u202EWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW\u0007\nSquurl Official",
  },
};
/** Not drawn: `squurl pair` from a terminal; the MCP subtitle does not apply, so it is left out. */
export const CommandLine: Story = {
  args: { name: "squurl", kind: "cli", path: "/usr/local/bin/squurl" },
};
/** §15a: a long path is cut in the middle; its last part always shows whole. */
export const LongPath: Story = {
  args: {
    path: "/Users/you/Projects/squurl/native/.build/xcode/Build/Products/Release/Claude.app/Contents/MacOS/Claude",
  },
};
/** No path came with the request: "Unknown file" in its place, the caption kept. */
export const MissingPath: Story = { args: { path: null } };
/** A hostile path: controls, overrides and invisibles go, and it never leaves its line. */
export const HostilePath: Story = {
  args: {
    path: `/tmp/\u202Eppa.edualC\u202C/${"\u200B".repeat(8)}${"deep/".repeat(30)}\n${"x".repeat(120)}`,
  },
};

/** Board R8-4 A: a paired app already has this name; one ink line under the caption. */
export const NameInUse: Story = { args: { nameInUse: true } };

export const NameInUseLong: Story = {
  args: {
    nameInUse: true,
    name: "Claude Desktop Assistant for Research, Writing and Long Running Background Tasks",
  },
};
