// About's list with earlier versions (round 13, R13-3 A): no board draws the unfolded row, so this
// story has no picture; it is here for the interaction test that unfolds a row in place.
import "@squurl/app/styles.css";
import { WhatsNewPage } from "@squurl/ui";
import type { Meta, StoryObj } from "@storybook/react-vite";

export default {
  title: "App/WhatsNewEarlier",
  component: WhatsNewPage,
  tags: ["no-snap"],
} satisfies Meta<typeof WhatsNewPage>;
type Story = StoryObj<typeof WhatsNewPage>;

export const Earlier: Story = {
  args: {
    notes: [
      { version: "1.1", date: "Dec 1, 2026", changes: ["Faster."] },
      { version: "1.0", date: "Nov 20, 2026", changes: ["The first release."] },
    ],
    onBack: () => {},
    allVersionsUrl: "https://squurl.com/changes",
  },
};
