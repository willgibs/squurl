import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  History,
  Layers,
  LayoutGrid,
  Library,
  Maximize2,
  PanelsTopLeft,
  Plus,
  Search,
  Tag,
  Undo2,
} from "lucide-react";
import { type ReactElement, useState } from "react";
import {
  CommandPalette,
  type PaletteGroup,
  PaletteHint,
  type PaletteOption,
  PaletteThumb,
  PaletteTile,
} from "../components/CommandPalette.tsx";
import { cleanUntrustedText } from "../components/untrusted.ts";
import { Icon } from "../components/util.tsx";
import { RailMosaic } from "../compositions/SidebarRail.tsx";
import { ArtGrid, Fields } from "./art.tsx";

// Recipes §7 and the board "Palette": the palette over a library-like grid, open and static, so
// the matrix catches any drift. The app's wiring is tested in the workbench (App/Palette).

const command = (
  id: string,
  title: string,
  icon: typeof Plus,
  shortcut?: string[],
): PaletteOption => ({
  id: `command:${id}`,
  title,
  compact: true,
  leading: (
    <PaletteTile compact>
      <Icon icon={icon} size={14} />
    </PaletteTile>
  ),
  ...(shortcut ? { shortcut } : {}),
});

const COMMANDS: PaletteOption[] = [
  command("open", "Open Focused Item", Maximize2, ["↵"]),
  command("add", "Add", Plus),
  command("undo", "Undo", Undo2, ["⌘", "Z"]),
  command("search", "Search this view", Search, ["⌘", "F"]),
  command("collections", "Go to Collections", Layers, ["⌘", "2"]),
  command("boards", "Go to Boards", PanelsTopLeft, ["⌘", "3"]),
  command("all", "Show All", LayoutGrid),
  command("rediscover", "Show Rediscover", History),
];

const save = (id: string, title: string, subtitle: string, color: string): PaletteOption => ({
  id: `save:${id}`,
  title,
  subtitle,
  leading: <PaletteThumb color={color} />,
  hint: "Open",
});

const collection = (id: string, name: string, n: number, colors: string[]): PaletteOption => ({
  id: `collection:${id}`,
  title: name,
  subtitle: `Collection · ${n} ${n === 1 ? "save" : "saves"}`,
  leading: (
    <PaletteTile>
      <RailMosaic colors={[colors[0] ?? "", colors[1] ?? "", colors[2] ?? "", colors[3] ?? ""]} />
    </PaletteTile>
  ),
  hint: "Open",
});

const tag = (id: string, name: string, n: number): PaletteOption => ({
  id: `tag:${id}`,
  title: name,
  subtitle: `Tag · ${n} ${n === 1 ? "save" : "saves"}`,
  leading: (
    <PaletteTile>
      <Icon icon={Tag} size={18} />
    </PaletteTile>
  ),
  hint: "Open",
});

const RESULTS: PaletteGroup[] = [
  {
    id: "saves",
    label: "Saves",
    options: [
      save("1", "Poster, Form und Zeit", "Posters · web page · 3 Mar", "#E4422B"),
      save("2", "Poster, Quiet Hours", "Posters · image · 28 Feb", "#1F3A2E"),
      save("3", "Numeral poster, 08", "Posters, Type · image · 11 Feb", "#2440C8"),
    ],
  },
  {
    id: "collections",
    label: "Collections",
    options: [collection("1", "Posters", 212, ["#E4422B", "#2440C8", "#161616", "#F2C230"])],
  },
  { id: "tags", label: "Tags", options: [tag("1", "post-war", 14)] },
  {
    id: "commands",
    label: "Commands",
    options: [command("library", "Go to Library", Library, ["⌘", "1"])],
  },
];

const LONG =
  "A very long title pasted from a web page that goes on and on without stopping ".repeat(4);
const LONG_RESULTS: PaletteGroup[] = [
  {
    id: "saves",
    label: "Saves",
    options: [
      save("1", cleanUntrustedText(LONG, 200), `Posters, ${LONG}`, "#F2C9A0"),
      save(
        "2",
        // Direction overrides and zero-width characters are removed before display.
        cleanUntrustedText(
          "\u202Eevil\u200B title\u0007 with Wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww",
          200,
        ),
        "image · 1 Jan 2025",
        "#0D0F14",
      ),
    ],
  },
  {
    id: "collections",
    label: "Collections",
    options: [
      collection("1", cleanUntrustedText(`Collection ${LONG}`, 200), 3, ["#CFE3D3", "#1F5C3F"]),
    ],
  },
  {
    id: "tags",
    label: "Tags",
    options: [tag("1", cleanUntrustedText(`tag-${"x".repeat(120)}`, 200), 1)],
  },
];

interface Args {
  value?: string;
  groups?: PaletteGroup[];
  active?: string;
  /** Saturated red, blue and yellow behind instead of the grid. */
  fields?: boolean;
}

function Palette({ value: initial = "", groups = [], active, fields }: Args): ReactElement {
  const [value, setValue] = useState(initial);
  return (
    <div
      style={{
        position: "relative",
        height: "100vh",
        overflow: "hidden",
        background: "var(--sq-ground)",
      }}
    >
      {fields ? (
        <Fields style={{ position: "absolute", inset: 0 }} />
      ) : (
        <ArtGrid tone="mixed" columns={4} style={{ position: "absolute", inset: "-60px 16px 0" }} />
      )}
      <CommandPalette
        open
        value={value}
        onValueChange={setValue}
        groups={groups}
        match={value}
        onChoose={() => {}}
        onClose={() => {}}
        placeholder="Search items, collections, tags and commands"
        emptyText={value ? `No results for “${value}”` : null}
        {...(active ? { defaultActive: active } : {})}
        footer={
          <>
            <PaletteHint keys={["↑", "↓"]}>Move</PaletteHint>
            <PaletteHint keys={["↵"]}>Open</PaletteHint>
          </>
        }
      />
    </div>
  );
}

export default {
  title: "UI/Command Palette",
  component: Palette,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof Palette>;
type Story = StoryObj<typeof Palette>;

/** Just opened: nothing typed, so only commands, and nothing asked of the core. */
export const Empty: Story = {
  args: { groups: [{ id: "commands", label: "Commands", options: COMMANDS }] },
};
/** As drawn: "post" finds saves, a collection, a tag and a command; the match is bold. */
export const Results: Story = { args: { value: "post", groups: RESULTS } };
/** Over saturated red, blue and yellow: the surface reads as solid, each a faint tint at most. */
export const OverFields: Story = { args: { value: "post", groups: RESULTS, fields: true } };
/** A command row active: its own shortcut, no Open hint. */
export const CommandActive: Story = {
  args: { value: "post", groups: RESULTS, active: "command:library" },
};
/** Not drawn: nothing matches. */
export const NoResults: Story = { args: { value: "zzqx", groups: [] } };
/** Long and hostile names end in an ellipsis on one line; the rows never grow. */
export const LongNames: Story = { args: { value: "a", groups: LONG_RESULTS } };
