# 0004. Brewfile toolchain instead of mise

Status: accepted (2026-11-13). Deviates from docs/plan.md section 7, which names mise.

## Context

The plan pinned tool versions with mise. The only developer machine is a Mac that already has Homebrew, Node and pnpm, and mise would be one more tool to install for little gain. Xcode and Swift cannot be pinned by mise anyway.

## Decision

No mise. Node is pinned by `.nvmrc` and `engines`, pnpm by `packageManager` in `package.json` (via corepack), and the native tools (`just`, `xcodegen`, `gitleaks`, `create-dmg`) by a `Brewfile`. `just bootstrap` runs `brew bundle`, installs JS dependencies and sets `core.hooksPath`. npm dependencies are pinned to exact versions.

## Consequences

- Fewer moving parts; one `brew bundle` and one `pnpm install`.
- Homebrew versions of the native tools float. If one breaks the build, pin it then.
- Node is checked only with a warning in bootstrap; CI reads `.nvmrc`.
- CI on Linux does not use the Brewfile; it installs only what its jobs need.
