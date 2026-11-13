import type { Meta, StoryObj } from "@storybook/react-vite";
import { Ellipsis, FolderPlus, Globe, Maximize2 } from "lucide-react";
import { IconButton } from "../components/Button.tsx";
import { Card, CardMedia } from "../components/Card.tsx";
import { Icon } from "../components/util.tsx";
import { PosterArt, poster, type Tone } from "./art.tsx";

export default { title: "UI/Card" } satisfies Meta;
type Story = StoryObj;

const actions = (
  <>
    <IconButton label="Open" size={28}>
      <Icon icon={Maximize2} size={14} />
    </IconButton>
    <IconButton label="Add to collection" size={28}>
      <Icon icon={FolderPlus} size={14} />
    </IconButton>
    <IconButton label="More" size={28}>
      <Icon icon={Ellipsis} size={14} />
    </IconButton>
  </>
);
const source = (
  <>
    <Icon icon={Globe} size={14} />
    <span>Web page · 3 Mar</span>
  </>
);

const states = [
  { name: "Rest", selected: false, preview: undefined },
  { name: "Hover", selected: false, preview: "hover" },
  { name: "Selected", selected: true, preview: undefined },
  { name: "Focus", selected: false, preview: "focus" },
] as const;

function Row({ tone }: { tone: Tone }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 160px)", gap: 24, padding: 12 }}>
      {states.map((s, i) => (
        <Card
          key={s.name}
          selected={s.selected}
          actions={actions}
          source={source}
          data-preview={s.preview}
          tabIndex={0}
          aria-label={`Poster, ${s.name}`}
        >
          <CardMedia aspect={160 / 210} alt="">
            <PosterArt poster={poster(tone, i === 0 ? 0 : i + 1)} />
          </CardMedia>
        </Card>
      ))}
    </div>
  );
}

/**
 * Rest, hover overlay, selected and keyboard focus over pale artwork (the first is a solid
 * white tile: the chips' worst case).
 */
export const StatesPale: Story = {
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
  render: () => <Row tone="pale" />,
};
export const StatesDark: Story = {
  parameters: { layout: "fullscreen" },
  tags: ["snap-wide"],
  render: () => <Row tone="dark" />,
};

/** Selected while focused: the selection ring keeps the focus halo. Hover chips on dark art. */
export const SelectedFocused: Story = {
  render: () => {
    const p = poster("dark", 1);
    return (
      <div style={{ width: 180 }}>
        <Card selected actions={actions} source={source} data-preview="focus hover" tabIndex={0}>
          <CardMedia aspect={180 / 230} alt="">
            <PosterArt poster={p} />
          </CardMedia>
        </Card>
      </div>
    );
  },
};

const pixel =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="5"><rect width="4" height="5" fill="#f4efe6"/><circle cx="3" cy="2" r="1.4" fill="#e4422b"/><rect y="4" width="4" height="1" fill="#141414"/></svg>',
  );

/** Blur-up while the full image loads: dominant colour, then the blurred 32 px preview. */
export const Loading: Story = {
  render: () => (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 150px)", gap: 16 }}>
      <Card aria-label="Loading, colour only">
        <CardMedia aspect={150 / 200} colour="#E4422B" alt="" />
      </Card>
      <Card aria-label="Loading, with preview">
        <CardMedia aspect={150 / 200} colour="#F4EFE6" preview={pixel} alt="" />
      </Card>
    </div>
  ),
};
