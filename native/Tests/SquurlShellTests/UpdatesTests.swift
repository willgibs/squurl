import AppKit
import Foundation
import Testing

@testable import SquurlShell

/// A stand-in for Sparkle's updater: counts what `AppUpdates` asks of it.
@MainActor final class StandInEngine: UpdateEngine {
    var automaticallyChecksForUpdates = true
    var started = 0
    var checks = 0
    var startError: (any Error)?

    func start() throws {
        started += 1
        if let startError { throw startError }
    }

    func checkForUpdatesInBackground() { checks += 1 }
}

@MainActor struct UpdatesRig {
    let root = try! TempDir()
    let engine = StandInEngine()
    var file: UpdatesFile { UpdatesFile(url: UpdatesFile.file(in: root.url)) }
    static let noon = Date(timeIntervalSince1970: 1_796_000_000)

    func make(_ current: String = "0.9", off: UpdateState.Reason? = nil) -> AppUpdates {
        AppUpdates(current: current, off: off, engine: engine, file: file, now: { Self.noon })
    }
}

func sparkleError(_ code: Int, underlying: NSError? = nil) -> NSError {
    NSError(
        domain: "SUSparkleErrorDomain", code: code,
        userInfo: underlying.map { [NSUnderlyingErrorKey: $0] } ?? [:])
}

@MainActor @Suite struct UpdatesTests {
    @Test func offWithoutAKeyOrFromAVanishingPlace() {
        let app = URL(filePath: "/Applications/Squurl.app")
        #expect(AppUpdates.offReason(publicKey: nil, appURL: app) == .notSetUp)
        #expect(AppUpdates.offReason(publicKey: " ", appURL: app) == .notSetUp)
        #expect(
            AppUpdates.offReason(publicKey: "$(SQUURL_UPDATE_PUBLIC_KEY)", appURL: app) == .notSetUp
        )
        #expect(
            AppUpdates.offReason(publicKey: "key", appURL: app, readOnly: { _ in false }) == nil)
        // Downloads is not transient by AppPlace's rule, so it is checked and updated in place.
        let downloads = URL(filePath: "/Users/someone/Downloads/Squurl.app")
        #expect(AppUpdates.offReason(publicKey: "key", appURL: downloads) == nil)
        for place in [
            "/private/var/folders/x/T/AppTranslocation/1/d/Squurl.app", "/private/tmp/Squurl.app",
            "/var/folders/ab/T/Squurl.app",
        ] {
            #expect(
                AppUpdates.offReason(publicKey: "key", appURL: URL(filePath: place))
                    == .notInApplications, "\(place)")
        }
        let image = URL(filePath: "/Volumes/Squurl/Squurl.app")
        #expect(
            AppUpdates.offReason(publicKey: "key", appURL: image, readOnly: { _ in true })
                == .notInApplications)
        #expect(
            AppUpdates.offReason(publicKey: "key", appURL: image, readOnly: { _ in false }) == nil)
    }

    @Test(arguments: [UpdateState.Reason.notSetUp, .notInApplications])
    func offNeverStartsTheUpdater(_ reason: UpdateState.Reason) {
        let rig = UpdatesRig()
        let updates = rig.make(off: reason)
        updates.check()
        updates.setAutomatic(false)
        #expect(updates.state.phase == .off && updates.state.reason == reason)
        #expect(rig.engine.started == 0 && rig.engine.checks == 0)
        #expect(!updates.restartToUpdate())
        // No engine at all is the same as no key.
        let bare = AppUpdates(current: "0.9", off: nil, engine: nil, file: nil)
        #expect(bare.state.phase == .off && bare.state.reason == .notSetUp)
    }

    @Test func theScheduledPathReachesReadyAndRestartInstallsOnce() {
        let rig = UpdatesRig()
        let updates = rig.make()
        var seen: [UpdateState.Phase] = []
        updates.onChange.append { seen.append($0.phase) }
        #expect(updates.state.phase == .idle && updates.state.automatic && rig.engine.started == 1)
        updates.check()
        #expect(rig.engine.checks == 1)
        updates.checkBegan()
        updates.check()
        #expect(rig.engine.checks == 1, "no second check while one runs")
        updates.found("1.0")
        #expect(updates.state.available == "1.0" && updates.state.lastChecked != nil)
        var installs = 0
        updates.ready("1.0") { installs += 1 }
        updates.cycleEnded(nil)
        #expect(updates.state.phase == .ready)
        #expect(updates.restartToUpdate())
        #expect(!updates.restartToUpdate())
        #expect(installs == 1)
        #expect(seen == [.checking, .downloading, .ready, .installing])
    }

    @Test func aCheckThatFindsNothingEndsIdleWithItsTime() throws {
        let rig = UpdatesRig()
        let updates = rig.make()
        updates.checkBegan()
        updates.cycleEnded(sparkleError(1001))
        #expect(updates.state.phase == .idle && updates.state.error == nil)
        #expect(updates.state.lastChecked == ISO8601DateFormatter().string(from: UpdatesRig.noon))
        updates.checkBegan()
        updates.notFound()
        #expect(updates.state.phase == .idle)
    }

    @Test func failuresAreToldApart() {
        let rig = UpdatesRig()
        let updates = rig.make()
        let offline = sparkleError(
            2001, underlying: NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotConnectToHost)
        )
        updates.checkBegan()
        updates.cycleEnded(offline)
        #expect(updates.state.phase == .failed && updates.state.error == .offline)
        #expect(updates.state.available == nil, "the check itself failed")
        #expect(updates.state.lastChecked != nil)

        // An archive signed with another key, as measured: Sparkle's 4005 with its sentence for
        // it, over the installer's 4005, and no validation error left in the chain.
        updates.checkBegan()
        updates.found("1.0")
        let improperlySigned = NSError(
            domain: "SUSparkleErrorDomain", code: 4005,
            userInfo: [
                NSLocalizedDescriptionKey: AppUpdates.improperlySigned,
                NSUnderlyingErrorKey: sparkleError(4005),
            ])
        updates.failed(improperlySigned)
        #expect(updates.state.error == .badSignature && updates.state.available == "1.0")
        updates.checkBegan()
        updates.found("1.0")
        updates.failed(sparkleError(4005, underlying: sparkleError(4005)))
        #expect(updates.state.error == .other, "another failed install")
        // A feed signed with another key.
        updates.checkBegan()
        updates.failed(sparkleError(1000, underlying: sparkleError(3001)))
        #expect(updates.state.error == .badSignature && updates.state.available == nil)
        updates.checkBegan()
        updates.failed(sparkleError(4012))
        #expect(updates.state.error == .other)
        // The next check tries again.
        updates.check()
        #expect(rig.engine.checks == 1)
    }

    @Test func aStartThatFailsIsAFailure() {
        let rig = UpdatesRig()
        rig.engine.startError = sparkleError(3)
        let updates = rig.make()
        #expect(updates.state.phase == .failed && updates.state.error == .other)
    }

    @Test func theSwitchIsTheFrameworksOwn() {
        let rig = UpdatesRig()
        let updates = rig.make()
        updates.setAutomatic(false)
        #expect(!rig.engine.automaticallyChecksForUpdates && !updates.state.automatic)
        updates.setAutomatic(true)
        #expect(rig.engine.automaticallyChecksForUpdates && updates.state.automatic)
    }

    @Test func aDismissedNoteStaysDismissedForItsVersionAcrossARestart() {
        let rig = UpdatesRig()
        let first = rig.make()
        first.found("1.0")
        first.dismissNote("1.0")
        #expect(first.state.noteDismissed)
        first.ready("1.0") {}
        #expect(first.state.noteDismissed)
        let again = rig.make()
        again.found("1.0")
        #expect(again.state.noteDismissed)
        again.found("1.1")
        #expect(!again.state.noteDismissed, "one version kept")
        #expect(rig.file.load().noteDismissed == "1.0")
    }

    @Test func updatedFromHoldsUntilAcknowledged() {
        let rig = UpdatesRig()
        #expect(rig.make("0.9").state.updatedFrom == nil)
        #expect(rig.make("1.0").state.updatedFrom == "0.9")
        let second = rig.make("1.0")
        #expect(second.state.updatedFrom == "0.9", "still there after a restart")
        second.acknowledgeUpdated()
        #expect(second.state.updatedFrom == nil)
        #expect(rig.make("1.0").state.updatedFrom == nil)
    }

    @Test func anUpdateReadyAtQuitThatDidNotInstallIsAFailure() {
        let rig = UpdatesRig()
        rig.make("0.9").ready("1.0") {}
        let failed = rig.make("0.9")
        #expect(failed.state.phase == .failed && failed.state.error == .other)
        #expect(failed.state.available == "1.0")
        #expect(rig.make("0.9").state.phase == .failed, "until the next check")
        failed.checkBegan()
        #expect(rig.make("0.9").state.phase == .idle)

        rig.make("0.9").ready("1.0") {}
        let installed = rig.make("1.0")
        #expect(installed.state.phase == .idle && installed.state.updatedFrom == "0.9")
        #expect(rig.file.load().readyAtQuit == nil)
    }

    @Test func theStateIsWrittenWithEveryFieldAndNulls() {
        let state = UpdatesRig().make().state
        #expect(
            state.json
                == #"{"automatic":true,"available":null,"current":"0.9","error":null,"#
                + #""lastChecked":null,"noteDismissed":false,"phase":"idle","reason":null,"#
                + #""updatedFrom":null}"#)
        let off = UpdatesRig().make(off: .notInApplications).state.json
        #expect(off.contains(#""phase":"off""#) && off.contains(#""reason":"not-in-applications""#))
    }

    @Test func versionsCompareAsNumbers() {
        #expect(UpdateState.isOlder("0.9", than: "1.0"))
        #expect(UpdateState.isOlder("1.0", than: "1.0.1"))
        #expect(UpdateState.isOlder("1.9", than: "1.10"))
        #expect(!UpdateState.isOlder("1.0", than: "1.0.0"))
        #expect(!UpdateState.isOlder("1.1", than: "1.0.9"))
        for odd in ["", "1.x", "-1.0", "1..0", "１.0", "1.0-beta"] {
            #expect(
                !UpdateState.isOlder(odd, than: "9.9") && !UpdateState.isOlder("0.1", than: odd))
        }
    }

    @Test func aVersionFromTheFeedIsShownClean() {
        #expect(AppUpdates.shownVersion("1.0.1") == "1.0.1")
        #expect(AppUpdates.shownVersion(" 1.1\n") == "1.1")
        #expect(AppUpdates.shownVersion("1.\u{202E}1\u{200B}\u{0007}\u{2028}") == "1.1")
        #expect(AppUpdates.shownVersion("\u{FEFF}\u{E000}") == "")
        let long = AppUpdates.shownVersion(String(repeating: "9", count: 500))
        #expect(long.unicodeScalars.count == UpdatesFile.maxVersion)
        // At that length the page can dismiss its note, and the dismissal outlasts a restart.
        let rig = UpdatesRig()
        let updates = rig.make()
        updates.found(long)
        updates.dismissNote(long)
        #expect(updates.state.noteDismissed)
        let again = rig.make()
        again.found(long)
        #expect(again.state.noteDismissed)
    }

    @Test func theFileIsPrivateAndForgivesDamage() throws {
        let rig = UpdatesRig()
        rig.file.save(.init(noteDismissed: "1.0", lastRun: "0.9", readyAtQuit: nil))
        let mode =
            try FileManager.default.attributesOfItem(
                atPath: rig.file.url.path(percentEncoded: false))[.posixPermissions] as? Int
        #expect(mode == 0o600)
        #expect(rig.file.load() == .init(noteDismissed: "1.0", lastRun: "0.9"))
        try Data("not json".utf8).write(to: rig.file.url)
        #expect(rig.file.load() == .init())
        let long = String(repeating: "9", count: 33)
        try Data(#"{"noteDismissed":"\#(long)","lastRun":"1.0","readyAtQuit":null}"#.utf8)
            .write(to: rig.file.url)
        #expect(rig.file.load() == .init(lastRun: "1.0"))
    }

    @Test func theFrameworksOwnDriverIsNamedNowhere() throws {
        let native = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let name = "SPUStandard" + "UserDriver"
        for folder in ["Sources", "App/Sources"] {
            let root = native.appending(path: folder)
            let files = try #require(FileManager.default.enumerator(atPath: root.path()))
            for case let file as String in files where file.hasSuffix(".swift") {
                let text = try String(contentsOf: root.appending(path: file), encoding: .utf8)
                #expect(!text.contains(name), "\(folder)/\(file)")
            }
        }
    }
}

@MainActor @Suite struct UpdateBridgeTests {
    @Test func theSixCommandsAndTheEvent() async throws {
        let rig = UpdatesRig()
        let updates = rig.make()
        let bridge = ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
        var batches: [String] = []
        bridge.requestFrames = {}
        bridge.deliver = { batch, done in
            batches.append(batch)
            done()
        }
        updates.register(on: bridge)
        func ask(_ command: String, _ payload: String) async -> (String?, String?) {
            let answer = await bridge.handle(["v": 1, "cmd": command, "payload": payload])
            return (answer.0 as? String, answer.1)
        }

        #expect(await ask("shell.updateState", "{}").0 == updates.state.json)
        #expect(await ask("shell.checkForUpdates", "{}").0 == "{}")
        #expect(rig.engine.checks == 1)
        #expect(await ask("shell.setAutomaticUpdateChecks", #"{"on":false}"#).0 == "{}")
        #expect(!rig.engine.automaticallyChecksForUpdates)
        updates.found("1.0")
        #expect(await ask("shell.dismissUpdateNote", #"{"version":"1.0"}"#).0 == "{}")
        #expect(updates.state.noteDismissed)
        #expect(await ask("shell.acknowledgeUpdated", "{}").0 == "{}")
        #expect(await ask("shell.restartToUpdate", "{}").1?.contains("failed") == true)
        var installs = 0
        updates.ready("1.0") { installs += 1 }
        #expect(await ask("shell.restartToUpdate", "{}").0 == "{}")
        #expect(installs == 1)

        bridge.deliverNextBatch()
        let delivered = batches.joined()
        #expect(delivered.contains("shell.updateChanged"))
        #expect(delivered.contains("installing"))

        for (command, payload) in [
            ("shell.updateState", "null"), ("shell.checkForUpdates", "[]"),
            ("shell.setAutomaticUpdateChecks", "{}"),
            ("shell.setAutomaticUpdateChecks", #"{"on":"yes"}"#),
            ("shell.dismissUpdateNote", #"{"version":""}"#),
            ("shell.dismissUpdateNote", #"{"version":"\#(String(repeating: "1", count: 33))"}"#),
            ("shell.dismissUpdateNote", "{}"), ("shell.acknowledgeUpdated", "1"),
            ("shell.restartToUpdate", "null"),
        ] {
            let refused = await ask(command, payload)
            #expect(
                refused.0 == nil && refused.1?.contains("bad_request") == true,
                "\(command) \(payload)")
        }
    }
}

@MainActor @Suite struct UpdateMenuTests {
    func appMenu() throws -> NSMenu { try #require(MainMenu.make().items[0].submenu) }

    @Test func checkSitsUnderAboutAndRestartShowsOnlyWhenReady() throws {
        defer { MainMenu.Actions.shared.reset() }
        var phase = UpdateState.Phase.off
        var checks = 0
        var restarts = 0
        MainMenu.onUpdates(check: { checks += 1 }, restart: { restarts += 1 }, phase: { phase })
        let menu = try appMenu()
        let check = try #require(menu.items.first { $0.title == "Check for Updates\u{2026}" })
        let restart = try #require(menu.items.first { $0.title == "Restart to Update" })
        let target = try #require(check.target as? MainMenu.Actions)
        #expect(restart.target === target)

        #expect(!target.validateMenuItem(check), "disabled while off")
        target.checkForUpdates(check)
        #expect(checks == 0)
        #expect(!target.validateMenuItem(restart) && restart.isHidden)

        phase = .idle
        #expect(target.validateMenuItem(check))
        target.checkForUpdates(check)
        #expect(checks == 1)
        target.restartToUpdate(restart)
        #expect(restarts == 0)

        phase = .ready
        #expect(target.validateMenuItem(restart) && !restart.isHidden)
        target.restartToUpdate(restart)
        #expect(restarts == 1)
        phase = .installing
        #expect(!target.validateMenuItem(restart) && restart.isHidden)
    }

    @Test func theMenusOwnUpdateShowsRestartOnlyWhenReady() throws {
        defer { MainMenu.Actions.shared.reset() }
        var phase = UpdateState.Phase.idle
        MainMenu.onUpdates(check: {}, restart: {}, phase: { phase })
        let menu = try appMenu()
        let restart = try #require(menu.items.first { $0.title == "Restart to Update" })
        // What AppKit asks before the menu opens (NSMenu.update() alone is not steady in a test:
        // it passed once and failed once without a change).
        func open() { menu.delegate?.menuNeedsUpdate?(menu) }
        open()
        #expect(restart.isHidden)
        phase = .ready
        open()
        let target = try #require(restart.target as? MainMenu.Actions)
        #expect(!restart.isHidden && target.validateMenuItem(restart))
        phase = .idle
        open()
        #expect(restart.isHidden)
    }

    @Test func withoutHandlersBothAreDisabled() throws {
        defer { MainMenu.Actions.shared.reset() }
        let menu = try appMenu()
        let target = MainMenu.Actions.shared
        for item in menu.items where item.target === target && item.title != "Settings\u{2026}" {
            #expect(!target.validateMenuItem(item), "\(item.title)")
        }
    }
}
