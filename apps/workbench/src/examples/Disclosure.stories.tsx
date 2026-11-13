import type { Meta, StoryObj } from "@storybook/react-vite";
import { Disclosure } from "./Disclosure.tsx";

const meta = {
  title: "Examples/Disclosure",
  component: Disclosure,
  args: { title: "Details", children: "Shown on demand, never at rest." },
} satisfies Meta<typeof Disclosure>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Closed: Story = {};
