set shell := ["bash", "-euo", "pipefail", "-c"]

xcode_derived := "native/.build/xcode"
# A package cache of this checkout's own. The cache every checkout shares by default breaks when
# several of them resolve at once ("no versions of grdb.swift match"), which happens with worktrees.
xcode_packages := justfile_directory() / "native/.build/xcode-package-cache"

# List recipes.
default:
    @just --list

# One-time setup on a fresh checkout: native tools, JS dependencies, git hooks.
bootstrap:
    HOMEBREW_NO_AUTO_UPDATE=1 brew bundle --file=Brewfile --no-upgrade
    command -v pnpm >/dev/null || corepack enable
    @if [ "$(node -p 'process.versions.node.split(".")[0]')" != "$(cut -d. -f1 .nvmrc)" ]; then echo "warning: .nvmrc pins Node $(cat .nvmrc), you are on $(node -v)"; fi
    pnpm install --frozen-lockfile
    git config core.hooksPath .githooks

# Run the interface in the browser against the mock core.
dev:
    pnpm --filter @squurl/mac-ui dev

# Generate code from the API schemas (TypeScript, JSON Schema, Swift, command tables).
gen:
    node packages/api/codegen/main.ts

# Make every icon file (the app's AppIcon.icon, the extension's and the site's PNGs) from brand/kit/icon/.
icons:
    node scripts/icons.ts

# Put a new sample set in the app and on the site: `just samples <folder>` (brand/samples/README.md says what it holds). With no folder, arrange the set we have again after a change to brand/samples/picks.ts.
[no-exit-message]
samples folder="":
    @[ -z "{{ folder }}" ] || [ -x native/.build/debug/squurl ] || just resolve-native
    [ -z "{{ folder }}" ] || swift build --disable-keychain --package-path native --product squurl
    pnpm exec playwright install chromium
    [ -z "{{ folder }}" ] || (cd "{{ invocation_directory() }}" && node "{{ justfile_directory() }}/scripts/new-samples.ts" "{{ folder }}")
    node scripts/samples.ts
    pnpm --filter @squurl/site build
    node apps/site/scripts/stills.ts hero
    node apps/site/scripts/stills.ts readme

# Build the interface bundle, the Swift package and Squurl.app.
build: build-ui build-native
    @scripts/built-tree.sh mark release

build-ui:
    pnpm build
    pnpm --filter @squurl/extension build
    pnpm --filter @squurl/site build

# Fetch Swift packages into this checkout only, without the shared cache (see xcode_packages).
# A fresh checkout clones them once (about a minute); after that this does nothing.
resolve-native:
    scripts/retry.sh 6 swift package resolve --package-path native --disable-dependency-cache --disable-keychain

# Xcode's package cache is seeded from the clone SwiftPM just made, so Xcode does not fetch again.
build-native: resolve-native
    @scripts/built-tree.sh forget release
    @! grep -rn --include='*.swift' -e '"SQUURL_SUPPORT' -e '"SQUURL_SOCKET' -e '"SQUURL_UPDATE_FEED' native/Sources native/App/Sources | grep -v ': StaticString = "' || { echo "error: name a debug-only override only through SocketLocation's DebugOverride, so the release check below can see it"; exit 1; }
    swift build -c release --disable-keychain --package-path native
    @s=0; grep -rqa -e SQUURL_SUPPORT -e SQUURL_SOCKET -e SQUURL_UPDATE_FEED native/.build/release/squurl native/.build/release/SquurlNativeHost || s=$?; [ "$s" -eq 1 ] || { echo "error: a release helper contains a debug-only override, or is missing (grep status $s)"; exit 1; }
    xcodegen generate --spec native/App/project.yml --project native/App --quiet
    [ -d "{{ xcode_packages }}/repositories" ] || { mkdir -p "{{ xcode_packages }}" && cp -Rc native/.build/repositories "{{ xcode_packages }}/repositories"; }
    scripts/retry.sh 6 xcodebuild -resolvePackageDependencies -project native/App/Squurl.xcodeproj -scheme Squurl \
        -derivedDataPath {{ xcode_derived }} -packageCachePath "{{ xcode_packages }}"
    xcodebuild -project native/App/Squurl.xcodeproj -scheme Squurl -configuration Release -destination 'platform=macOS,arch=arm64' \
        -derivedDataPath {{ xcode_derived }} -packageCachePath "{{ xcode_packages }}" -quiet build
    @echo "built {{ xcode_derived }}/Build/Products/Release/Squurl.app"
    @s=0; grep -rqa -e SQUURL_SUPPORT -e SQUURL_SOCKET -e SQUURL_UPDATE_FEED "{{ xcode_derived }}/Build/Products/Release/Squurl.app/Contents/MacOS/Squurl" "{{ xcode_derived }}/Build/Products/Release/Squurl.app/Contents" || s=$?; [ "$s" -eq 1 ] || { echo "error: the release app contains a debug-only override, or is missing (grep status $s)"; exit 1; }
    @python3 -I -c 'import pathlib, sys; sys.exit(1 if any(b"\0update: \0" in p.read_bytes() for p in pathlib.Path(sys.argv[1]).iterdir() if p.is_file()) else 0)' "{{ xcode_derived }}/Build/Products/Release/Squurl.app/Contents/MacOS" || { echo "error: the release app prints the debug build's update lines"; exit 1; }

# A Debug app and debug helpers for a whole session on a temporary folder (docs/dev/debug-session.md).
build-debug: build-ui resolve-native
    @scripts/built-tree.sh forget debug
    swift build --disable-keychain --package-path native --product squurl
    swift build --disable-keychain --package-path native --product SquurlNativeHost
    xcodegen generate --spec native/App/project.yml --project native/App --quiet
    [ -d "{{ xcode_packages }}/repositories" ] || { mkdir -p "{{ xcode_packages }}" && cp -Rc native/.build/repositories "{{ xcode_packages }}/repositories"; }
    scripts/retry.sh 6 xcodebuild -resolvePackageDependencies -project native/App/Squurl.xcodeproj -scheme Squurl \
        -derivedDataPath {{ xcode_derived }} -packageCachePath "{{ xcode_packages }}"
    xcodebuild -project native/App/Squurl.xcodeproj -scheme Squurl -configuration Debug -destination 'platform=macOS,arch=arm64' \
        -derivedDataPath {{ xcode_derived }} -packageCachePath "{{ xcode_packages }}" -quiet build
    @echo "built {{ xcode_derived }}/Build/Products/Debug/Squurl.app"
    @scripts/built-tree.sh mark debug

# Swift and TypeScript unit tests, and the conformance suite against the real core.
test: test-swift
    pnpm test

# A few tests at a time. Without a bound all 2,300 begin at once and each one's patience runs out while the
# others have the processor. SQUURL_SWIFT_TEST_FLAGS: GitHub's three-core Macs run them one at a time
# (.github/workflows/checks.yml).
[private]
test-swift: resolve-native
    node packages/api/codegen/payloads.ts native/.build/api-roundtrip/payloads.jsonl
    SQUURL_API_PAYLOADS="$PWD/native/.build/api-roundtrip/payloads.jsonl" swift test --disable-keychain --package-path native ${SQUURL_SWIFT_TEST_FLAGS:---experimental-maximum-parallelization-width 4}
    swift build --disable-keychain --package-path native --product squurl
    node packages/api/conformance/run.ts --stdio native/.build/debug/squurl

# Everything the Swift side is held to: its lint, the AppKit boundary, its tests and the conformance suite against the real core.
swift: lint-swift test-swift

# The unit tests of the scripts, some of which skip on Linux, so in the pull request's `web` job.
test-scripts:
    pnpm exec vitest run scripts

# Third-party notices of what ships (THIRD-PARTY-NOTICES.md and .json), from the bundlers' module lists and native/Package.resolved.
notices:
    node scripts/notices.mjs

# Formatting, lint, types, raw invisible characters, AppKit boundary and secret scan.
lint: lint-js lint-swift

# What needs no Mac: the pull request's `web` job runs it on Linux (.github/workflows/ci.yml).
lint-js:
    node packages/api/codegen/main.ts --check
    node scripts/notices.mjs --check
    node scripts/provenance-check.mjs
    node scripts/invisible-chars.mjs
    node scripts/icons.ts --check
    pnpm exec biome check .
    pnpm run typecheck
    gitleaks detect --no-banner --redact

lint-swift:
    swift format lint --strict --recursive native/Package.swift native/Sources native/Tests native/App/Sources
    @if grep -rlE '^[[:space:]]*import (AppKit|Cocoa)' native/Sources --include='*.swift' | grep -vE 'SquurlShell|/squurl/|SquurlNativeHost'; then echo "error: only SquurlShell, its checks and the executables may import AppKit"; exit 1; fi

# The checks this branch's files need, each a recipe here: first what a landing waits for, then what runs on main afterwards.
checks base="origin/main":
    @git diff --name-only --no-renames "{{ base }}...HEAD" | node scripts/checks.ts | sed 's/^/before landing: just /'
    @git diff --name-only --no-renames "{{ base }}...HEAD" | node scripts/checks.ts main | sed 's/^/on main: just /'

# `gh run list --workflow checks.yml` shows the run; nothing is released from a commit where it is not green.
# The release check: every check there is, the pull request's Linux job included, on one pushed commit, on GitHub's Macs.
release-check commit="HEAD":
    gh workflow run checks.yml --ref main -f checks=all -f commit="$(git rev-parse --verify "{{ commit }}^{commit}")"

# The merge gate.
verify: lint test build

# What Squurl does and the tests that hold it (docs/parity.yaml); fails when a test is missing.
parity:
    node scripts/parity.mjs

# Screenshot matrix (macOS only). `just ui-snap` diffs against baselines; `just ui-snap update` rewrites them.
ui-snap mode="diff":
    @if [ "$(uname)" != "Darwin" ]; then echo "ui-snap: baselines are macOS only, skipping"; exit 0; fi
    pnpm exec playwright install webkit
    pnpm --filter @squurl/workbench build
    @case "{{ mode }}" in \
      diff) pnpm --filter @squurl/workbench snap || { echo "ui-snap: failed, before/after/diff images are in apps/workbench/.ui-out/results"; exit 1; } ;; \
      update) pnpm --filter @squurl/workbench snap --update-snapshots ;; \
      *) echo "usage: just ui-snap [diff|update]"; exit 1 ;; \
    esac

# Interaction tests in Playwright WebKit and Chromium against the built workbench. A part of them: `webkit`, `chromium`, `webkit 1/2`, `chromium mac` (those tagged @mac).
ui-test engine="webkit chromium" part="":
    @case "{{ engine }}:{{ part }}" in "webkit chromium:"|webkit:|chromium:|webkit:[1-9]/[1-9]|chromium:[1-9]/[1-9]|chromium:mac) ;; *) echo "usage: just ui-test [webkit|chromium [1/2]] | chromium mac"; exit 1 ;; esac
    pnpm exec playwright install {{ engine }}
    pnpm --filter @squurl/workbench build
    pnpm --filter @squurl/workbench exec playwright test {{ prepend("--project=interaction-", engine) }} {{ if part == "" { "" } else if part == "mac" { "--grep @mac" } else { "--shard=" + part } }}

# The site (squurl.com) in the browser; pages render on request.
site-dev:
    pnpm --filter @squurl/site dev

# Build the site to apps/site/dist, what wrangler.jsonc deploys to squurl.com (apps/site/README.md).
site-build:
    pnpm --filter @squurl/site build

# Build the site, run its Playwright tests (Chromium, WebKit), then measure LCP, CLS and script sizes.
site-test: site-build
    pnpm exec playwright install chromium webkit
    pnpm --filter @squurl/site test:e2e
    pnpm --filter @squurl/site measure

# The extension against the real debug SquurlNativeHost and service, on a temporary support folder and browser profile.
extension-real: resolve-native
    swift build --disable-keychain --package-path native --product squurl
    swift build --disable-keychain --package-path native --product SquurlNativeHost
    pnpm exec playwright install chromium
    pnpm --filter @squurl/extension build:e2e
    # The stub-host tests and the popup's pictures first: no other gate runs them.
    pnpm --filter @squurl/extension exec playwright test e2e/makers e2e/native-host e2e/popup.e2e e2e/whole-page e2e/wall
    pnpm --filter @squurl/extension exec playwright test e2e/real-host
    # The store's pictures are of the site's demo, which changes without them.
    pnpm --filter @squurl/site build
    pnpm --filter @squurl/extension store-pictures

# The zip the Chrome Web Store takes, built for release and checked: apps/extension/.output/squurl-<version>-chrome.zip.
extension-package:
    pnpm --filter @squurl/extension package

# Measure the budgets (docs/performance.md) on a generated library in a temporary folder (native/App/scripts/README.md).
# Not part of verify. `report` never fails; `window` shows a window, is run by hand only, never waits
# for a slot and refuses (exit 75) on a busy Mac. `clicks` times only how fast the interface answers
# common actions, in headless WebKit against the built workbench (judge and report time them too).
# Waits for a slot are said aloud by scripts/slot.
bench mode="judge":
    @native/App/scripts/bench.sh {{ mode }}

# How large boards feel in the real app, without showing it: `just bench-boards`, or with the boards
# (`mix-5000`, `all`), what to time (`feel`, `picture`, `memory`) and the rounds.
bench-boards boards="mix-500,mix-5000" what="feel" rounds="3":
    @if scripts/built-tree.sh check release; then echo "bench-boards: the Release app is built from this tree"; else just build; fi
    @native/App/scripts/bench-boards.sh {{ boards }} {{ what }} {{ rounds }}

# Every file of a release under dist/<version>/, signed with SQUURL_SIGN_IDENTITY and
# SQUURL_UPDATE_KEY_FILE; publishes nothing (docs/adr/0012-release-files-and-where-they-are-served.md).
# `just release --rehearsal <version>` makes them signed ad hoc in a temporary folder and checks them.
[positional-arguments]
release *args:
    scripts/release/release.sh "$@"

# Once, by hand: the disk image's layout tool, pinned with hashes. The one step of a release that goes online.
release-tools:
    "$(brew --prefix python@3.12)/bin/python3.12" -m venv tools/release/.venv
    tools/release/.venv/bin/pip install --require-hashes --only-binary :all: -r tools/release/requirements.txt

# One whole update of the Debug app on 127.0.0.1, unseen (native/App/scripts/update-test.sh). Not part of verify.
update-test: build-debug
    native/App/scripts/update-test.sh

# Pictures of the real app's window in its main states, Light and Dark, three widths, on a seeded
# temporary library: docs/private/pictures/<yyyy-mm-dd-hhmm>/ with contact sheets and MISSING.txt.
# `just pictures 'focus-.*-light-default'` draws only the pictures whose names match.
# `just pictures '' 150` draws them with the text at 150 percent (110, 125 or 150).
# `SQUURL_PICTURES_BARS=1 just pictures` draws them with scroll bars that always show, as beside a mouse.
[no-exit-message]
pictures only="" text="": build-debug
    {{ if text == "" { "" } else { "SQUURL_PICTURES_TEXT=" + text } }} native/App/scripts/pictures.sh "{{ only }}"

# The walks a person takes, on the built page in a headless browser and the real core: `just real`, or
# those whose names match, `just real details`. WebKit, or Chromium while the displays sleep; nothing
# is seen, and everything lies in scratch folders (apps/mac-ui/real/README.md).
real only="": resolve-native
    pnpm build
    swift build --disable-keychain --package-path native --product squurl
    @engine="$(node apps/mac-ui/real/engine.ts)"; pnpm exec playwright install "$engine"; \
        SQUURL_REAL_ENGINE="$engine" pnpm exec playwright test -c apps/mac-ui/real -g "{{ only }}"

# Launch the built app headless: scheme, bridge both ways, media range, 120 Hz override; then the
# Debug app on a temporary folder: its name, one copy per folder, a signal during launch, the window.
# An app last built from this clean checkout's tree is not built again (scripts/built-tree.sh): after
# `just verify` only the Debug app is built.
smoke:
    @if scripts/built-tree.sh check release; then echo "smoke: the Release app is built from this tree"; else just build; fi
    @if scripts/built-tree.sh check debug; then echo "smoke: the Debug app is built from this tree"; else just build-debug; fi
    native/App/scripts/smoke.sh
