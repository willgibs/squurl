# Squurl

A free, local-first Mac app for collecting design inspiration, with a Chrome extension, built-in MCP for agents, and phone capture. Site: squurl.com.

Start here: `docs/plan.md` holds the approved plan (decisions, architecture, phases, the parity checklist). Read the sections your task touches before changing anything.

## Rules that never bend

- **Original work only.** The reference product (GatherOS) has no license. Never copy its code, assets, copy or sample images. Features and interaction ideas only.
- **$0 running cost.** No servers, paid APIs, accounts or telemetry. The only automatic network call is the update check.
- **Agent access is intentional.** Off by default, paired per client, scoped, logged, undoable. Nothing runs hidden; nothing launches the app in the background.
- **Build as if this repo goes public.** No secrets, personal data, machine-specific paths or large binaries in git. Every sample image needs a line in `brand/PROVENANCE.md`.
- **Visual decisions belong to Will** (owner and art director) and are made from mockups, screenshots or recordings, never from written descriptions. If your task needs a visual decision that hasn't been made, stop and report it. The standing brief is `docs/design/principles.md`: content takes the stage, the interface recedes, and polish comes from refinement rather than branding.
- **Every feature is a Core API command first.** The UI, MCP, CLI and extension are all clients. Never give one client a private path into the data.

## Architecture in brief

- `native/`: Swift package `SquurlKit` (Models, Store, Search, Ingest, Intelligence, Core, IPC, MCP, Shell) plus a thin AppKit app that hosts the interface in a WKWebView.
- `packages/api`: Zod schemas are the single source of truth for the Core API. They generate TypeScript types, JSON Schema and Swift types. Never hand-edit generated code; change the schema and run `just gen`.
- `packages/*`: `core-client` (transports), `core-mock` (in-browser core), `data`, `tokens`, `dither`, `ui`, `canvas`, `app`. Nothing in `ui` or `app` imports a transport; the host passes in a `CoreClient`.
- `apps/*`: `mac-ui` (bundled into the app), `workbench` (Storybook), `site` (static), `extension`, `extension-sources`.
- `spikes/<name>/`: throwaway experiments. Standalone, not part of the workspace. Findings go in `docs/spikes/<name>.md`.

## Commands

`just` is the one entry point. `just verify` is the merge gate.

Exist now:

- `just bootstrap`: Homebrew tools (`Brewfile`), `pnpm install`, git hooks. Node is pinned by `.nvmrc`, pnpm by `packageManager`; there is no mise.
- `just dev`: the interface in the browser against the mock core.
- `just gen`: regenerate the API types, JSON Schema and Swift from the Zod schemas in `packages/api`.
- `just build`: interface bundle, Swift package and `Squurl.app` (ad-hoc signed, under `native/.build/xcode/Build/Products/Release/`).
- `just test`: `swift test` and Vitest.
- `just lint`: Biome, `tsc --noEmit`, `swift format lint --strict`, the AppKit boundary check, `gitleaks detect`.
- `just verify`: lint, test, build.
- `just parity`: summary of `docs/parity.yaml`; fails if a done row has no tests.

Also present, outside `verify`:

- `just ui-snap`: the screenshot matrix against committed baselines, macOS only (`just ui-snap update` rewrites them; `just ui-snap film` writes motion filmstrips).
- `just ui-test`: interaction tests in WebKit and Chromium.
- `just smoke`: builds the app and runs it headless through the URL scheme, the bridge and the frame-rate check.

Planned, not yet present: `bench`, `release`. A spike documents its own commands.

## How work is done here

- **Lanes.** Work happens in a lane with owned paths (see `docs/lanes/`). Stay inside your paths. If you need a change elsewhere, say so in your report instead of making it.
- **Contract first.** An API schema change is its own change and merges before anything that depends on it.
- **Heavy commands.** When several lanes run at once, wrap `just verify`, Swift builds and tests, Xcode and Playwright runs in `scripts/slot` (for example `scripts/slot just verify`). It limits heavy jobs machine-wide; wrap only the outermost command.
- **Branches and commits.** `lane/<lane>/<topic>`, Conventional Commits, small changes (under about 400 changed lines, not counting generated code). Commit your work on your branch; do not push and do not merge. The orchestrator pushes, reviews and merges.
- **Verify before you report.** Run the gate that applies (`just verify`, or the spike's own checks) and say exactly what passed, what failed and what you could not run. Never report something as working that you did not run.
- **Learnings.** Read `docs/learnings.md` and every file in `docs/learnings/` before you start. When you finish, add one new file, `docs/learnings/<yyyy-mm-dd>-<lane>-<topic>.md`, with at most five lines: things the next agent would otherwise rediscover. Do not edit `docs/learnings.md` or another lane's file; a file of your own cannot conflict with anyone's.
- **Reports.** End with: what changed (paths), how it was verified, what is left or uncertain, and anything that needs Will. Ten lines or fewer unless asked for more.
- **Dependencies.** Add one only when it clearly earns its place, with a permissive license (MIT, BSD, Apache-2.0, ISC; OFL for fonts). Say so in your report.
- **Privacy.** Never put real emails, tokens, account ids or local absolute paths in committed files.
