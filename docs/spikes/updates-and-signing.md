# Spike: one whole update on the free signing route

8 December 2026. The code is in `tools/update-cycle/`, kept for the measurement still owed below.

## Question

Signed with one self-signed identity and never with Apple's paid signing (`docs/adr/0003-free-route-signing.md`), can a Mac app update itself with Sparkle 2 and an EdDSA-signed feed, with nobody typing a password, and keep what macOS has granted it?

## Answer

The update works unattended, signed ad hoc. The self-signed identity could not be used by a script (`codesign` answers `no identity found` for an untrusted identity in a keychain file off the search list), so that half is unproven and needs a person.

- Sparkle does not need the stable identity, macOS does. An ad hoc build accepted an ad hoc update whose designated requirement differed. With `SUVerifyUpdateBeforeExtraction` on, Sparkle checks the archive's EdDSA signature, and after extracting only that the new bundle is validly signed, never that it matches the old one. An archive signed with another key was refused.
- An ad hoc designated requirement names one exact build (`cdhash`), so it changes with every build. That is the premise of ADR 0003.
- `SURequireSignedFeed` needs `SUVerifyUpdateBeforeExtraction`, or the updater does not start.
- Sparkle refuses to update an app on a read-only volume (error 1003) or a translocated one (1005), and updates one in a temporary folder.
- `SPUUserDriver` can replace every Sparkle window.

## Numbers

Sparkle 2.10.1 (MIT). A windowless app updated itself from 0.0.1 to 0.0.2 from a feed on 127.0.0.1, twice, both when asked and on quit. `Sparkle.framework` is 3,016 KB on disk and 1,020 KB zipped.

## Owed, by hand

1. Run the cycle on a stable identity: `tools/update-cycle/README.md`, "With a stable identity".
2. Translocation: open a quarantined copy from a disk image without moving it, allow it in Privacy & Security, and check that Sparkle reports 1005.
3. Privacy grants, once, at launch: install a release signed with the stable identity, let it read a folder in iCloud Drive directly and allow the prompt, update through the app, and read the folder again. No new prompt means the grant held. `codesign -d -r-` prints the same requirement before and after.
