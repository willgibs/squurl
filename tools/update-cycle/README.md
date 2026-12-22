# One whole update on the free signing route

A windowless app, `UpdateSpike` (bundle id `com.squurl.spike.update`), updates itself from 0.0.1
to 0.0.2 with Sparkle 2 from an EdDSA-signed feed served on 127.0.0.1. Findings:
`docs/spikes/updates-and-signing.md`. Standalone; not part of the workspace or `just verify`. Kept for the one
measurement still owed: the same cycle signed with a stable identity, which needs a person.

## Run

    scripts/slot tools/update-cycle/run.sh            # from the repo root; a heavy command

It prints `RESULT (x) PASS|FAIL|NEEDS HANDS` for each measurement (a) to (g), then what was left
behind (nothing, when it works). It exits 1 if any measurement FAILs, 2 if it stops early
(the search list does not follow `HOME`, or `UP0_IDENTITY` is not a 40-hex SHA-1), else 0. The first build downloads Sparkle once through SwiftPM (the one
network access outside 127.0.0.1); later builds take it from SwiftPM's cache. `--disable-keychain`
is passed because SwiftPM otherwise stops, silently, on a keychain lookup before the download.

## What it touches

- One `mktemp -d` folder under the system's temporary folder: the certificate, the keychain file
  (created with `HOME` pointed inside the folder), the Ed25519 key, the feed, every app copy, the
  disk image. A trap removes it, stops the server, detaches the image and deletes the keychain.
- Outside that folder, only what the app's bundle id makes and the trap removes:
  `defaults` domain `com.squurl.spike.update`, `~/Library/Caches/com.squurl.spike.update` (Sparkle's
  downloads) and the HTTP storage and saved state of that id, plus the Launch Services entries of
  the copies (`lsregister -u`). The person's keychain search list and trust settings are never
  changed; the script compares the search list before and after.

## With a stable identity (needs a person)

`codesign` does not find the throwaway identity in its keychain file (`no identity found`; the
identity is untrusted and the file is off the search list, and which of the two blocks it is
unproven), so on its own the script signs ad hoc and says so. To measure the self-signed route,
make one identity in the login keychain by hand (`add-trusted-cert` is expected to ask for the
login password) and pass its SHA-1:

    security import id.p12 -k ~/Library/Keychains/login.keychain-db -P <the .p12 password> -T /usr/bin/codesign
    security add-trusted-cert -r trustRoot -p codeSign -k ~/Library/Keychains/login.keychain-db id.crt
    UP0_IDENTITY=<SHA-1 of id.crt> scripts/slot tools/update-cycle/run.sh

`id.p12` and `id.crt` are made as `run.sh` makes them (`cert.cnf`, `openssl req`, `openssl pkcs12`).
Afterwards: `security delete-identity -Z <SHA-1> ~/Library/Keychains/login.keychain-db` and
`security remove-trusted-cert id.crt`.
