set shell := ["bash", "-euo", "pipefail", "-c"]

xcode_derived := "native/.build/xcode"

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

# Build the interface bundle, the Swift package and Squurl.app.
build: build-ui build-native

build-ui:
    pnpm build

# Fetch Swift packages. Retried, because the first fetch in a fresh checkout is flaky under load.
resolve-native:
    for attempt in 1 2 3; do swift package resolve --package-path native >/dev/null 2>&1 && exit 0; sleep 3; done; echo "error: could not resolve Swift packages"; exit 1

build-native: resolve-native
    swift build -c release --package-path native
    xcodegen generate --spec native/App/project.yml --project native/App --quiet
    for attempt in 1 2 3; do xcodebuild -resolvePackageDependencies -project native/App/Squurl.xcodeproj -scheme Squurl -derivedDataPath {{ xcode_derived }} >/dev/null 2>&1 && exit 0; sleep 3; done; echo "error: could not resolve the app's Swift packages"; exit 1
    xcodebuild -project native/App/Squurl.xcodeproj -scheme Squurl -configuration Release -destination 'platform=macOS,arch=arm64' \
        -derivedDataPath {{ xcode_derived }} -quiet build
    @echo "built {{ xcode_derived }}/Build/Products/Release/Squurl.app"

# Swift and TypeScript unit tests.
test: resolve-native
    node packages/api/codegen/payloads.ts native/.build/api-roundtrip/payloads.jsonl
    SQUURL_API_PAYLOADS="$PWD/native/.build/api-roundtrip/payloads.jsonl" swift test --package-path native
    pnpm test

# Formatting, lint, types, AppKit boundary and secret scan.
lint:
    node packages/api/codegen/main.ts --check
    pnpm exec biome check .
    pnpm run typecheck
    swift format lint --strict --recursive native/Package.swift native/Sources native/Tests native/App/Sources
    @if grep -rlE '^[[:space:]]*import (AppKit|Cocoa)' native/Sources --include='*.swift' | grep -vE 'SquurlShell|/squurl/|SquurlNativeHost'; then echo "error: only SquurlShell and the executables may import AppKit"; exit 1; fi
    gitleaks detect --no-banner --redact

# The merge gate.
verify: lint test build

# Feature parity status from docs/parity.yaml; fails if a done row has no tests.
parity:
    node scripts/parity.mjs

# Screenshot matrix (macOS only). `just ui-snap` diffs against baselines; `just ui-snap update` rewrites them; `just ui-snap film` writes motion filmstrips.
ui-snap mode="diff":
    @if [ "$(uname)" != "Darwin" ]; then echo "ui-snap: baselines are macOS only, skipping"; exit 0; fi
    pnpm exec playwright install webkit
    pnpm --filter @squurl/workbench build
    @case "{{ mode }}" in \
      diff) pnpm --filter @squurl/workbench snap || { echo "ui-snap: failed, before/after/diff images are in apps/workbench/.ui-out/results"; exit 1; } ;; \
      update) pnpm --filter @squurl/workbench snap --update-snapshots ;; \
      film) pnpm --filter @squurl/workbench film && echo "filmstrips: apps/workbench/.ui-out/filmstrips" ;; \
      *) echo "usage: just ui-snap [diff|update|film]"; exit 1 ;; \
    esac

# Interaction tests in Playwright WebKit and Chromium against the built workbench.
ui-test:
    pnpm exec playwright install webkit chromium
    pnpm --filter @squurl/workbench build
    pnpm --filter @squurl/workbench test:ui

# Launch the built app headless: scheme, bridge both ways, media range, 120 Hz override.
smoke: build
    native/App/scripts/smoke.sh
