import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  EyeOff,
  History,
  Inbox,
  LayoutGrid,
  PanelLeft,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { AgentMark } from "../components/AgentMark.tsx";
import { Button, IconButton } from "../components/Button.tsx";
import { ModeSwitcher } from "../components/ModeSwitcher.tsx";
import { SearchField } from "../components/SearchField.tsx";
import { Tooltip } from "../components/Tooltip.tsx";
import { Icon } from "../components/util.tsx";
import {
  RailHeader,
  RailLink,
  RailMosaic,
  RailNav,
  RailSection,
  SidebarRail,
} from "../compositions/SidebarRail.tsx";
import { Divider, Toolbar, ToolbarActions } from "../compositions/Toolbar.tsx";
import { ArtGrid, type Tone } from "./art.tsx";

export default {
  title: "UI/Compositions",
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta;
type Story = StoryObj;

const modes = [
  { id: "library", label: "Library", href: "#library" },
  { id: "collections", label: "Collections", href: "#collections" },
  { id: "boards", label: "Boards", href: "#boards" },
];

function LibraryToolbar({ style }: { style?: React.CSSProperties | undefined }) {
  const [mode, setMode] = useState("library");
  const [query, setQuery] = useState("");
  return (
    <Toolbar
      style={style}
      start={<ModeSwitcher items={modes} current={mode} onNavigate={setMode} />}
      center={
        <SearchField
          label="Search the Library"
          placeholder="Search by text, color or description"
          shortcut="⌘K"
          value={query}
          onValueChange={setQuery}
        />
      }
      end={
        <ToolbarActions>
          <IconButton label="Sort and filter">
            <Icon icon={SlidersHorizontal} />
          </IconButton>
          <IconButton label="Tile size">
            <Icon icon={LayoutGrid} />
          </IconButton>
          <Tooltip content="No agent active">
            <IconButton label="Agents: none active">
              <AgentMark />
            </IconButton>
          </Tooltip>
          <Divider />
          <Button variant="ink" icon={<Icon icon={Plus} size={14} />}>
            Add
          </Button>
        </ToolbarActions>
      }
    />
  );
}

/** The grid scrolls under the toolbar; the story starts scrolled so the capsules sit on art. */
function ScrollingGrid({ tone, left }: { tone: Tone; left: number }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollTop = 140;
  }, []);
  return (
    <main
      ref={ref}
      aria-label="All items"
      tabIndex={-1}
      style={{ position: "absolute", inset: 0, left, overflow: "auto", paddingRight: 16 }}
    >
      <ArtGrid tone={tone} columns={4} repeat={2} />
    </main>
  );
}

function ToolbarFrame({ tone }: { tone: Tone }) {
  return (
    <div
      style={{
        position: "relative",
        height: "100vh",
        overflow: "hidden",
        background: "var(--sq-ground)",
      }}
    >
      <ScrollingGrid tone={tone} left={16} />
      <LibraryToolbar style={{ position: "absolute", top: 12, left: 28, right: 28 }} />
    </div>
  );
}

/** Mode switcher, search and actions floating over scrolled pale artwork. */
export const ToolbarOverPale: Story = { render: () => <ToolbarFrame tone="pale" /> };
/** The same over dark artwork. */
export const ToolbarOverDark: Story = { render: () => <ToolbarFrame tone="dark" /> };

const collections: Array<[string, [string, string, string, string]]> = [
  ["Posters", ["#E4422B", "#2440C8", "#161616", "#F2C230"]],
  ["Type", ["#EFE6D6", "#1A1A1A", "#121212", "#F3EFE6"]],
  ["Colour", ["#D9A441", "#2F6F6A", "#F29BB8", "#23395B"]],
  ["Interfaces", ["#DCE3EA", "#0D0F14", "#F3D7C4", "#C8F169"]],
  ["Packaging", ["#CFE3D3", "#1F5C3F", "#C8A57A", "#1E2A4A"]],
];

function Rail() {
  const [current, setCurrent] = useState("all");
  const nav = (id: string) => () => setCurrent(id);
  return (
    <SidebarRail style={{ position: "absolute", left: 8, top: 8, bottom: 8 }}>
      <RailHeader>
        <span style={{ display: "flex", gap: 8 }} aria-hidden="true">
          {(["close", "min", "zoom"] as const).map((k) => (
            <span
              key={k}
              style={{
                width: 12,
                height: 12,
                borderRadius: 6,
                background: `var(--sq-ref-traffic-${k})`,
                boxShadow: "inset 0 0 0 0.5px rgba(0,0,0,.12)",
              }}
            />
          ))}
        </span>
        <IconButton label="Hide Sidebar" size={28} shape="square" tone="muted">
          <Icon icon={PanelLeft} />
        </IconButton>
      </RailHeader>
      <RailNav label="Library views">
        <RailLink
          href="#all"
          icon={<Icon icon={LayoutGrid} />}
          current={current === "all"}
          onNavigate={nav("all")}
        >
          All
        </RailLink>
        <RailLink
          href="#inbox"
          icon={<Icon icon={Inbox} />}
          count={12}
          current={current === "inbox"}
          onNavigate={nav("inbox")}
        >
          Inbox
        </RailLink>
        <RailLink
          href="#rediscover"
          icon={<Icon icon={History} />}
          current={current === "rediscover"}
          onNavigate={nav("rediscover")}
        >
          Rediscover
        </RailLink>
        <RailLink
          href="#hidden"
          icon={<Icon icon={EyeOff} />}
          current={current === "hidden"}
          onNavigate={nav("hidden")}
        >
          Hidden
        </RailLink>
        <RailLink
          href="#trash"
          icon={<Icon icon={Trash2} />}
          current={current === "trash"}
          onNavigate={nav("trash")}
        >
          Trash
        </RailLink>
      </RailNav>
      <RailSection
        title="Collections"
        action={
          <IconButton label="New Collection" size={24} shape="square" tone="muted">
            <Icon icon={Plus} size={12} />
          </IconButton>
        }
      />
      <RailNav label="Collections">
        {collections.map(([name, c]) => (
          <RailLink
            key={name}
            href={`#${name.toLowerCase()}`}
            icon={<RailMosaic colors={c} />}
            current={current === name}
            onNavigate={nav(name)}
            data-preview={name === "Type" ? "hover" : undefined}
          >
            {name}
          </RailLink>
        ))}
      </RailNav>
    </SidebarRail>
  );
}

function LibraryFrame({ tone }: { tone: Tone }) {
  return (
    <div
      style={{
        position: "relative",
        height: "100vh",
        overflow: "hidden",
        background: "var(--sq-ground)",
      }}
    >
      <ScrollingGrid tone={tone} left={220} />
      <Rail />
      <LibraryToolbar style={{ position: "absolute", top: 12, left: 232, right: 28 }} />
    </div>
  );
}

/** The sidebar rail beside the grid (hover forced on "Type"), with the toolbar over pale art. */
export const SidebarRailOverPale: Story = { render: () => <LibraryFrame tone="pale" /> };
export const SidebarRailOverDark: Story = { render: () => <LibraryFrame tone="dark" /> };
