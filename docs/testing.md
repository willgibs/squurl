# Tests

What each suite proves, and when to run it. While you work, run the narrow test for what you changed. Before it lands, run the specs and stories of what you changed; the full browser suites run afterwards ([On GitHub](#on-github)).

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
| `just ui-test` | The interface answers real keys, clicks and drags: focus order, menus, dialogs, selection, undo, accessible names. WebKit, which the Mac app uses, and Chromium | You touched the interface |
| `just ui-snap` | No story changed its look, light or dark. Every story is compared with its picture in `apps/workbench/baselines`. Mac only, since fonts differ elsewhere | You touched the interface or a token |
| `just smoke` | The two built apps work as apps: the page loads, a picture goes in and its thumbnail comes back, another program pairs and adds, one copy runs, the window returns to its place | The app must show your change, or you touched `native/` |
| `just site-test` | squurl.com as built: its pages with JavaScript off, the live demo, no cookie and no request to another site, its pictures, its speed | You touched the site, or the interface it shows |
| `just extension-real` | The Chrome extension through the real native host and service into a real library | You touched the extension or the native host |

## The ones for a release

- `just update-test` updates one copy of the app to another, from a server on the same Mac.
- `just release --rehearsal <version>` makes and checks every file of a release, and publishes nothing.
- `just bench` measures the [performance budgets](performance.md).

## Two cores, one set of scenarios

The stories and most interface tests run on the mock core, which is quick and needs no Mac. That is only safe because the mock and the real core play the same scenarios: `packages/api/conformance/scenarios`, one YAML file per rule, sent as requests and compared answer by answer. A new command needs a scenario; a test fails without one. `not-yet.json` beside them names the commands a core does not answer yet, whose scenarios wait. [Its README](../packages/api/conformance/README.md) explains the format.

The mock can still hide a fault in what the real core sends, so a change that depends on that is proven with `just smoke`.

## What the tests keep to

- Temporary folders only. `just smoke` checks that it left the person's own Squurl and browser folders as it found them.
- The browser suites show no window. What starts the Mac app (`just smoke`, `just update-test`, `just bench`) can show its window and take the focus. On GitHub's Macs nobody is there to see it.
- A failing test is a fault in the code or in the test. It is never run again until it passes.
- [`docs/parity.yaml`](parity.yaml) lists what Squurl does and the tests that hold each part. `just parity` fails when one of them is missing.

## On GitHub

Every pull request runs what needs no Mac: lint, types, unit tests, the interface's build, `just parity` and the secret scan. If it changes the Swift side or the contract, one of GitHub's Macs runs the Swift tests too, and if it changes native code, the bridge or what the interface asks of the core, `just smoke`. The recipes are the same on a developer's own Mac, and a pass in either place counts.

The interaction tests, the pictures, the site and the extension run on `main` after a landing, over whatever landed since each last passed. Before a release, `just release-check` runs everything on one commit, and all of it must pass.

`scripts/checks.ts` maps files to checks, and `just checks` prints the ones a branch needs. A check that never got a machine has not run, which is not a pass.

## What no test proves

A script cannot do these, so a person does them before a release: drag a file in from Finder or a browser and out to another app, drop on the Dock icon, use the Services menu, look at the glass over a moving picture, listen with VoiceOver, save from a real iPhone, and update from the published feed.
