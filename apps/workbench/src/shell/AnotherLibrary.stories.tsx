import type { Meta, StoryObj } from "@storybook/react-vite";
import { AwayStory } from "./AwayStory.tsx";

const MINE = "~/Pictures/Squurl/Main.squurllibrary".replace("~", "/Users/you");

/** A library that Finder gave the app, and the one question before anything changes. */
export default {
  title: "App/Another library",
  component: AwayStory,
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide", "snap-day-2026-12-20"],
  args: { is: "open", path: MINE },
} satisfies Meta<typeof AwayStory>;
type Story = StoryObj<typeof AwayStory>;

const ARCHIVE = "Studio Archive 2019–2026 (Backup of the Backup, do not erase)";

const studio = {
  path: "/Volumes/T7/Work/Studio.squurllibrary",
  changedAt: "2026-12-18T10:20:00.000Z",
  currentChangedAt: "2026-12-12T18:00:00.000Z",
};

export const Another: Story = { args: { given: studio } };
export const Copy: Story = {
  args: {
    given: {
      path: "/Volumes/T7/Backups/Main.squurllibrary",
      copy: true,
      changedAt: "2026-10-03T09:30:00.000Z",
      currentChangedAt: "2026-12-12T18:00:00.000Z",
    },
  },
};
export const SameDay: Story = {
  tags: ["no-snap"],
  args: {
    given: {
      path: "/Users/you/Desktop/Main copy.squurllibrary",
      copy: true,
      changedAt: "2026-12-20T14:40:00.000Z",
      currentChangedAt: "2026-12-20T09:05:00.000Z",
    },
  },
};
export const LongNames: Story = {
  tags: ["snap-width-700"],
  args: {
    disk: ARCHIVE,
    path: `/Volumes/${ARCHIVE}/Main.squurllibrary`,
    given: {
      ...studio,
      path: "/Users/you/Desktop/For the exhibition in autumn/Everything for the exhibition in autumn, first and second selection, with all that was left out.squurllibrary",
    },
  },
};
export const LongCopy: Story = {
  tags: ["snap-width-560"],
  args: {
    disk: ARCHIVE,
    path: `/Volumes/${ARCHIVE}/Main.squurllibrary`,
    given: {
      ...studio,
      copy: true,
      path: "/Users/you/Desktop/Mainlibrarywithoutanyspaceinitsnamewhichgoesonandonuntiltheend/Main.squurllibrary",
    },
  },
};
/** Its disk was ejected, and it was moved: the one that was double-clicked is the library itself. */
export const Moved: Story = {
  args: {
    is: "gone",
    given: { ...studio, copy: true, path: "/Users/you/Desktop/Main.squurllibrary" },
  },
};
export const Refused: Story = {
  tags: ["no-snap"],
  args: {
    given: {
      ...studio,
      refusal:
        "“\u2068Studio\u2069” is open in another copy of Squurl or in another tool. Close it there, then try again.",
    },
  },
};
/**
 * With the interface at 150 percent, on a small display set to larger text itself: the page has the
 * fewest px it can have, and the question the most to say.
 */
export const LargeText: Story = {
  tags: ["snap-width-683", "snap-height-400"],
  args: {
    ...LongCopy.args,
    given: {
      ...(LongCopy.args?.given ?? studio),
      refusal:
        "“\u2068Studio\u2069” is open in another copy of Squurl or in another tool. Close it there, then try again.",
    },
  },
};
