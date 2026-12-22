# Squurl

A free, local-first Mac app for collecting design inspiration, with a Chrome extension, a built-in MCP server for agents, and phone capture. A Swift core (`native/`) owns the library; a React interface (`packages/`, `apps/mac-ui`) runs inside a WKWebView and talks to it through the Core API.

It is a showcase of product design as much as a tool, so how a thing looks, moves and reads is part of whether it works. `docs/design/principles.md` is the standing brief: the content takes the stage, the interface recedes. `docs/design/words.md` holds the voice.

`just --list` names every command. `docs/adr/` says why the big choices were made. `docs/notes/` holds traps that cost earlier builders an hour; search it when something behaves oddly (`grep -ril <word> docs/notes`).

## What holds, and why

- **Every feature is a Core API command first.** The interface, MCP, CLI and extension are all clients of it, so none gets a private path to the data. `ui` and `app` never import a transport; the host passes in a `CoreClient`.
- **The Zod schemas in `packages/api` are the only source of API types.** `just gen` writes the TypeScript, JSON Schema and Swift from them, so edits to generated files are lost. The API is frozen at 1.0.0: `packages/api/frozen/` is never edited, because released clients depend on it. A schema change lands on its own, before what uses it.
- **A library made by any earlier version keeps opening.** People's collections live in it, and there is no server copy. Changes to stored data come with a migration and a fixture.
- **Agents get only what a person gave them:** off by default, paired one by one, scoped, logged and undoable. Nothing runs hidden or launches the app in the background.
- **It costs nothing to run.** No servers, paid services, accounts or telemetry. The update check is the only network call the app makes by itself.
- **The work is original.** The app that inspired it, GatherOS, has no license: take ideas from it, never code, assets, words or pictures. Sample pictures need a line in `brand/PROVENANCE.md`.
- **The repository is public.** Real emails, tokens, account ids, local paths and large binaries stay out of every file, commit and pull request. New dependencies need a permissive license and a good reason.

## Proving a change

- The stories run on a mock core, which has hidden real defects before: every note and link once drew blank in the app while all its pictures passed. If a change depends on what the core sends, run it for real with `just smoke`, or look at it with `just pictures` (the app's window in its main states).
- For anything people see, look at it: light and dark, narrow and wide, with awkward data (long, empty, missing, a great many). Put pictures in the pull request.
- Run the tests for what you changed as you go, and the full checks once, at the end. A test that fails is a failure: find the cause rather than retrying, sleeping or skipping, and fix a flaky test where it is flaky.
- GitHub's Macs run the Swift tests and smoke on a pull request whose files can affect them, and the long browser runs on main each night. `just checks` names what a branch needs (`scripts/checks.ts` is the map). Each is a `just` recipe, and a pass here counts the same. A job that got no machine has not run, which is not a pass.
- Builds and browser tests are heavy and share the machine with other sessions, so run them through `scripts/slot`, wrapping only the outermost command.

## On this Mac

People work on it while tests run. Tests use scratch folders, never the real library, support folder, settings or browser profiles. Nothing takes the screen, pointer, focus or clipboard, or touches display and power settings. Stop whatever you start: a leftover app fails the next run.

## Writing

Comments explain the code to someone who has only the code: no lane names, round numbers or dates. Commits follow Conventional Commits.
