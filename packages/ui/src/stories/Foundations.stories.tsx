import type { Meta, StoryObj } from "@storybook/react-vite";
import { Inbox } from "lucide-react";
import { Button } from "../components/Button.tsx";
import { Glass } from "../components/Glass.tsx";
import { Icon } from "../components/util.tsx";
import { RailLink } from "../compositions/SidebarRail.tsx";
import { Panel, Stage } from "./art.tsx";

export default { title: "UI/Foundations" } satisfies Meta;
type Story = StoryObj;

const roles = [
  "--sq-ground",
  "--sq-surface-raised",
  "--sq-text-primary",
  "--sq-text-secondary",
  "--sq-text-tertiary",
  "--sq-fill-control",
  "--sq-line-divider",
  "--sq-accent",
  "--sq-accent-text",
  "--sq-button-ink",
];

/** The semantic colour roles of the current scheme. */
export const ColourRoles: Story = {
  render: () => (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 170px)", gap: "6px 16px" }}>
      {roles.map((r) => (
        <div key={r} style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            style={{
              width: 20,
              height: 20,
              borderRadius: 6,
              background: `var(${r})`,
              boxShadow: "inset 0 0 0 0.5px var(--sq-line-divider)",
            }}
          />
          <span style={{ font: "var(--sq-type-caption)" }}>{r.slice(5)}</span>
        </div>
      ))}
    </div>
  ),
};

/** The type scale: the system font, 11 to 28 px, with tabular figures for numbers. */
export const Type: Story = {
  render: () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span
        style={{ font: "var(--sq-type-display)", letterSpacing: "var(--sq-type-display-tracking)" }}
      >
        Display 28
      </span>
      <span
        style={{ font: "var(--sq-type-title)", letterSpacing: "var(--sq-type-title-tracking)" }}
      >
        Title 20
      </span>
      <span style={{ font: "var(--sq-type-card-title)" }}>Card title 15</span>
      <span style={{ font: "var(--sq-type-ui)" }}>Interface 13 · 1,204 items</span>
      <span style={{ font: "var(--sq-type-caption)", color: "var(--sq-text-secondary)" }}>
        Caption 12 · <span className="sq-numeric">10:42 · 1111 · 8888</span>
      </span>
      <span style={{ font: "var(--sq-type-label)", color: "var(--sq-text-secondary)" }}>
        LABEL 11 · Collections
      </span>
    </div>
  ),
};

/** The keyboard focus ring on each kind of control: capsule, button, row, and over artwork. */
export const FocusRing: Story = {
  parameters: { layout: "fullscreen" },
  render: () => (
    <Stage tone="pale">
      <Panel gap={12}>
        <Glass data-preview="focus" style={{ padding: "8px 16px" }} tabIndex={0}>
          Capsule
        </Glass>
        <Button variant="ink" data-preview="focus">
          Ink
        </Button>
        <Button variant="neutral" size="sm" data-preview="focus">
          Neutral
        </Button>
      </Panel>
      <Glass material="rail" shape="window" style={{ padding: 10, width: 180 }}>
        <RailLink href="#inbox" icon={<Icon icon={Inbox} />} count={12} data-preview="focus">
          Inbox
        </RailLink>
      </Glass>
    </Stage>
  ),
};
