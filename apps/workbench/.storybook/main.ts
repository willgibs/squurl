import type { StorybookConfig } from "@storybook/react-vite";

const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  // Product stories live beside their components; `src/examples` holds the pipeline examples.
  stories: ["../../../packages/*/src/**/*.stories.tsx", "../src/**/*.stories.tsx"],
  addons: [],
  // The site's museum pictures, the one copy in git, for the sample library's stories (lane SL2).
  staticDirs: [{ from: "../../site/src/static/samples", to: "/samples" }],
  // Nothing phones home: Squurl and its tools send no telemetry.
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
};

export default config;
