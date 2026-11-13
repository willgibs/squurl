import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Glass } from "../components/Glass.tsx";
import { Kbd, KeyCombo } from "../components/Kbd.tsx";
import { ModeSwitcher } from "../components/ModeSwitcher.tsx";
import { SearchField } from "../components/SearchField.tsx";
import { SegmentedControl } from "../components/SegmentedControl.tsx";
import { Swatch, SwatchButton } from "../components/Swatch.tsx";
import { Switch } from "../components/Switch.tsx";
import { Tag } from "../components/Tag.tsx";
import { Panel, Stage, type Tone } from "./art.tsx";

const modes = [
  { id: "library", label: "Library", href: "#library" },
  { id: "collections", label: "Collections", href: "#collections" },
  { id: "boards", label: "Boards", href: "#boards" },
];

function Modes({ tone }: { tone: Tone }) {
  const [current, setCurrent] = useState("library");
  return (
    <Stage tone={tone}>
      <ModeSwitcher items={modes} current={current} onNavigate={setCurrent} />
    </Stage>
  );
}

const fullscreen = { layout: "fullscreen" } as const;

export default { title: "UI/Controls" } satisfies Meta;
type Story = StoryObj;

/** The toolbar's mode switcher over pale artwork. Arrow keys move between modes. */
export const ModeSwitcherOverPale: Story = {
  parameters: fullscreen,
  render: () => <Modes tone="pale" />,
};
export const ModeSwitcherOverDark: Story = {
  parameters: fullscreen,
  render: () => <Modes tone="dark" />,
};

const sizes = [
  { value: "s", label: "Small" },
  { value: "m", label: "Medium" },
  { value: "l", label: "Large" },
];

/** Graded choice on a panel: one pressed segment; hover and focus forced on the others. */
export const Segmented: Story = {
  render: () => (
    <Panel column gap={12}>
      <SegmentedControl label="Tile size" options={sizes} defaultValue="m" />
      <div
        style={{
          display: "flex",
          gap: 2,
          padding: 2,
          borderRadius: 8,
          background: "var(--sq-fill-control)",
        }}
      >
        <button type="button" className="sq-unbutton sq-segment" data-preview="hover">
          Hover
        </button>
        <button
          type="button"
          className="sq-unbutton sq-segment"
          data-pressed=""
          aria-pressed="true"
        >
          Pressed
        </button>
        <button type="button" className="sq-unbutton sq-segment" data-preview="focus">
          Focus
        </button>
      </div>
    </Panel>
  ),
};

function Searches({ tone }: { tone: Tone }) {
  return (
    <Stage tone={tone}>
      <SearchField
        label="Search the library"
        placeholder="Search by text, colour or description"
        shortcut="⌘K"
      />
      <SearchField label="Search the library" defaultValue="poster grid" data-preview="focus" />
      <SearchField label="Search the library" placeholder="Search">
        <Tag swatch="#E4422B" onRemove={() => {}} removeLabel="Remove colour Vermilion">
          Vermilion
        </Tag>
      </SearchField>
    </Stage>
  );
}

/** Empty (placeholder at 4.5:1 or better), typed and focused (neutral clear), and with a colour token. */
export const SearchOverPale: Story = {
  parameters: fullscreen,
  render: () => <Searches tone="pale" />,
};
export const SearchOverDark: Story = {
  parameters: fullscreen,
  render: () => <Searches tone="dark" />,
};

/** Off, on, keyboard focus, and disabled. On is Ember. */
export const Switches: Story = {
  render: () => (
    <Panel column gap={12}>
      <Switch label="Allow agents" />
      <Switch label="Allow agents" defaultChecked />
      <Switch label="Show captions" data-preview="focus" />
      <Switch label="Sync (unavailable)" disabled />
    </Panel>
  ),
};

/** The capsule hint on glass and key caps on a panel. */
export const Keys: Story = {
  render: () => (
    <Panel column gap={12}>
      <Glass style={{ padding: 8, display: "flex", gap: 8 }}>
        <Kbd>⌘K</Kbd>
        <Kbd>Esc</Kbd>
      </Glass>
      <Panel gap={8}>
        <Kbd variant="key">⌘</Kbd>
        <Kbd variant="key">⇧</Kbd>
        <Kbd variant="key">A</Kbd>
        <KeyCombo keys={["⌘", "⌫"]} label="Command Delete" />
      </Panel>
    </Panel>
  ),
};

/** Plain, link (hover forced), with a colour, and removable. Text colour follows the surface. */
export const Tags: Story = {
  render: () => (
    <Panel column gap={12}>
      <Panel gap={6}>
        <Tag>poster</Tag>
        <Tag href="#swiss" data-preview="hover">
          swiss
        </Tag>
        <Tag swatch="#2440C8">Ultramarine</Tag>
        <Tag onRemove={() => {}}>typography</Tag>
      </Panel>
      <Glass style={{ padding: 8, display: "flex", gap: 6 }}>
        <Tag>on glass</Tag>
        <Tag swatch="#F2C230" onRemove={() => {}}>
          Saffron
        </Tag>
      </Glass>
    </Panel>
  ),
};

const palette = ["#E4422B", "#141414", "#F4EFE6", "#F2C230", "#2440C8"];

/** An item's palette with hex labels, and colours to search by (one chosen, one focused). */
export const Swatches: Story = {
  render: () => {
    const [chosen, setChosen] = useState("Vermilion");
    const named = [
      ["Vermilion", "#E4422B"],
      ["Saffron", "#F2C230"],
      ["Moss", "#2F6F6A"],
      ["Ultramarine", "#2440C8"],
      ["Ink", "#141414"],
      ["Paper", "#FFFFFF"],
    ] as const;
    return (
      <Panel column gap={16}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 56px)", gap: 8 }}>
          {palette.map((c) => (
            <Swatch key={c} color={c} />
          ))}
        </div>
        <div className="sq-swatch-row">
          {named.map(([name, c], i) => (
            <SwatchButton
              key={name}
              name={name}
              color={c}
              pressed={chosen === name}
              onPressedChange={(p) => setChosen(p ? name : "")}
              data-preview={i === 2 ? "focus" : undefined}
            />
          ))}
        </div>
      </Panel>
    );
  },
};
