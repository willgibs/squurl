// The app under test: a windowless AppKit app that reports its version and, when run.sh asks,
// updates itself with Sparkle 2 through a user driver that answers every question at once.
// run.sh writes `SpikeReport` (a file path) into Info.plist and a one-word mode into
// `<report>.mode`: `now` (check, install, relaunch) or `onquit` (fetch quietly, install on quit).
// The mode file is consumed at launch, so the relaunched build only reports and quits.
import AppKit
import Sparkle

let info = Bundle.main.infoDictionary ?? [:]
let version = info["CFBundleShortVersionString"] as? String ?? "?"
let reportPath = info["SpikeReport"] as? String ?? NSTemporaryDirectory() + "update-spike.log"

func report(_ line: String) {
    let text = "\(Date().timeIntervalSince1970) \(version) \(line)\n"
    if let handle = FileHandle(forWritingAtPath: reportPath) {
        handle.seekToEndOfFile()
        handle.write(Data(text.utf8))
        try? handle.close()
    } else {
        FileManager.default.createFile(atPath: reportPath, contents: Data(text.utf8))
    }
}

/// Answers every question without a window: install now, never skip, acknowledge every error.
final class QuietDriver: NSObject, SPUUserDriver {
    func show(_ request: SPUUpdatePermissionRequest, reply: @escaping (SUUpdatePermissionResponse) -> Void) {
        report("driver permission-request")
        reply(SUUpdatePermissionResponse(automaticUpdateChecks: false, sendSystemProfile: false))
    }
    func showUserInitiatedUpdateCheck(cancellation: @escaping () -> Void) { report("driver check-started") }
    func showUpdateFound(with item: SUAppcastItem, state: SPUUserUpdateState, reply: @escaping (SPUUserUpdateChoice) -> Void) {
        report("driver update-found \(item.displayVersionString) stage=\(state.stage.rawValue)")
        reply(.install)
    }
    func showUpdateReleaseNotes(with downloadData: SPUDownloadData) {}
    func showUpdateReleaseNotesFailedToDownloadWithError(_ error: any Error) {}
    func showUpdateNotFoundWithError(_ error: any Error, acknowledgement: @escaping () -> Void) {
        report("driver not-found \((error as NSError).localizedDescription)")
        acknowledgement()
        finish()
    }
    func showUpdaterError(_ error: any Error, acknowledgement: @escaping () -> Void) {
        let error = error as NSError
        report("driver error \(error.code) \(error.localizedDescription) \(error.localizedFailureReason ?? "")")
        acknowledgement()
        finish()
    }
    func showDownloadInitiated(cancellation: @escaping () -> Void) { report("driver download-started") }
    func showDownloadDidReceiveExpectedContentLength(_ expectedContentLength: UInt64) {}
    func showDownloadDidReceiveData(ofLength length: UInt64) {}
    func showDownloadDidStartExtractingUpdate() { report("driver extracting") }
    func showExtractionReceivedProgress(_ progress: Double) {}
    func showReady(toInstallAndRelaunch reply: @escaping (SPUUserUpdateChoice) -> Void) {
        report("driver ready-to-install")
        reply(.install)
    }
    func showInstallingUpdate(withApplicationTerminated applicationTerminated: Bool, retryTerminatingApplication: @escaping () -> Void) {
        report("driver installing terminated=\(applicationTerminated)")
    }
    func showUpdateInstalledAndRelaunched(_ relaunched: Bool, acknowledgement: @escaping () -> Void) {
        report("driver installed relaunched=\(relaunched)")
        acknowledgement()
    }
    func showUpdateInFocus() {}
    func dismissUpdateInstallation() { report("driver dismissed") }
}

final class Delegate: NSObject, SPUUpdaterDelegate {
    func updater(_ updater: SPUUpdater, willInstallUpdateOnQuit item: SUAppcastItem, immediateInstallationBlock: @escaping () -> Void) -> Bool {
        report("delegate install-on-quit \(item.displayVersionString)")
        // Quit as a person would; Sparkle installs once the app has ended and does not relaunch it.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { NSApp.terminate(nil) }
        return false
    }
    func updater(_ updater: SPUUpdater, didAbortWithError error: any Error) {
        report("delegate aborted \((error as NSError).code) \(error.localizedDescription)")
    }
}

func finish() { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { NSApp.terminate(nil) } }

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
report("launched \(Bundle.main.bundlePath)")
let modeFile = reportPath + ".mode"
let mode = (try? String(contentsOfFile: modeFile, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
try? FileManager.default.removeItem(atPath: modeFile)

let driver = QuietDriver()
let delegate = Delegate()
let updater = SPUUpdater(hostBundle: .main, applicationBundle: .main, userDriver: driver, delegate: delegate)
switch mode {
case "now", "onquit":
    do { try updater.start() } catch {
        report("start-failed \(error.localizedDescription)")
        finish()
        break
    }
    report("feed \(updater.feedURL?.absoluteString ?? "none") automatic-download=\(updater.automaticallyDownloadsUpdates)")
    if mode == "now" { updater.checkForUpdates() } else { updater.checkForUpdatesInBackground() }
    // A watchdog so an unanswered step can never leave the app running.
    DispatchQueue.main.asyncAfter(deadline: .now() + 60) { report("watchdog"); NSApp.terminate(nil) }
default:
    finish()
}
app.run()
