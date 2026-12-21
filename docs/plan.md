# Squurl: build plan

> Approved 2026-11-13. Steps tied to the owner's own accounts (domain cutover, cleanup of earlier experiments, his personal checklist) are kept outside the repo.

## 1. Context

Will owns squurl.com and wants a standout portfolio product there: **Squurl**, a free Mac app for collecting design inspiration, with a Chrome extension and a download site. The reference is GatherOS (gatheros.co, repo `BrettfromDJ/GatherOS`). Squurl should match its feature set and interaction model, with an original identity (light-touch and subtly digital: a pixel acorn, ordered dithering) and a higher craft bar.

Research found that GatherOS is a ~120 MB Electron app whose AI runs through a paid OpenAI proxy behind a $4.99/month subscription, with accounts and a licensing server. It has no mobile capture, no sync and no agent access. Its repo has **no license**, so Squurl copies nothing: we take features and interaction ideas only, and all code, design and sample imagery are original.

Squurl's angle: everything runs on the user's Mac for free (on-device AI, no accounts, no servers), agents are first-class through built-in MCP, and capture works from a phone.

## 2. Requirements (from Will)

1. A Mac app downloadable from squurl.com plus a Chrome extension, with GatherOS's features and a similar interface.
2. Looks very cool, with incredibly smooth and seamless UX. The brand is refined and light-touch: a subtle digital theme. Themed feature names are welcome, never jokey.
3. **$0 running cost at any scale.** No servers or paid APIs that we operate, no accounts, nothing that bills or gets cut off when usage grows.
4. **MCP built in**, generic for anyone's agents, across all features. Agent access is intentional and visible, never ambient or secret. Example: Will's agent bulk-imports his bookmarks into Squurl and keeps the two in sync in both directions.
5. **Mobile capture must exist.**
6. Built by an orchestrator (Fable) running Opus and Sonnet agent lanes. The codebase, docs, workflows and pipelines are the orchestrator's to design. Will is product visionary, art director and tastemaker, and does the human-only tasks.
7. Clean up the earlier squurl experiments.

## 3. Decisions

### Locked with Will (2026-11-13)

| Decision | Choice |
|---|---|
| App foundation | Swift core + React/TypeScript/Tailwind interface inside a native web view (WKWebView) |
| Apple Developer Program ($99/yr) | Free route now. Developer ID signing, notarization and a native iPhone app are a switch decided at launch. |
| Source visibility | Build as if public at launch (MIT-ready, no secrets, clean history), but the repo may stay private. Downloads and updates must not depend on the main repo being public. The site does not lean on "open source" messaging. |
| Visual decisions | Made from mockups, never from words. |

### Working defaults (tell me if you want any changed)

| Topic | Default | Why |
|---|---|---|
| Brand direction | **Decided at Checkpoint 1: C "Glass + grid"**, with a second round of mockups to refine it. See `docs/design/principles.md` and `docs/adr/0006-brand-direction-content-first.md`. | Will: the interface should recede behind the content, with feature-rich minimalism and polished refinement. |
| Minimum macOS | 26 | It is what we can test; it has the web engine features the motion relies on. |
| squurl.com hosting | Cloudflare (static assets), replacing the old Vercel project | Unmetered static traffic and the domain is already there. Vercel Hobby pauses a site that exceeds its limits. |
| Downloads | A public releases-only repo `willgibs/squurl-releases`, created when the first build ships, behind stable URLs `squurl.com/download` and `squurl.com/appcast.xml` | Free, and independent of the main repo's visibility. |
| Signing on the free route | One stable self-signed certificate (not ad-hoc) | macOS then keeps Screen Recording and Photos permissions across updates. |
| Social sync (X, Instagram, Cosmos) | Included, opt-in and visible, shipped as a separate optional extension in a later phase | It relies on those sites' private data, which breaks their terms and can get a store listing pulled. Keeping it separate protects the main extension. |
| Agent connects while Squurl is closed | A clear "Open Squurl to continue" error, plus an optional setting that lets agents open Squurl visibly | Nothing runs hidden. |
| Names | Plain words in the interface: Library, Collections, Boards, Inbox, Rediscover. The themed names proposed earlier (Cache, Forage, Kernel) are dropped unless Will asks for them. | Follows the Checkpoint 1 decision against opinionated branding inside the experience. Code identifiers were always plain. |
| Visual search model | SigLIP 2 (Apache-2.0) as an optional ~200 to 400 MB download; Apple's built-in vision works with no download | Apple's MobileCLIP is research-only, so it can't ship. |
| Default library location | `~/Pictures/Squurl/Main.squurllibrary` | A real, movable package of real files. |
| Schedule | Phases gated by exit criteria, no calendar dates | Agent lanes don't map to weeks. |

## 4. What we're building

| Surface | What it does |
|---|---|
| Mac app | Library grid, Collections, Boards (infinite canvas), Inbox, in-place search, inspector, focused view, Forage, Settings (including Agents, Sources, iPhone capture, Kernel) |
| Chrome extension | Right-click save, capture panel (visible page, area, full page, URL), connection status |
| Sources extension (optional) | X bookmarks, Instagram saved posts, Cosmos saves |
| MCP server and CLI | Every feature, for any agent, with consent, activity log and undo |
| Phone capture | iPhone share-sheet Shortcut into iCloud, a watched Photos album, Continuity Camera, watch folders |
| squurl.com | Landing page with a live demo of the real interface, download, agent and iPhone setup, privacy |

**Scope.** Appendix A is the parity checklist. Each row becomes an entry in `docs/parity.yaml` with a status and test ids, and a row is only "done" when it has tests.

**Where Squurl differs from GatherOS on purpose**
- Free and on-device: no accounts, no subscription, no cloud AI.
- Agents and phone capture exist.
- Search filters the current view in place instead of opening a separate screen.
- One Inbox for unsorted saves, phone captures and agent imports, with keyboard triage.
- One undo history shared by you and agents, with provenance on every item ("Added by Claude Code").
- Real macOS context menus, drag-out, Quick Look and color sampler.
- The interface never loads the whole library; it asks for windows of it.

## 5. Architecture

### 5.1 One Core API, many clients

```
React UI ── bridge ───────────────────────┐
Agents ──── squurl mcp (stdio shim) ──────┤
CLI ──────────────────────────────────────┤ local socket ─► Core (command bus)
Chrome ──── native-messaging host ────────┘                 ├ Store: SQLite + real files
Inbox spool ◄── iPhone Shortcut, watch folders, Photos      ├ Search: full-text, color, vectors
                                                            ├ Ingest: dedupe, thumbnails, palettes
                                                            └ Intelligence: OCR, embeddings, tags
```

- **Every feature is a command first.** Commands are named `noun.verb` (`items.query`, `items.add`, `canvas.applyOps`, `sync.changes`, `history.undo`).
- **Single source of truth:** Zod schemas in `packages/api` generate TypeScript types, JSON Schema (for MCP tool inputs) and Swift types. Generated code is committed and CI fails on drift.
- **Windowed queries:** `items.query` returns a query id, a total and compact layout pages (`id, width, height`); the UI then fetches full records only for what is on screen.
- **Scopes per client:** read, add, organize, canvas, settings, destroy. The UI has all; agents never get settings or destroy; the extension gets add plus a limited read.
- **Undo:** every change stores its inverse in an activity log, so any action or whole agent session can be undone.
- **Sync primitives:** stable ids, a revision on every row, a change feed with cursors, and external references (system + external id) for idempotent imports.
- **Conformance suite:** one set of scenarios runs against the in-browser mock core, the real core headless (`squurl rpc --stdio`), and the MCP shim. This is how agents verify features without a human.

### 5.2 Native core (Swift, in `native/`)

- **One SwiftPM package, `SquurlKit`.** Targets: Models, Store, Search, Ingest, Intelligence, Core, IPC, MCP, Shell. Everything except Shell avoids AppKit so it can compile for iPhone later.
- **Executables** inside `Squurl.app/Contents/Helpers/`: `squurl` (CLI, `squurl mcp`, `squurl rpc`) and `SquurlNativeHost` (Chrome bridge).
- **Dependencies:** GRDB (SQLite), Sparkle 2 (updates), swift-argument-parser. Nothing else.
- **Library on disk:** a `.squurllibrary` package holding `squurl.db`, `originals/YYYY/MM/<slug>--<id>.<ext>` (real files), `derived/` (thumbnails, posters, vectors; regenerable) and `snapshots/` (7 daily + 4 weekly).
- **Schema:** items, media, collections (one level of nesting), tags, colors, text, full-text index, embeddings, boards and canvas nodes, dismissed social ids; plus `external_refs`, `changes`, `activity`, `clients` and `jobs` for sync, undo and agents.
- **Shell:** a WKWebView with a `squurl-app://` scheme for the bundled UI and a `squurl-media://` scheme for thumbnails, originals and seekable video.
- **Native pieces the UI drives:** context menus, file drag-out, Quick Look, color sampler, share sheet, an overlay web view for live URL items, window drag regions.
- **System integration:** global capture hotkey, `screencapture` picker, menu-bar item, Dock drops, Services item, native toast panel, deep links, single instance.

### 5.3 Interface (React, in `packages/` and `apps/`)

- **Stack:** React 19 with the React Compiler, Vite, Tailwind v4 (CSS-first tokens), Motion, Base UI, TanStack Query and Router, Zustand, cmdk. Versions are pinned at bootstrap.
- **Rule:** nothing in the UI imports a transport. The host passes in a `CoreClient`, so the same app runs in the Mac shell, the workbench and the site demo.
- **Masonry:** our own layout function plus window culling, because the morph, lasso and keyboard navigation need stable rectangles for 50k items.
- **Boards:** our own engine (DOM with CSS transforms, an SVG layer for connectors). tldraw needs a paid license or a watermark, which breaks the $0 rule.
- **Mock core:** a full in-browser implementation of the Core API with seeded fixtures, used for development, tests, the site demo and the app's own sample library, which it holds in memory for as long as the samples are open. The person's library always runs on the real core.

### 5.4 Agents (MCP and CLI)

- **Transport:** stdio. Agent apps launch the bundled `squurl mcp` shim, which talks to the running app's local socket and never touches the database itself.
- **Tools:** about 18 task-shaped tools rather than one per command: search, get, get image, add (bulk), update, organize, manage collections and tags, trash, restore, boards (list, get, edit), find similar, sync upsert, sync changes, activity, undo, library info. Plus item and collection resources, and prompts for triage, moodboards and bookmark sync.
- **Consent:**
  - Off by default.
  - Each agent app is paired once in Settings → Agents, with one-click setup for Claude Desktop, Claude Code, Cursor and VS Code.
  - Scopes are chosen per client. No agent can change settings or delete permanently.
  - A toolbar indicator shows when an agent is connected or acting; an activity feed lists every action with undo per action and per session.
  - One click revokes a client; a switch pauses all agents.
- **Two-way sync:** `sync_upsert` is idempotent by external id and reports created, updated, unchanged or conflict; `sync_changes` returns changes since a cursor and hides the agent's own echoes.
- **Honest boundary:** the socket is reachable by any process running as the same user. Tokens identify clients for scoping and audit; visibility and undo are the real controls. The app says this plainly.

### 5.5 Chrome extension and bridge

- **Main extension** (WXT, Manifest V3, TypeScript): right-click save for images, links and pages; an in-page panel for visible, area and full-page capture and Save URL; connection status.
- **Bridge:** Chrome native messaging to `SquurlNativeHost`, which relays to the app's socket. If the app is closed, the capture is written to the Inbox spool and imported at next launch. The app is never launched hidden.
- **Host manifests** are written only for the browsers the user ticks in Settings.
- **Sources extension:** per-site adapters that read what the user's own pages load and their bookmark or save clicks. Background checking is a separate opt-in per source with a visible "last synced". An adapter turns itself off when a site's data shape changes. Importing from the sites' official data exports is the risk-free path.

### 5.6 Capture from a phone (no server)

- **iPhone Shortcut:** appears in the share sheet, accepts images, links and text, and saves into an iCloud Drive inbox that the Mac app watches and imports from. Installed from a QR code in Settings and on the site.
- **Photos album:** anything added to a "Squurl" album on the phone arrives through iCloud Photos.
- **Also:** Continuity Camera ("Import from iPhone"), Universal Clipboard paste, and generic watch folders (which cover Android through Drive or Dropbox).
- **Later, with the Apple programme:** a native iPhone app with a share extension and iCloud sync. Today's ids, revisions and change feed map straight onto it.

### 5.7 On-device intelligence

| Tier | Needs | Gives |
|---|---|---|
| 0 | Nothing | Text recognition, similar-image search, basic auto-tags, palettes and color search, titles from page and text |
| 1 | The optional SigLIP 2 download | Describe-it search ("orange poster with big type"), design-vocabulary auto-tags (~300 terms) |
| 2 | An Apple Intelligence Mac | On-device titles and descriptions |
| Optional | The user's own local model or API key | Generative extras such as image prompts |
| Agents | Any MCP client | Titles, tags, moodboards and variations using the agent's own model |

Vector search is a brute-force scan over compact vectors with Apple's Accelerate framework: about 77 MB and a few milliseconds at 100k items.

### 5.8 Site, downloads and updates

- **Site:** Vite with build-time prerendering: static HTML pages and the live demo in a same-origin frame (ADR 0010). The home page mounts the real interface against the mock core with about 300 public-domain museum images, each recorded in `brand/PROVENANCE.md`.
- **Downloads:** release files live in `squurl-releases`; `squurl.com/download` redirects to the latest.
- **Updates:** Sparkle 2 with an EdDSA-signed feed at `squurl.com/appcast.xml`. The signing key lives in the Keychain and Will's password manager, never in git.
- **Install on the free route:** a DMG with an illustrated "Open Anyway" step, plus a one-line installer for people comfortable in Terminal. With Developer ID later, the DMG just opens.
- **No telemetry.** The only automatic network call is the update check, which is disclosed and can be turned off.

## 6. Brand and design system

> Superseded in part at Checkpoint 1. Will chose direction C, so the dither motifs, pixel numerals and Geist-first type described below are no longer part of the interface. The mark is no longer the acorn either: see ADR 0013. The standing brief is `docs/design/principles.md`. The token layers and the motion rules below still apply.

- **Identity:** a pixel acorn whose cap is an ordered-dither pattern; lowercase wordmark; Geist Sans, Mono and Pixel (all open-licensed).
- **Tokens in three layers** (reference palettes, semantic roles, component values), switched by `data-direction` and `data-scheme` on the root. Components never branch on direction. Direction B is A with the accent set to ink and no glow, so it costs almost nothing to keep.
- **Signature motifs and how they're built:**

| Motif | Technique |
|---|---|
| Dithered fades and shadows | Small pre-generated mask tiles over a token color; no per-frame cost |
| Dither-in image loading | The core stores a 1-bit preview under 400 bytes; the image is revealed through 16 stepped dither frames in about 240 ms |
| Theme switch | A dither dissolve between light and dark, about 480 ms |
| Pixel numerals | Geist Pixel with tabular figures |
| Selection and lasso | Stepped pixel outline; marching-checker lasso border |

- **Crispness rule:** one "art pixel" is 2 CSS pixels, always drawn at whole-pixel positions. A test samples dither regions and fails if it finds anything but two colors.
- **Motion:** durations of 100, 160, 240, 360 and 480 ms; anything a gesture touches is an interruptible spring; only transform, opacity and stepped masks animate; reduced-motion fallbacks throughout; 8.3 ms frame budget on 120 Hz displays.
- **Process:** the first lane after approval explores the identity in Claude Design (logo studies, app icon, type, key screens in light and dark) and brings it to Checkpoint 1.

## 7. Repo, tooling and quality gates

```
squurl/
  CLAUDE.md  README.md  LICENSE  justfile  pnpm-workspace.yaml  biome.json
  native/          SwiftPM package SquurlKit + App/ (project.yml, thin AppKit shell)
  packages/
    api/           Zod schemas, code generation, conformance scenarios
    core-client/   CoreClient interface and transports
    core-mock/     in-browser core for development, tests, the site demo and the sample library
    data/          query hooks, push events, optimistic updates
    tokens/  dither/  ui/  canvas/  app/
  apps/
    mac-ui/        mounts the app with the bridge transport; bundled into Squurl.app
    workbench/     Storybook
    site/          static pages (Vite), live demo
    extension/     main extension        extension-sources/   optional social sources
  brand/           logo sources, icon, PROVENANCE.md
  docs/            adr/  parity.yaml  lanes/  notes/  runbooks/
  scripts/  .github/  .githooks/
```

- **Tools (all free):** Homebrew's `Brewfile`, `.nvmrc` and `packageManager` (pin versions), just (one task runner), XcodeGen (the Xcode project is generated, never hand-edited), `swift format`, Biome and `tsc`, WXT, Storybook with Vitest, Playwright (WebKit), gitleaks, create-dmg.
- **Commands:** `just bootstrap | dev | gen | build | test | lint | verify | ui-snap | smoke | bench | release | parity`.
- **Hooks:** pre-commit formats and scans for secrets; pre-push runs `just verify`.
- **CI:** a Linux job on every pull request (lint, types, unit tests, builds, generated-code drift, secret scan, WebKit interaction tests). A macOS job runs manually and nightly only when native code changed, to stay inside the free minutes while the repo is private.
- **Docs:** a root `CLAUDE.md` plus one per area; short decision records in `docs/adr/`; `docs/parity.yaml` as the source of truth for scope and status; lane briefs; short notes by area in `docs/notes/`, searched when needed; runbooks for release, cutover, cleanup and key recovery.

**Performance budgets** (`just bench`; a regression over 10% fails)

| Budget | Target |
|---|---|
| Download size | 45 MB or less |
| Cold launch to an interactive grid (10k items) | 1.0 s or less |
| Scrolling 50k items | No frame over 16 ms in a 5 s scroll; 8.3 ms target on 120 Hz |
| Search p95 (50k items) | 50 ms or less |
| Idle memory | 250 MB or less |
| Interface initial JavaScript | 300 KB gzipped or less |
| Site largest contentful paint | 1.5 s or less |
| Interface answer to a common action (open, step through and close the focused view; a card's menu; open the palette, a letter in it; switch collection; the Inspector; shift-click selection; Settings) | 50 ms or less from the input to the frame drawn with the answer, median, headless WebKit, 10k items on the mock core (`just bench clicks`) |
| Palette saves for a typed word | 250 ms or less from the last key, 120 ms of it the palette's wait for typing to pause |

## 8. How the build runs

- **Orchestrator (this session):** owns the API contract, briefs, merges, gates and the art-direction loop with Will.
- **Lanes are subagents**, each in its own git worktree. Opus takes architecture and design-heavy work (schema, shell and bridge, canvas engine, design system, reviews). Sonnet takes well-specified implementation, tests and docs. No separate sessions unless Will asks.
- **Scripted workflows** handle uniform fan-out with a verify stage, such as one handler plus one conformance scenario per command, or parity audits.
- **Contract first:** a schema change is its own change, merged before dependent lanes start. UI lanes build against the mock core; core lanes build against the conformance suite.
- **Lane briefs** name the goal, owned paths, contract version, gates and return format (ten lines or fewer plus a diff summary). Agents search `docs/notes/` for their area when they meet trouble and add only what would save the next builder an hour.
- **Git:** trunk-based. I commit on short-lived `lane/<lane>/<topic>` branches and squash-merge to `main` through small pull requests (under about 400 changed lines). Pushes go only to the private `willgibs/squurl`.
- **Merge gate:** rebase, `just verify`, and for interface changes a screenshot diff and motion filmstrips.
- **Art direction:** Will sees real visuals at checkpoints (Claude Design canvases, screenshots, short recordings).

## 9. Phases

**Phase 0: foundations and spikes**
- Repo skeleton, toolchain, hooks, CI, docs and the first decision records.
- Native spikes, in parallel:
  - shell smoothness (120 Hz, seekable video, drag regions, drag-out)
  - self-signing, Gatekeeper, a full update cycle and permission persistence
  - SigLIP 2 conversion
  - Shortcut to iCloud to Mac
  - Zod to Swift generation
  - the MCP shim in real agent apps
  - the native host and spool
- Interface spikes: 50k masonry inside the shell, card morph, dither kit and dissolve, shadow-DOM panel, a board with 300 images.
- Brand exploration in Claude Design.
- Placeholder site and domain cutover.
- **Exit:** `just bootstrap && just verify` passes on a clean clone; spike findings are recorded.
- **Checkpoint 1 (Will):** brand direction and names. This lands before the API is frozen, because names leak into tool names.

**Phase 1: contract and thin slice**
- API v0, Store and Core, shell and bridge, CLI and MCP shim, interface shell and grid, extension right-click save.
- **Exit:** an image dropped, pasted or saved from Chrome appears in the grid; an agent can add, list and search over MCP with pairing, activity and undo; conformance passes on the mock and the real core.
- **Checkpoint 2 (Will):** hands-on with the slice and the first pass of the design system.

**Phase 2: parity breadth** (parallel lanes)
- Capture and import, organizing, viewing, search, intelligence, Boards, settings and system, extension panel, phone capture, Sources extension, onboarding and starter pack.
- **Exit:** at least 90% of parity rows done with tests; the extension submitted to the Chrome Web Store as unlisted.
- **Checkpoints (Will):** a visual review per surface; the iPhone test.

**Phase 3: craft and performance**
- Motion, sound, accessibility, budgets; the site with its live demo.
- **Exit:** budgets met; every visual baseline signed off by Will.

**Phase 4: launch**
- Privacy page, third-party notices, history audit, the Apple Developer and repo-visibility decisions, the 1.0 release, the public store listing.
- **Exit:** download, install and update verified on a clean macOS user account.

## 10. Top risks

| Risk | How it's handled |
|---|---|
| Web-view smoothness (120 Hz, 50k masonry, morph) | First spike, before anything is built on it; a known private override exists; animations stay on the compositor |
| Free-route signing and permissions | Spike a full install and update cycle; Developer ID is the fallback |
| Size of the Boards engine | Its own lane, staged: images, text and frames first; connectors and alignment after |
| Social sync fragility and terms | Separate extension, opt-in, self-disabling adapters, official-export import |
| iCloud inbox lag or failure | Spike it; Photos album and watch folders are alternatives |
| Embedding model size or quality | Spike it; Tier 0 works without it; OpenAI CLIP (MIT) is the runner-up |
| MCP spec and client churn | A thin generated layer; two protocol revisions supported; tested in real agent apps |

## 11. Verification

- **Every change:** `just verify` (lint, types, generated-code drift, Swift and TypeScript tests, conformance on both cores, build).
- **Interface:** Playwright WebKit interaction tests; screenshot baselines for each story across direction, scheme and reduced motion; motion filmstrips at 0, 25, 50, 75 and 100%; the two-color crispness test.
- **Performance:** a frame probe run inside the real app shell for scripted scenarios (scroll 50k, morph, lasso, pan a board), checked against the budgets.
- **Built app:** `just smoke` builds a Release app, launches it on a temporary library, drives it through the CLI and MCP (add, tag, search, export) and captures the window.
- **Agents:** connect Claude Code to the built app from this session and run the bookmark-sync scenario end to end (import, change on both sides, sync, undo).
- **Extension:** Playwright Chromium with the unpacked extension and a stubbed host, then a real save from Chrome into the running app.
- **Phone:** Will shares an image, a link and text from his iPhone and they arrive in the Inbox.
- **Release:** install from the DMG and the one-line installer on a clean macOS user account, then update from one version to the next.

## Key files to create first

- `CLAUDE.md`, `justfile`, `pnpm-workspace.yaml`
- `docs/parity.yaml` (from Appendix A), `docs/adr/0001` to `0005`, `docs/notes/`
- `packages/api/src/` (Zod schemas) and `packages/api/conformance/`
- `native/Package.swift`, `native/App/project.yml`, `native/Sources/SquurlStore/Migrations.swift`
- `packages/tokens/tokens.css`, `packages/dither/`
- `apps/site/wrangler.jsonc`

---

## Appendix A: GatherOS parity inventory

GatherOS itself: Electron 41 + React 18 + Vite + CSS Modules, `better-sqlite3`, `sharp`; a vanilla-JS MV3 extension; a Cloudflare Worker (Hono + D1) for accounts, Lemon Squeezy subscriptions and an OpenAI proxy. Squurl needs none of the backend.

**Capture and import**
- Drag-drop of files, zips, browser images and URLs onto the window, collection cards, a drop dock and canvases.
- Paste image; a clipboard-link prompt on window focus with an Open Graph preview.
- Save URL: loads the page hidden, screenshots it, stores `kind=url`; opening it later shows a live web view.
- Screen capture of an area, window or full screen via a global hotkey (default Cmd+Shift+S) and a menu-bar item; optional drop folder for copies.
- Dock-icon drops, file associations, a macOS Services item.
- SHA-256 duplicate detection with an "already in your library" toast.
- Optional image optimization; thumbnails; videos with posters and hover-play.
- Text-only tweets stored with metadata and rendered as live cards.
- Starter pack on first run, with "keep" or "start fresh".

**Organizing**
- Collections: create, rename, delete, reorder, color, cover image, one level of nesting; a save can be in many.
- Featured collection cards with fanned image stacks; a "crate" browse mode showing collections as record sleeves; a drop dock while dragging; fly-to-collection animation.
- Tags: fuzzy autocomplete, merge suggestions for near-duplicates, bulk tagging, a manager.
- Smart views: All, Saved (from X and Instagram), Unsorted, Hidden, Trash, On this day. Filters by type and source. Sort by recent, oldest, most viewed. Card-size slider (2 to 8 columns).
- Hide from library; trash with restore, delete forever, empty, and auto-empty after N days.
- Multi-select (Cmd-click, lasso, select all) with bulk actions; an undo stack.
- Keyboard triage mode for unsorted items (press 1, 2, 3 to file).
- "Rediscover": a shuffled swipe deck (left trash, right keep, up file) with a recap.
- Multiple libraries with a switcher.

**Viewing**
- Masonry grid: skeletons after a grace period, hover video, source badges, multi-image carousel peek, toolbar that rolls away on scroll.
- Focused view: card-to-fullscreen morph, zoom, J/K navigation, video seek, eyedropper with a loupe, image strip for multi-image posts.
- Quick Look on spacebar.
- Detail panel: editable title, dates, source link, palette swatches (up to 8), tags, collections, spaces membership, notes, file info, tweet card, similar saves, 3D-tilt thumbnail.
- Find similar by embedding, falling back to palette distance.
- Context menu: copy, download, rename, add to or remove from collection, set cover, hide, delete, restore, share sheet, open in Preview, reveal in Finder.
- Drag out of the app as a native file.

**Search**
- A search view with filter chips: tag, collection, color, author, date presets, untagged only; recent searches.
- Query syntax: `tag:`, `from:@handle`, `collection:`, `color:` (hex or name), `is:untagged`, `is:hidden`, `before:`, `after:`.
- Full-text search (FTS5) over title, on-image text and tweet text.
- Color search by Delta-E in LAB against stored palettes.
- Semantic search by embeddings.
- Command palette (Cmd+K) over saves, collections, tags, spaces and commands.

**Spaces (infinite-canvas moodboards)**
- A list with canvas previews and sorting.
- Tools: select, text (sans, serif, mono), sticky notes, frames, shapes, lines, arrows, elbow arrows, an image library drawer.
- Align, distribute, group, z-order, lock, snap lines.
- PNG export; animated GIF moodboard export.

**AI (theirs is paid cloud)**
- Per-save title, description and on-image text; embeddings; auto-tag; generate an image prompt from an image; reindex with progress.
- "Generate variations" is advertised but not actually shipped in their client.

**System**
- Settings: appearance (light, dark, system), libraries, tags, capture shortcut and drop folder, sync toggles, update channel, storage, data (snapshot, restore, export, wipe), about.
- Daily database snapshots; zip export; integrity check on launch.
- A native toast window with undo; synthesized sounds; What's New modal; remote announcements; 7-step onboarding; window-state restore; logs; single instance; auto-update.

**Keyboard**
- Cmd+K palette, Cmd+F search, Cmd+1/2/3 modes, Cmd+N new collection, Cmd+Shift+N new space, Cmd+Shift+S capture, Cmd+Shift+R rediscover, Cmd+, settings, Cmd+V paste, Cmd+A select all, Delete, J/K or arrows, Esc, Space for Quick Look, V/T/S/F/I canvas tools.

**Chrome extension**
- Right-click "Save" on any image, keeping the source URL and page title.
- An injected shadow-DOM toolbar panel: capture visible page, capture area, save URL, import X bookmarks or Instagram saved posts (with a scope picker), open the app, connection status.
- X bookmark sync: reads X's internal responses in the page, saves on bookmark click, and background-polls every 2 minutes by replaying the user's own bookmarks request with their cookies, so bookmarks made on a phone appear.
- Instagram saved-post sync (same pattern); Cosmos saves; notifications.
- Bridge: Chrome native messaging to a host that relays to a localhost HTTP server in the app with a shared token; the app is launched hidden if it isn't running.

**GatherOS weaknesses to beat**
- 120 MB Electron build; paid cloud AI on every save.
- Fragile private-API social sync; a clumsy bridge with a plaintext token on a fixed port.
- The whole library is loaded into the renderer; embedding search is a brute-force scan with no index or windowing.
- No mobile, no sync, no agent access; no CI or tests; a monolithic 185 KB App component.
