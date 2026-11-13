import type { StorybookConfig } from "@storybook/react-vite";

const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  // Product stories live beside their components; `src/examples` holds the pipeline examples.
  stories: ["../../../packages/*/src/**/*.stories.tsx", "../src/**/*.stories.tsx"],
  addons: [],
  // Nothing phones home (docs/plan.md: no telemetry).
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
};

export default config;
