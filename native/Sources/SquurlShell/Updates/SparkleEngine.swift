import Foundation
import Sparkle
import SquurlIPC
import SquurlModels

/// Sparkle's `SPUUpdater` with a user driver of Squurl's own: the framework never shows a
/// window, and everything it would have shown reaches `AppUpdates` instead. The framework's
/// settings come from Info.plist (`SU…` keys); the only one set from code is a debug build's
/// test feed (`SQUURL_UPDATE_FEED`).
@MainActor
final class SparkleEngine: NSObject, UpdateEngine {
    weak var updates: AppUpdates?
    private var updater: SPUUpdater!
    private let driver = QuietDriver()
    private let feed: String?

    init(bundle: Bundle, feed: String?) {
        self.feed = feed
        super.init()
        driver.engine = self
        updater = SPUUpdater(
            hostBundle: bundle, applicationBundle: bundle, userDriver: driver, delegate: self)
    }

    var automaticallyChecksForUpdates: Bool {
        get { updater.automaticallyChecksForUpdates }
        set { updater.automaticallyChecksForUpdates = newValue }
    }

    func start() throws { try updater.start() }

    func checkForUpdatesInBackground() { updater.checkForUpdatesInBackground() }

    /// The version the page reads: the feed's words, else its number, each as `shownVersion` keeps it.
    static func version(of item: SUAppcastItem) -> String {
        let words = AppUpdates.shownVersion(item.displayVersionString)
        return words.isEmpty ? AppUpdates.shownVersion(item.versionString) : words
    }
}

extension SparkleEngine: SPUUpdaterDelegate {
    func feedURLString(for updater: SPUUpdater) -> String? { feed }

    /// No system profile and no query: the feed request asks for the feed and nothing else.
    func feedParameters(for updater: SPUUpdater, sendingSystemProfile sendingProfile: Bool)
        -> [[String: String]]
    { [] }

    func updater(_ updater: SPUUpdater, mayPerform updateCheck: SPUUpdateCheck) throws {
        updates?.checkBegan()
    }

    func updater(_ updater: SPUUpdater, didFindValidUpdate item: SUAppcastItem) {
        updates?.found(Self.version(of: item))
    }

    func updaterDidNotFindUpdate(_ updater: SPUUpdater, error: any Error) {
        updates?.notFound()
    }

    func updater(
        _ updater: SPUUpdater, failedToDownloadUpdate item: SUAppcastItem, error: any Error
    ) {
        updates?.failed(error)
    }

    func updater(_ updater: SPUUpdater, willInstallUpdate item: SUAppcastItem) {
        updates?.installing()
    }

    /// The quiet path: downloaded, checked and waiting for Squurl to quit. Squurl takes the
    /// block, so only `shell.restartToUpdate` installs at once; Sparkle still installs on quit.
    func updater(
        _ updater: SPUUpdater, willInstallUpdateOnQuit item: SUAppcastItem,
        immediateInstallationBlock: @escaping () -> Void
    ) -> Bool {
        updates?.ready(Self.version(of: item), install: immediateInstallationBlock)
        return true
    }

    func updater(_ updater: SPUUpdater, didAbortWithError error: any Error) {
        if !AppUpdates.isNoUpdate(error) { updates?.failed(error) }
    }

    func updater(
        _ updater: SPUUpdater, didFinishUpdateCycleFor updateCheck: SPUUpdateCheck,
        error: (any Error)?
    ) {
        updates?.cycleEnded(error)
    }
}

/// Answers the framework without a window: the framework's own user driver is never made.
@MainActor
final class QuietDriver: NSObject, SPUUserDriver {
    weak var engine: SparkleEngine?
    private var updates: AppUpdates? { engine?.updates }

    /// Never asked while Info.plist sets `SUEnableAutomaticChecks`; answered with the switch as
    /// it stands and never with a system profile.
    func show(
        _ request: SPUUpdatePermissionRequest,
        reply: @escaping (SUUpdatePermissionResponse) -> Void
    ) {
        reply(
            SUUpdatePermissionResponse(
                automaticUpdateChecks: updates?.state.automatic ?? true, sendSystemProfile: false))
    }

    func showUserInitiatedUpdateCheck(cancellation: @escaping () -> Void) {}

    /// Reached when the framework may not download by itself: the update is fetched.
    func showUpdateFound(
        with appcastItem: SUAppcastItem, state: SPUUserUpdateState,
        reply: @escaping (SPUUserUpdateChoice) -> Void
    ) {
        updates?.found(SparkleEngine.version(of: appcastItem))
        reply(.install)
    }

    func showUpdateReleaseNotes(with downloadData: SPUDownloadData) {}
    func showUpdateReleaseNotesFailedToDownloadWithError(_ error: any Error) {}

    func showUpdateNotFoundWithError(_ error: any Error, acknowledgement: @escaping () -> Void) {
        updates?.notFound()
        acknowledgement()
    }

    func showUpdaterError(_ error: any Error, acknowledgement: @escaping () -> Void) {
        updates?.failed(error)
        acknowledgement()
    }

    func showDownloadInitiated(cancellation: @escaping () -> Void) {}
    func showDownloadDidReceiveExpectedContentLength(_ expectedContentLength: UInt64) {}
    func showDownloadDidReceiveData(ofLength length: UInt64) {}
    func showDownloadDidStartExtractingUpdate() {}
    func showExtractionReceivedProgress(_ progress: Double) {}

    /// Ready on the driver's path: installing waits for `shell.restartToUpdate`.
    func showReady(toInstallAndRelaunch reply: @escaping (SPUUserUpdateChoice) -> Void) {
        let version = updates?.state.available ?? ""
        updates?.ready(version) { reply(.install) }
    }

    func showInstallingUpdate(
        withApplicationTerminated applicationTerminated: Bool,
        retryTerminatingApplication: @escaping () -> Void
    ) {
        updates?.installing()
    }

    func showUpdateInstalledAndRelaunched(_ relaunched: Bool, acknowledgement: @escaping () -> Void)
    {
        acknowledgement()
    }

    func showUpdateInFocus() {}
    func dismissUpdateInstallation() {}
}

extension AppUpdates {
    /// Why the app's updater must not start, or nil: no update key in the bundle (decision 4), or
    /// the app runs from a place that will vanish (`AppPlace.transient`, decision 5).
    static func offReason(
        publicKey: String?, appURL: URL,
        readOnly: (URL) -> Bool = {
            (try? $0.resourceValues(forKeys: [.volumeIsReadOnlyKey]))?.volumeIsReadOnly == true
        }
    ) -> UpdateState.Reason? {
        let key = publicKey?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if key.isEmpty || key.hasPrefix("$(") { return .notSetUp }
        if AppPlace.transient(appURL, readOnly: readOnly) != nil { return .notInApplications }
        return nil
    }

    /// The app's updates: Sparkle for `bundle` when its key is set and it sits where it stays,
    /// else `off`. `checksRun` (the smoke and bench runs) never starts it.
    public static func forApp(
        bundle: Bundle, supportFolder: URL, checksRun: Bool,
        environment: [String: String] = ProcessInfo.processInfo.environment
    ) -> AppUpdates {
        let current =
            bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
            ?? AppVersion.current
        let file = UpdatesFile(url: UpdatesFile.file(in: supportFolder))
        let reason =
            checksRun
            ? .notSetUp
            : offReason(
                publicKey: bundle.object(forInfoDictionaryKey: "SUPublicEDKey") as? String,
                appURL: bundle.bundleURL)
        var feed: String?
        #if DEBUG
            feed = environment[DebugOverride.updateFeed.description].flatMap {
                $0.isEmpty ? nil : $0
            }
        #endif
        let engine = reason == nil ? SparkleEngine(bundle: bundle, feed: feed) : nil
        let updates = AppUpdates(current: current, off: reason, engine: engine, file: file)
        engine?.updates = updates
        return updates
    }
}
