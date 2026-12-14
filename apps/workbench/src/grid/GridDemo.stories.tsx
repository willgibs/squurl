// The grid demo (packages/app/demo) mounted as the demo mounts it: its own component over its own
// source of 50,000 items, with its test hooks on window.__grid. The grid's interaction tests run
// against it (tests/interaction/grid.spec.ts). No baseline: it is a test bed, not a look.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactElement, StrictMode } from "react";
import type {} from "../../../../packages/app/demo/api.ts";
import { Demo, type DemoProps } from "../../../../packages/app/demo/Demo.tsx";

function GridDemo(props: DemoProps): ReactElement {
  return (
    <div style={{ position: "fixed", inset: 0 }}>
      <StrictMode>
        <Demo {...props} />
      </StrictMode>
    </div>
  );
}

export default {
  title: "App/Grid demo",
  component: GridDemo,
  parameters: { layout: "fullscreen" },
  tags: ["no-snap"],
} satisfies Meta<typeof GridDemo>;
type Story = StoryObj<typeof GridDemo>;

/** 50,000 items in five columns (the demo's address with no parameters). */
export const Default: Story = { args: {} };

/** Two columns under a scroll height cap of 2,000,000 px (`?cols=2&maxh=2000000`). */
export const Capped: Story = { args: { cols: 2, maxh: 2_000_000 } };

/** The reducedMotion prop, without the media query (`?reduced=1`). */
export const ReducedProp: Story = { args: { reduced: true } };

/** Pages that arrive after 300 ms (`?latency=300`). */
export const Latency300: Story = { args: { latency: 300 } };
