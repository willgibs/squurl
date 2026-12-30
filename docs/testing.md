# Tests

What each suite proves, and when to run it. While you work, run the narrow test for what you changed. A landing waits for little ([On GitHub](#on-github)); a release waits for everything.

A feature gets one test of what a person does with it, and unit tests where its logic can go wrong. A state that only looks different gets a story. That is enough: tests are read, run and mended for as long as they exist.

## The everyday ones

| Command | What it proves | Run it when |
|---|---|---|
| `pnpm test` | The packages' logic, the contract's promises, the repository's own scripts, and every conformance scenario on the mock core. No browser, any system, seconds | Always |
| `swift test --package-path native` | The core, the store, the socket, the MCP server, the command line and the native host, on temporary libraries. Several suites start the built programs, not only their code | You touched `native/` |
| `just test` | Both of the above, and the conformance scenarios on the real core | You touched the contract |
| `just lint` | Generated code is current, types, formatting, license notices, a source for every picture, no AppKit outside the shell, no secrets | Always |
| `just verify` | `lint`, `test` and a whole build | Swift, the contract or the tooling changed |

## The ones with a browser or the app

| Command | What it proves | Run it when |
|---|---|---|
| `just ui-test` | The interface answers real keys, clicks and drags: focus order, menus, dialogs, selection, undo, accessible names. WebKit, which the Mac app uses, and Chromium, which stands for the site's visitors | The specs of what you touched, in WebKit. The whole of `just ui-test webkit` after a few landings, on a real Mac; both engines before a release |
| `just ui-snap` | No story changed its look. Every story, and the components in Dark as well, is compared with its picture in `apps/workbench/baselines`. Mac only, since fonts differ elsewhere | You touched the interface or a token |
| `just smoke` | The two built apps work as apps: the page loads, a picture goes in and its thumbnail comes back, another program pairs and adds, one copy runs, the window returns to its place | The app must show your change, or you touched `native/` |
| `just real` | A few walks a person takes, on the app's own page in a headless browser and the real core: a first start, folders and an Eagle library in and out again, a detail, finding and filing, a search that is kept, an agent let in. Each asks the window and the core ([how to add one](../apps/mac-ui/real/README.md)). Under a minute once built | You touched what the interface asks of the core, or what the core answers |
| `just site-test` | squurl.com as built: its pages with JavaScript off, the live demo, no cookie and no request to another site, its pictures, its speed | You touched the site, or the interface it shows |
| `just extension-real` | The Chrome extension through the real native host and service into a real library | You touched the extension or the native host |

## The ones for a release

- `just update-test` updates one copy of the app to another, from a server on the same Mac.
- `just release --rehearsal <version>` makes and checks every file of a release, and publishes nothing.
- `just bench` measures the [performance budgets](performance.md).

## Two cores, one set of scenarios

The stories and most interface tests run on the mock core, which is quick and needs no Mac. That is only safe because the mock and the real core play the same scenarios: `packages/api/conformance/scenarios`, one YAML file per rule, sent as requests and compared answer by answer. A new command needs a scenario; a test fails without one. `not-yet.json` beside them names the commands a core does not answer yet, whose scenarios wait. [Its README](../packages/api/conformance/README.md) explains the format.

The mock can still hide a fault in what the real core sends, so a change that depends on that is proven with `just real` or `just smoke`.

## What the tests keep to

- Temporary folders only. `just smoke` checks that it left the person's own Squurl and browser folders as it found them.
- The suites show no window and never take the focus. `just bench window` does, and only a person runs it.
- A failing test is a fault in the code or in the test. It is never run again until it passes. One that has gone red twice with nothing wrong in the app is deleted, and the commit says why.

## On GitHub

Every pull request runs what needs no Mac: lint, types, unit tests, the interface's build and the secret scan, in about three minutes. If it changes native code, the bridge or what the interface asks of the core, `just smoke` and `just real` run too, and the whole Swift suite where a mistake would cost someone their library or let a program in: the contract, the schema, deletion, and who may ask the core for what. The recipes are the same on a developer's own Mac, and a pass in either place counts.

On `main` all three run after landings, and the interaction tests, the pictures, the site and the extension each night, over whatever landed since each last passed. A `main` whose Swift side fails takes nothing but the fix. The night's runs stop nothing. Before a release, `just release-check` runs everything on one commit, and all of it must pass.

The interaction tests are shared among three machines: WebKit, which the app is, in two halves on two Macs, and Chromium, which stands for the site's visitors, on Linux. A few tests are tagged `@mac`, because only the Mac's own font or keys can show what they are about; those run in Chromium on a Mac. GitHub's Macs are virtual and slow, and a few of the four thousand timed presses miss their moment there each night, a different few. So a red one is run on a real Mac first: red there too, it is a fault to find; green there, it says nothing of the app.

`scripts/checks.ts` maps files to checks, and `just checks` prints the ones a branch needs. A check that never got a machine has not run, which is not a pass.

When GitHub has no Mac to give, a spec can at least be read in WebKit on one of its Linux machines, which start at once: `playwright install --with-deps webkit`, then `--project=interaction-webkit`. That is never a pass for the Mac. The fonts are others, so a red line about text to the pixel is no fault, nor is one about the Mac's own keys (Command-A selects nothing there).

A browser test that fails says so in the log at once, and its trace is kept with the run for a week, under "failed pictures and traces": `pnpm exec playwright show-trace <trace.zip>` plays it. The interaction tests and the pictures end by themselves a few minutes before their step would be cut off (`WORKBENCH_MINUTES` in `checks.yml`), so that the log also names every failure at the end and counts the tests that never ran.

## What no test proves

A person does these before a release, on a real Mac:

- **In and out.** Drag a file and a PDF in from Finder, and a picture in from a browser. Drop on the Dock icon, use Open With and the Services menu. Drag a card to the desktop, into Mail and into another app, also at 150 percent text. Paste, and share.
- **Chrome.** Save a page, a picture and a video from the right-click menu of an everyday Chrome, on a dozen real sites. Open a link in the default browser.
- **iPhone.** The shortcut, also with a collection that takes new saves. A video saved without its place says none in Photos.
- **Screenshots.** With Squurl watching the folder: a whole screen, a window, one that lies behind, a selection, one while the screen is locked.
- **Over other apps.** The panel and Keep in Sight over a full-screen app, on a second display and with Stage Manager; the shortcut taken from other apps and given back.
- **Hands and eyes.** Scroll and pinch on a trackpad, the held key on a long 4K video, an HDR frame, the color lens against Digital Color Meter, the glass over a moving picture, Quick Look.
- **VoiceOver.** The ten short tasks, the grid, the open picture, the lens and a list whose order is changed.
- **Big and strange.** A real Eagle library, a folder on a disk that is pulled out, a full disk, files only in iCloud, a real `.avi` and `.mkv`, a collection file that went through Mail and Messages.
- **Agents.** A real agent app set up from Settings: describe a hundred pictures, find some of them, point at three things in a screenshot, make a board.
- **Update.** From the published feed.
