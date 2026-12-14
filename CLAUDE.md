# Squurl

A free, local-first Mac app for collecting design inspiration, with a Chrome extension, built-in MCP for agents, and phone capture. Site: squurl.com.

This page is the only required reading. `docs/plan.md` holds the approved plan (decisions, architecture, phases, the parity checklist): read the sections your change touches. When you meet trouble in an area, search `docs/notes/` for it (`grep -ril <word> docs/notes`); the notes hold what cost earlier builders an hour and cannot be read from the code.

## Rules that never bend

- **Original work only.** The reference product (GatherOS) has no license. Never copy its code, assets, copy or sample images. Features and interaction ideas only.
- **$0 running cost.** No servers, paid APIs, accounts or telemetry. The only automatic network call is the update check.
- **Agent access is intentional.** Off by default, paired per client, scoped, logged, undoable. Nothing runs hidden; nothing launches the app in the background.
- **Build as if this repo goes public.** No secrets, personal data, machine-specific paths or large binaries in git. Every sample image needs a line in `brand/PROVENANCE.md`.
- **Visual decisions belong to Will** (owner and art director) and are made from mockups, screenshots or recordings, never from written descriptions. If your task needs a visual decision that hasn't been made, stop and report it. The standing brief is `docs/design/principles.md`: content takes the stage, the interface recedes, and polish comes from refinement rather than branding.
- **Every feature is a Core API command first.** The UI, MCP, CLI and extension are all clients. Never give one client a private path into the data.

## Architecture in brief

- `native/`: Swift package `SquurlKit` (Models, Store, Search, Ingest, Intelligence, Spool, Core, IPC, MCP, Link, Shell) plus a thin AppKit app that hosts the interface in a WKWebView.
- `packages/api`: Zod schemas are the single source of truth for the Core API. They generate TypeScript types, JSON Schema and Swift types. Never hand-edit generated code; change the schema and run `just gen`.
- `packages/*`: `core-client` (transports), `core-mock` (in-browser core), `data`, `tokens`, `dither`, `ui`, `canvas`, `app`. Nothing in `ui` or `app` imports a transport; the host passes in a `CoreClient`.
- `apps/*`: `mac-ui` (bundled into the app), `workbench` (Storybook), `site` (static), `extension`, `extension-sources`.
- `spikes/<name>/`: throwaway experiments. Standalone, not part of the workspace. Findings go in `docs/spikes/<name>.md`.

## Commands

`just` is the one entry point; `just --list` names every recipe.

- `just bootstrap`: Homebrew tools (`Brewfile`), `pnpm install`, git hooks. Node is pinned by `.nvmrc`, pnpm by `packageManager`.
- `just dev`: the interface in the browser against the mock core.
- `just gen`: regenerate the API types, JSON Schema and Swift from the Zod schemas in `packages/api`.
- `just build`: interface bundle, extension, site, Swift package and `Squurl.app` (ad-hoc signed, under `native/.build/xcode/Build/Products/Release/`). `just build-debug` makes the Debug app for a session on a temporary folder (`docs/dev/debug-session.md`).
- `just test`: `swift test`, the conformance suite against the real core, and Vitest.
- `just lint`: generator drift, notices, provenance, icons, Biome, `tsc`, `swift format lint --strict`, the AppKit boundary check, `gitleaks detect`.
- `just verify`: lint, test, build. The full gate.
- `just parity`: summary of `docs/parity.yaml`; fails if a done row has no tests.

Outside `verify`:

- `just ui-snap`: the screenshot matrix against committed baselines, macOS only (`update` rewrites failing pictures, `film` writes motion filmstrips).
- `just ui-test`: interaction tests in WebKit and Chromium against the built workbench.
- `just smoke`: builds both apps and runs them headless on temporary folders: the page scheme, the bridge both ways, media, the 120 Hz override, the app's service, then the Debug app's launch checks.
- `just site-test`, `just extension-real`, `just update-test`, `just bench`, `just release`: the site's tests, the extension against the real native host, one whole update on 127.0.0.1, the performance budgets, the release files. Each recipe's comment in the `justfile` says more.

## How work is done here

- **One builder owns a change** from start to landing: read the code, decide, build, prove it, land it. A brief gives the goal, the decisions already made and what done looks like; say what you chose in the pull request.
- **Contract first.** An API schema change is its own change and lands before anything that depends on it, so every client builds against a contract that exists.
- **Prove it by running it.** Done means you saw the brief's "done when" hold, not that the code reads right. The stories run on a mock core, which has hidden real defects; when a change depends on what the real core sends, prove it with `just smoke`.
- **Gates.** Run the gates your diff needs once, on the final tree after your last rebase. The pull request's own check runs lint, types, unit tests, the interface build, parity and the secret scan; `just verify` is needed when Swift, the contract or the tooling changed. While working, run the narrow test for what you change.
- **A failing test is a failure.** Run it once more alone only to learn whether it is a break or a flake; fix a flake at its cause or report it by name. Retrying to green, sleeping past it or skipping it hides a defect.
- **Heavy commands** (gates, Swift builds and tests, Xcode, Playwright) go through `scripts/slot`, which limits how many run on the shared machine at once. Wrap only the outermost command.
- **The owner's machine.** Tests use scratch folders, never the real library or support folder; anything you start, you stop in the same command; nothing touches the screen, focus, clipboard or power. A leftover app has failed every later gate on the machine.
- **Branches and commits.** `lane/<area>/<topic>`, Conventional Commits, small changes (under about 400 changed lines, not counting generated code), so a change can be reviewed in one sitting.
- **Notes.** Add a line to the note for your area in `docs/notes/` only when it would save the next builder an hour and cannot be found by reading the code; a fact that belongs beside one piece of code goes in a comment there instead.
- **Dependencies.** Add one only when it clearly earns its place, with a permissive license (MIT, BSD, Apache-2.0, ISC; OFL for fonts), and name it in the pull request; everything shipped is listed in the notices.
- **Privacy.** Real emails, tokens, account ids and local absolute paths stay out of committed files, because the repository is public.
