# apps/extension

The Squurl Chrome extension (WXT, Manifest V3). First feature: right-click save of an image, a link or the page, sent through Chrome native messaging to `SquurlNativeHost` (`docs/protocols/native-host.md`).

- Permissions: `contextMenus`, `nativeMessaging`. No host permissions, no content scripts, no `externally_connectable`.
- Images and links go in as `url` inputs (the page is the source); the app fetches them. The extension fetches nothing.
- State is the action badge and title only: `OK` connected, `WAIT` app closed (saves queue in the Inbox), `NO` host not installed, `ERR` failed.
- `src/request.ts` builds and limits requests, `src/state.ts` validates host replies and maps states, `src/save.ts` ties them to a send function, `src/entrypoints/background.ts` is the Chrome glue.
- Unit tests: `pnpm test` at the root. End to end (Playwright Chromium, stub host in a temporary profile): `pnpm --filter @squurl/extension test:e2e`.
