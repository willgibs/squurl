import { TooltipProvider } from "@squurl/ui";
import type { Decorator, Preview } from "@storybook/react-vite";
import { useEffect } from "react";
import "./preview.css";

/**
 * Sets the same root attributes a design-token system would:
 *   data-scheme="light|dark"   from the toolbar (or the URL: ?globals=scheme:dark)
 *   data-motion="reduce|full"  "reduce" from the toolbar, otherwise the OS preference.
 */
const withRoot: Decorator = (Story, context) => {
  const scheme = context.globals.scheme === "dark" ? "dark" : "light";
  const forced = context.globals.motion === "reduce";
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => {
      root.dataset.scheme = scheme;
      root.dataset.motion = forced || media.matches ? "reduce" : "full";
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [scheme, forced]);
  // As at the app root: moving from one tooltip to the next skips the delay.
  return (
    <TooltipProvider>
      <Story />
    </TooltipProvider>
  );
};

const preview: Preview = {
  decorators: [withRoot],
  globalTypes: {
    scheme: {
      description: "Colour scheme",
      toolbar: {
        title: "Scheme",
        icon: "circlehollow",
        dynamicTitle: true,
        items: [
          { value: "light", title: "Light" },
          { value: "dark", title: "Dark" },
        ],
      },
    },
    motion: {
      description: "Reduced motion (otherwise follows the OS setting)",
      toolbar: {
        title: "Motion",
        icon: "play",
        dynamicTitle: true,
        items: [
          { value: "system", title: "Motion: system" },
          { value: "reduce", title: "Motion: reduced" },
        ],
      },
    },
  },
  initialGlobals: { scheme: "light", motion: "system" },
  parameters: { layout: "centered", controls: { disable: true } },
};

export default preview;
