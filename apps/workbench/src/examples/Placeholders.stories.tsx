import { snapToArtPixel } from "@squurl/dither";
import { directions, schemes } from "@squurl/tokens";
import { UiPlaceholder } from "@squurl/ui";
import type { Meta, StoryObj } from "@storybook/react-vite";

const meta = { title: "Examples/Placeholders" } satisfies Meta;
export default meta;

type Story = StoryObj<typeof meta>;

/** @squurl/ui placeholder, the only component that exists today. */
export const UiLabel: Story = { render: () => <UiPlaceholder label="squurl" /> };

/** @squurl/tokens lists; shows the scheme tokens resolve through the root attribute. */
export const TokenLists: Story = {
  render: () => (
    <dl style={{ margin: 0 }}>
      <dt>directions</dt>
      <dd>{directions.join(", ")}</dd>
      <dt>schemes</dt>
      <dd>{schemes.join(", ")}</dd>
      <dt style={{ color: "var(--sq-muted)" }}>--sq-accent</dt>
      <dd style={{ background: "var(--sq-accent)", height: 12, width: 48, margin: 0 }} />
    </dl>
  ),
};

/** @squurl/dither art-pixel snapping: 2 CSS px grid, whole-pixel boxes. */
export const ArtPixelGrid: Story = {
  render: () => (
    <div style={{ display: "flex", gap: snapToArtPixel(7), alignItems: "end" }}>
      {[3, 5, 9, 13].map((n) => (
        <div
          key={n}
          style={{
            width: snapToArtPixel(n * 2),
            height: snapToArtPixel(n * 4),
            background: "var(--sq-fg)",
          }}
        />
      ))}
    </div>
  ),
};
