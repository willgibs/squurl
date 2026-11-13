import type { Meta, StoryObj } from "@storybook/react-vite";
import { Glass } from "../components/Glass.tsx";
import { Stage, type Tone } from "./art.tsx";

const meta = {
  title: "UI/Glass",
  parameters: { layout: "fullscreen" },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const label = { font: "var(--sq-type-ui)", fontWeight: 500 } as const;
const muted = { font: "var(--sq-type-caption)", color: "var(--sq-text-on-glass-muted)" } as const;

function Materials({ tone }: { tone: Tone }) {
  return (
    <Stage tone={tone}>
      <Glass style={{ padding: "10px 16px", ...label }}>Capsule glass · 72%</Glass>
      <Glass material="chip" style={{ padding: "6px 10px", ...muted }}>
        Chip · Web page · 3 Mar
      </Glass>
      <Glass material="overlay" shape="float" style={{ padding: 16, width: 260 }}>
        <div style={label}>Overlay · 94%</div>
        <div style={{ ...muted, color: "var(--sq-text-secondary)" }}>
          Secondary text sits only on the overlay.
        </div>
      </Glass>
    </Stage>
  );
}

/** The weak point in the mockups: glass over pale artwork, including a solid white tile. */
export const OverPale: Story = { render: () => <Materials tone="pale" /> };
/** Glass over dark artwork, including a solid black tile. */
export const OverDark: Story = { render: () => <Materials tone="dark" /> };
