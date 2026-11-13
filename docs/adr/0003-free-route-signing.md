# 0003. Free-route signing with a self-signed certificate

Status: accepted (2026-11-13)

## Context

The Apple Developer Program costs $99 a year and the owner has chosen to defer it. Ad-hoc signing changes the code identity on every build, so macOS drops Screen Recording and Photos permissions after each update.

## Decision

Until launch, builds are ad-hoc signed locally (`CODE_SIGN_IDENTITY: "-"`). Release builds are signed with one stable self-signed certificate whose private key lives in the Keychain and the owner's password manager, never in git. Updates use Sparkle 2 with an EdDSA-signed feed. The DMG shows an illustrated "Open Anyway" step. Developer ID signing and notarization remain a switch decided at launch.

## Consequences

- Users must approve the app once in System Settings; the site explains how.
- Permissions persist across updates because the signing identity is stable.
- Whether this holds through a full install and update cycle is a spike; Developer ID is the fallback.
