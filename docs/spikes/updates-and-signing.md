# Spike: one whole update, measured, on the free signing route (UP0)

Question (docs/adr/0003-free-route-signing.md line 17): signed with one self-signed identity and never with Apple's paid signing, can a Mac app update itself with Sparkle 2 and an EdDSA-signed feed, with nobody typing a password, and keep what macOS has granted it? Code: `spikes/update-cycle/` (a Swift package of its own, outside the workspace).

## In short

- **The update itself works unattended, signed ad hoc.** A windowless app, signed ad hoc (the self-signed identity could not be used, next point), checked a signed feed on 127.0.0.1, downloaded, verified, installed and relaunched as 0.0.2, with no window and no password (b). Quietly fetched and installed when the app quit, it was not relaunched (d). Both runs passed twice.
- **The self-signed identity could not be used by a script.** `codesign` answered `no identity found` for an untrusted self-signed identity in a keychain file that is not on the search list. Trusting the certificate or putting the file on the search list are both forbidden to the spike, so the cycle ran **ad hoc**, and (a) needs Will's hands.
- **Sparkle does not need the stable identity. macOS does.** An ad hoc 0.0.1 accepted an ad hoc 0.0.2 whose designated requirement differed (cdhash). With `SUVerifyUpdateBeforeExtraction` on, as here, Sparkle checks the archive's EdDSA signature before extracting (`Autoupdate/AppInstaller.m`, "needsPrevalidation"; `Sparkle/SUUpdateValidator.m`, `validateDownloadPathWithFallbackOnCodeSigning:`, whose only fallback is a matching Developer ID team), and after extracting only that the new bundle's code signature is valid, never that it matches the old one (`validateWithUpdateDirectory:`, the prevalidated branch). The rule "Either DSA must be valid, or Apple Code Signing must be valid" (`validateUpdateForHost:`) is the path without that key. An archive signed with another EdDSA key was refused (reviewer's probe, below). So the stable identity matters for what macOS ties to the designated requirement (privacy grants, keychain items), which (g) leaves to Will.
- **Sparkle 2.10.1** (MIT), taken once through SwiftPM: a clone of `github.com/sparkle-project/Sparkle` and `Sparkle-for-Swift-Package-Manager.zip` (10.2 MB). The tools `sign_update`, `generate_keys`, `generate_appcast` and `BinaryDelta` are in `.build/artifacts/sparkle/Sparkle/bin/`. The second run, from a clean export, took both from SwiftPM's cache ("Fetched … from cache").

## How to run

`scripts/slot spikes/update-cycle/run.sh` (README.md). Run twice on 8 December at commit 6e1f4af (later commits change only one printed message and docs): from the worktree, and from `git archive HEAD | tar -x` in a scratch folder. The outputs are in the author's log folder (outside git), `run1.log` and `run2.log`, with listings `after1.log` and `after2.log` showing what was left. Both listings show the same: no `up0.*` temporary folder, no server listening, no app process, the defaults domain absent, none of the four `~/Library` paths, no UP0 volume mounted, and the keychain search list still only the login keychain. Both runs printed the same lines:

| | Result | Line |
|---|---|---|
| identity | NEEDS HANDS | codesign finds no identity in a keychain file it is not trusted in; the rest runs ad hoc |
| (a) | NEEDS HANDS | ad hoc A and B differ by cdhash; a stable identity needs UP0_IDENTITY |
| (b) | PASS | [signed ad hoc] B relaunched and reported 0.0.2; the bundle in place is B, valid |
| (c) | NEEDS HANDS | Gatekeeper's assessments recorded; Sparkle refuses a read-only place; translocation needs a person |
| (d) | PASS | [signed ad hoc] no window, installed after quit, not relaunched; started by hand it reports 0.0.2 |
| (e) | PASS | SPUUserDriver answered every step; no framework window was made |
| (f) | PASS | measured |
| (g) | NEEDS HANDS | a privacy grant cannot be given by a script |

## Per question

**The identity.** `openssl req -x509` (LibreSSL, `/usr/bin/openssl`) makes an RSA certificate with the extended key usage `codeSigning`. `security create-keychain` makes a keychain file, run with `HOME` pointed into the temporary folder: `HOME=<tmp> security list-keychains -d user` prints nothing, so the search list follows `HOME`. `security import … -T /usr/bin/codesign` and `set-key-partition-list` run on that file only. Then `security find-identity -p codesigning <file>` lists `"Squurl Spike UP0" (CSSMERR_TP_NOT_TRUSTED)`, with "0 valid identities found". `codesign --keychain <file> --sign <SHA-1>` prints `no identity found`. The author also saw it fail by name, without the `HOME` override and with three other certificate shapes (CA true, extensions not critical, extended key usage only); those trials are not in the logs. Whether trust or the search list blocks it is unproven: `codesign(1)` says the given keychain "will not be searched to resolve the signing identity's certificate chain unless it is also on the user's keychain search list". The real search list was compared before and after every run and never changed.

**(a) Designated requirements.** `codesign -d -r-` on the ad hoc builds gives `designated => cdhash H"3875e4…"` (A) and `cdhash H"e9f394…"` (B) in run1.log; every run gives other values, since Info.plist holds the run's folder and port. An ad hoc requirement names one exact build, so it changes with every build, which is ADR 0003's premise, now shown. The self-signed comparison (expected `identifier "com.squurl.spike.update" and certificate leaf = H"…"`, unproven) needs `UP0_IDENTITY`.

**(b) The update, unattended.** The app logs each callback of its user driver: check-started, update-found 0.0.2, download-started, extracting, ready-to-install, installing, then `0.0.2 launched` from the same path. Afterwards `codesign --verify --strict --deep` passes on the bundle in place, and its requirement is B's. Sparkle fetched the plain `http://127.0.0.1:<port>` feed with no `NSAppTransportSecurity` key: App Transport Security did not refuse it. Squurl's real feed is `https`.

**(c) Gatekeeper and odd places.** `spctl --assess --type execute -vv` says `rejected` for the app, with and without a `com.apple.quarantine` attribute set by the script. `spctl --assess --type open --context context:primary-signature -vv` says `rejected` for a disk image holding it, quarantined or not. These are ad hoc signatures; a self-signed one is expected to be rejected too (unproven), hence the "Open Anyway" step. Run from that disk image, mounted read-only, Sparkle refuses: error 1003, "UpdateSpike can't be updated because it was opened from a read-only or a temporary location." A translocated app is refused with `SURunningTranslocated` (1005) (`Sparkle/SPUBasicUpdateDriver.m`, `isRunningTranslocated` = the path holds `/AppTranslocation/`, `Sparkle/SUHost.m`). That was not run: translocation needs a quarantined app opened by a person through Gatekeeper's prompt. Note that the cycles ran from `/private/var/folders/…/T/`, and Sparkle updated there without complaint. Sparkle's "temporary" covers less than `AppPlace.transient` does.

**(d) Keys, and installing on quit.** These Info.plist keys were used: `SUFeedURL`, `SUPublicEDKey` (base64 of the 32-byte Ed25519 public key), `SURequireSignedFeed`, `SUVerifyUpdateBeforeExtraction`, `SUEnableAutomaticChecks`, `SUScheduledCheckInterval` (86400) and `SUAutomaticallyUpdate`. Without `SUVerifyUpdateBeforeExtraction`, `SPUUpdater.start()` fails with "For security reasons, SUVerifyUpdateBeforeExtraction needs to also be enabled if SURequireSignedFeed is enabled" (measured by the reviewer's probe without the key; Sparkle `Sparkle/SPUUpdater.m`, `startUpdater:`). The feed is signed by `sign_update --ed-key-file <file> appcast.xml`, which embeds the signature, and checked by `sign_update --verify`. `checkForUpdatesInBackground()`, with automatic download on, downloaded without calling the user driver at all. It then called the delegate `updater(_:willInstallUpdateOnQuit:immediateInstallationBlock:)`. The app quit itself a second later, the bundle became 0.0.2, and no process started from it in the next 5 s. Started by hand, it reported 0.0.2. The scheduled check was not waited for. `SPUUpdater.h` says Sparkle calls `checkForUpdatesInBackground` itself on its schedule, so this is the scheduled path. Also present: `SUAllowsAutomaticUpdates`, and `SUDefaultsDomain`, which moves Sparkle's own preferences to another domain (not tested).

**(e) Replacing the framework's windows.** The protocol is `SPUUserDriver`, passed to `SPUUpdater(hostBundle:applicationBundle:userDriver:delegate:)` in place of `SPUStandardUserDriver`. The spike's `QuietDriver` implements the required calls and nothing else (`Sources/UpdateSpike/main.swift`):
- `show(_:reply:)`, the permission request;
- `showUserInitiatedUpdateCheck(cancellation:)`;
- `showUpdateFound(with:state:reply:)`, answered `.install`, `.dismiss` or `.skip`;
- `showUpdateReleaseNotes(with:)`;
- `showUpdateReleaseNotesFailedToDownloadWithError(_:)`;
- `showUpdateNotFoundWithError(_:acknowledgement:)`;
- `showUpdaterError(_:acknowledgement:)`;
- `showDownloadInitiated(cancellation:)`;
- `showDownloadDidReceiveExpectedContentLength(_:)`;
- `showDownloadDidReceiveData(ofLength:)`;
- `showDownloadDidStartExtractingUpdate()`;
- `showExtractionReceivedProgress(_:)`;
- `showReady(toInstallAndRelaunch:)`;
- `showInstallingUpdate(withApplicationTerminated:retryTerminatingApplication:)`;
- `showUpdateInstalledAndRelaunched(_:acknowledgement:)`;
- `dismissUpdateInstallation()`;
- optionally `showUpdateInFocus()`.

About 60 lines, and no framework window appeared. For round 18, option A is `SPUStandardUserDriver`. Options B and C are a `SPUUserDriver` that forwards these calls to Squurl's interface as Core API events, or keeps quiet. A Core-first design would put them behind a command and an event, like every other client.

**(f) Size.** `Sparkle.framework` is 3016 KB on disk and 1020 KB zipped (`ditto -c -k`). The whole tiny app is 3140 KB on disk, 1073 KB zipped. The framework holds `Autoupdate`, `Updater.app`, `Downloader.xpc` and `Installer.xpc`. The XPC services are used only when `SUEnableDownloaderService` or `SUEnableInstallerLauncherService` is set; this app set neither. Whether they can be left out of the bundle was not tested.

**(g) What a privacy grant is tied to.** It is unproven here. No Apple document or man page on this Mac says it, and the TCC database is protected and was not read. The common understanding is that TCC stores the client's designated requirement with each grant and checks the running code against it. On that understanding, an ad hoc requirement (a cdhash) loses every grant at every update, and a stable self-signed one keeps them. Will's check, once, at launch:
1. Install the first release signed with the stable identity into /Applications and open it (the "Open Anyway" step).
2. Make Squurl read a folder in iCloud Drive directly, not through an Open panel, and allow the prompt.
3. Note `codesign -d -r- /Applications/Squurl.app`.
4. Update through Squurl's own check to the next release. Read the same folder again: no new prompt means the grant held.
5. Run `codesign -d -r- /Applications/Squurl.app` again and compare it with step 3. Then check that Privacy & Security > Files and Folders lists Squurl once.

## The reviewer's runs and probes (8 December)

`run.sh` again from the worktree (`review-run.log`): the same RESULT lines as run1 and run2, nothing left behind. Then a copy, each run with one change, logs `probe-<name>.log` in the same log folder:
- package and `TMPDIR` in paths with a space: the same RESULT lines, nothing left behind;
- archive signed with another EdDSA key: Sparkle error 4005 "The update is improperly signed", B not installed, (b) and (d) FAIL;
- feed version not newer: "You're up to date!", (b), (d) and (e) FAIL;
- no `SUVerifyUpdateBeforeExtraction`: `start()` fails with the message in (d), every cycle FAILs;
- `UP0_IDENTITY=-`: stops with FAIL before signing (it signed ad hoc under the label "UP0_IDENTITY" before the review);
- `kill -TERM` during (d): the trap left nothing (folder, port, process, defaults, `~/Library` paths, launchd job, volume, search list).
Before the review `run.sh` exited 0 even when a measurement FAILed; it now exits 1 then.

## What Squurl's bundle adds (in words, not run)

- **Helpers.** The post-build script re-signs `squurl` and `SquurlNativeHost` in `Contents/Helpers` ad hoc (native/App/project.yml line 69). RE1 must sign inside out with the one identity: helpers, Sparkle's XPC services, `Autoupdate`, `Updater.app`, the framework, then the app, as `sign_app` in run.sh does. Otherwise each helper's own requirement still changes with every build.
- **The native-messaging host.** Sparkle installs to the same path, so each manifest's `"path"` stays right, and the app rewrites the manifests at start anyway (native/Sources/SquurlIPC/Service/Browsers.swift line 141). After an install on quit, the next start rewrites them. A browser starting the host during the few seconds of the swap may fail once (unproven).
- **`AppPlace.transient`.** Sparkle refuses read-only volumes (1003) and translocation (1005) by itself. It accepts temporary folders, which Squurl calls transient. UP1 can show Squurl's own "move me to Applications" state for all three and not offer an update there.

## Needs Will's hands

1. Make the stable identity and run the cycle on it: the three commands in spikes/update-cycle/README.md ("With a stable identity"). `add-trusted-cert` is expected to ask for the login password; that is unproven, and it is not known whether the import alone is enough. Then (a) and (b) are measured on the self-signed route.
2. Translocation: open a quarantined copy from a disk image without moving it, allow it in Privacy & Security, and confirm that Sparkle reports 1005 and `AppPlace.transient` says translocated.
3. Steps (g) 1 to 5, once, at launch.

## For UP1 and RE1

- RE1: one identity for everything inside the bundle. The archive is a `ditto -c -k --sequesterRsrc --keepParent` zip, signed by `sign_update --ed-key-file`. The appcast is signed in place by `sign_update`, which needs `SURequireSignedFeed` together with `SUVerifyUpdateBeforeExtraction`. The private key can be a file holding the base64 32-byte seed (the spike makes one with CryptoKit, `Sources/SpikeKeygen`), so the Keychain is not required. Pass `--disable-keychain` to SwiftPM in scripts, or its downloads can hang without a word.
- UP1: `SPUUpdater` with a `SPUUserDriver` of Squurl's own is proven unattended, signed ad hoc. Install-on-quit without a relaunch is proven, signed ad hoc. Make the feed `https`.
- Both: the stable identity is what keeps macOS's grants. Sparkle would take an ad hoc update. Until Will's step 1 passes, the self-signed route is unproven at its one critical point.
