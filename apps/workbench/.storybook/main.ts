import type { StorybookConfig } from "@storybook/react-vite";

const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  // Product stories live beside their components; `src/examples` holds the pipeline examples.
  stories: ["../../../packages/*/src/**/*.stories.tsx", "../src/**/*.stories.tsx"],
  addons: [],
  // The museum pictures, fixed test data: the product's own sample set changes without moving a story.
  staticDirs: [{ from: "../museum", to: "/samples" }],
  // Nothing phones home: Squurl and its tools send no telemetry.
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
};

export default config;
