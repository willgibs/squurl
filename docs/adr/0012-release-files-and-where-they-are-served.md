# 0012. The files of a release, and where they are served

Status: accepted (9 December 2026).

## Context

The plan (lines 41 and 155) puts downloads in a releases-only repository behind stable addresses, with `squurl.com/download` redirecting to the latest file. Lane SW2 made `/download` a page instead. A release needs one command that makes every file on the owner's Mac and publishes nothing, without Finder, a keychain change or a network call.

## Decision

- `just release <version>` builds the Release app from the clean tree (Swift packages only from what is already fetched), signs it inside out with the one identity `SQUURL_SIGN_IDENTITY` names (`--force --timestamp=none`, no hardened runtime), and writes `dist/<version>/`: the disk image, the zip, `appcast.xml`, `install.sh`, `release.json`, `SHA256SUMS` and `requirement.txt`. The zip and the feed are signed with the update key's file, which must lie outside the repository and match the public half committed in `native/App/project.yml`. It copies the feed, the script and `release.json` into `release/` and dates the version's entry in `release/changes.json`, all uncommitted. It uploads, pushes and deploys nothing.
- `/download` stays a page whose button links straight to the disk image. The disk image and the zip are served by GitHub from `willgibs/squurl-releases` (`releases/download/v<version>/…`); the feed (`/appcast.xml`) and the install script (`/install.sh`) are served by the site's host, Cloudflare, copied from `release/` at the site's build. This replaces the plan's "redirects to the latest" (lines 41 and 155): no stable direct address to the file is needed, because the page and the feed always name the current one.
- The disk image's window is laid out by `dmgbuild` (MIT, with `ds_store` and `mac_alias`, MIT), which writes `.DS_Store` itself. It is a tool of the release, pinned with hashes in `tools/release/requirements.txt` and installed once, by hand, by `just release-tools`, the only step of a release that goes online; it never ships. ADR 0004's tool list changed: `create-dmg` left the Brewfile because it can lay out a window only by driving Finder through AppleScript; `python@3.12` came in for `dmgbuild`.
- `just release --rehearsal <version>` makes the same files signed ad hoc with a throwaway key in a temporary folder and checks them without starting the Release app; the update itself is proven on Debug copies by `just update-test`.
- `.gitleaks.toml` keeps gitleaks' defaults and adds one rule for an update key committed in a file named like a key.

## Consequences

A release is one command and a short list of the owner's own steps (create the GitHub release and upload two files, commit the four files under `release/`, deploy the site). Signing with the real identity, opening the disk image in Finder, the first-open steps and a real update are hand checks.
