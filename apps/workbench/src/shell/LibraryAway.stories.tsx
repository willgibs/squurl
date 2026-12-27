import type { Meta, StoryObj } from "@storybook/react-vite";
import { AwayStory } from "./AwayStory.tsx";

export default {
  title: "App/Library away",
  component: AwayStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
} satisfies Meta<typeof AwayStory>;
type Story = StoryObj<typeof AwayStory>;

export const DiskAway: Story = { args: { is: "away" } };
export const LongName: Story = {
  args: {
    is: "away",
    disk: "Studio Archive 2019–2026 (Backup of the Backup, do not erase)",
  },
};
export const NotThere: Story = { args: { is: "gone" } };
export const OnThisMac: Story = {
  args: { is: "gone", path: "~/Pictures/Squurl/Main.squurllibrary" },
  tags: ["no-snap"],
};
export const AnotherInItsPlace: Story = { args: { is: "another" } };
/** A very large one, at the start: nothing answers yet. */
export const Opening: Story = { args: { is: "opening" }, tags: ["no-snap"] };
export const Open: Story = { args: { is: "open" }, tags: ["no-snap"] };
const LEFT = [
  "~/Pictures/Squurl/Main.squurllibrary",
  "~/Desktop/Everything for the exhibition in autumn, first and second selection.squurllibrary",
  "/Volumes/Archive/Main.squurllibrary",
];
/** It is there and did not open: another one can be opened all the same. */
export const DidNotOpen: Story = { args: { is: "failed" } };
export const DamagedWithOthers: Story = {
  args: { is: "damaged", earlier: LEFT },
  tags: ["snap-day-2026-12-25"],
};
export const OthersAreThere: Story = { args: { is: "away", earlier: LEFT } };
export const OpenWithOthers: Story = {
  args: { is: "open", earlier: LEFT },
  tags: ["no-snap"],
};
