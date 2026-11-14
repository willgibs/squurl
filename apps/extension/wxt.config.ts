import { defineConfig } from "wxt";

export default defineConfig({
  srcDir: "src",
  manifest: {
    name: "Squurl",
    description: "Save images, links and pages to Squurl.",
    // Right-click save needs only these two. No host permissions: the app fetches what is saved.
    action: { default_title: "Squurl" },
    permissions: ["contextMenus", "nativeMessaging"],
  },
});
