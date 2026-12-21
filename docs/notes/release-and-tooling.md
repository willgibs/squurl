# Release, notices, parity and tooling

- Checkouts must not share a Swift package cache: `just resolve-native` keeps packages inside the checkout. `swift package resolve` can hang at "Downloading binary artifact" without `--disable-keychain`.
- Sparkle's tools (`sign_update`, `generate_keys`) are under `native/.build/artifacts/sparkle/Sparkle/bin/` after `just resolve-native`. `just update-test` runs a whole update cycle on 127.0.0.1.
- Sparkle reports an archive signed with another key as 4005 with no underlying 3001/3002; only its sentence tells it apart.
- `SURequireSignedFeed` needs `SUVerifyUpdateBeforeExtraction`, or `SPUUpdater.start()` throws.
- `codesign -d -r-` writes an ad hoc requirement with a leading `# `: strip it before `codesign --verify -R=`.
- `hdiutil makehybrid -o x.cdr` writes `x.cdr.dmg`. `curl` leaves no quarantine attribute.
- A just recipe that passes `{{ args }}` hands the shell raw text: use `[positional-arguments]` and `"$@"`.
- pnpm 9 asks the registry for a newer pnpm: an offline step sets `npm_config_update_notifier=false`.
- A macOS 26 `.icon` is plain files a script can write; the real `ictool` is inside `Icon Composer.app/Contents/Executables/` and renders headless.
- A new network call goes into `docs/privacy-facts.md` in the same change. A new bundle config needs `noticesModules("<bundle>")`; an SPDX expression needs a reasoned entry in `scripts/notices/reviewed.json`.
- `just parity` checks that a named test file exists, not that it proves the feature.
- Biome formats YAML and JSON: run `pnpm exec biome format --write` after a script writes them.
- `scripts/slot` keeps its locks in one per-user folder (`SQUURL_SLOT_DIR`); test it only with a temporary one. Killing the wrapper's pid frees the slot at once.
- `just build` on an unchanged tree still took 10 minutes under load (`build-native`, 14 December), so `just smoke` skips the builds when `scripts/built-tree.sh` says both apps came from the clean tree checked out now. Anything that builds the apps another way should `forget` then `mark` the same way.
