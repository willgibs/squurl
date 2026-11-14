import type { Meta, StoryObj } from "@storybook/react-vite";
import { Ellipsis, FolderPlus, Plus, SlidersHorizontal, SquareArrowOutUpRight } from "lucide-react";
import { Button, type ButtonVariant, IconButton } from "../components/Button.tsx";
import { Icon } from "../components/util.tsx";
import { Panel, Stage, type Tone } from "./art.tsx";

const meta = { title: "UI/Button" } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const states = [
  { name: "Rest", preview: undefined },
  { name: "Hover", preview: "hover" },
  { name: "Press", preview: "hover active" },
  { name: "Focus", preview: "focus" },
] as const;

function Row({ variant, size }: { variant: ButtonVariant; size?: "sm" | "md" }) {
  return (
    <Panel gap={8}>
      {states.map((s) => (
        <Button key={s.name} variant={variant} size={size ?? "md"} data-preview={s.preview}>
          {s.name}
        </Button>
      ))}
      <Button variant={variant} size={size ?? "md"} disabled>
        Off
      </Button>
    </Panel>
  );
}

/** Ink (one per screen), neutral, outline and quiet, each at rest, hover, press, focus, disabled. */
export const States: Story = {
  render: () => (
    <Panel column gap={10}>
      <Row variant="ink" />
      <Row variant="neutral" size="sm" />
      <Row variant="outline" size="sm" />
      <Row variant="quiet" />
    </Panel>
  ),
};

/** With a leading icon; and a link that looks like a button (a real `<a>`). */
export const WithIcon: Story = {
  render: () => (
    <Panel gap={8}>
      <Button variant="ink" icon={<Icon icon={Plus} size={14} />}>
        Add
      </Button>
      <Button variant="neutral" size="sm" icon={<Icon icon={FolderPlus} size={14} />}>
        New collection
      </Button>
      <Button variant="quiet" href="#source" icon={<Icon icon={SquareArrowOutUpRight} size={14} />}>
        Open source
      </Button>
    </Panel>
  ),
};

function GlassButtons({ tone }: { tone: Tone }) {
  return (
    <Stage tone={tone}>
      <Panel gap={8}>
        <Button variant="glass">Rest</Button>
        <Button variant="glass" data-preview="hover">
          Hover
        </Button>
        <Button variant="glass" data-preview="focus">
          Focus
        </Button>
      </Panel>
      <Panel gap={8}>
        <Button variant="glass" size="lg" icon={<Icon icon={SlidersHorizontal} />}>
          Filter
        </Button>
      </Panel>
    </Stage>
  );
}

export const GlassOverPale: Story = {
  parameters: { layout: "fullscreen" },
  render: () => <GlassButtons tone="pale" />,
};
export const GlassOverDark: Story = {
  parameters: { layout: "fullscreen" },
  render: () => <GlassButtons tone="dark" />,
};

/** Icon buttons: 32 round in capsules, 28 and 24 square in the rail; rest, hover, focus. */
export const IconButtons: Story = {
  render: () => (
    <Panel column gap={10}>
      {([32, 28, 24] as const).map((size) => (
        <Panel key={size} gap={8}>
          {states
            .filter((s) => s.name !== "Press")
            .map((s) => (
              <IconButton
                key={s.name}
                label={`More, ${s.name}`}
                size={size}
                shape={size === 32 ? "round" : "square"}
                tone={size === 32 ? "default" : "muted"}
                data-preview={s.preview}
              >
                <Icon icon={size === 24 ? Plus : Ellipsis} size={size === 24 ? 12 : 16} />
              </IconButton>
            ))}
        </Panel>
      ))}
    </Panel>
  ),
};
