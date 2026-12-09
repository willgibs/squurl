import Foundation
import Sparkle

/// What `AppUpdates` drives: Sparkle's `SPUUpdater` in the app, a stand-in in tests.
@MainActor
public protocol UpdateEngine: AnyObject {
    /// The framework's own setting, kept in the app's defaults.
    var automaticallyChecksForUpdates: Bool { get set }
    func start() throws
    /// A quiet check: a found update downloads by itself and installs when Squurl quits.
    func checkForUpdatesInBackground()
}

/// The update check and install as the page sees it (`UpdateState`). Sparkle's driver and
/// delegate (`SparkleEngine`) report into it; the bridge commands and the menu act through it.
/// Squurl never restarts by itself: only `restartToUpdate` installs at once.
@MainActor
public final class AppUpdates {
    public private(set) var state: UpdateState
    /// Called after every change, with the new state (the shell emits `shell.updateChanged`).
    public var onChange: [(UpdateState) -> Void] = []
    /// Debug builds print one `update: <phase> <available>` line per change (`just update-test`).
    public var printsChanges = false

    let file: UpdatesFile?
    let engine: (any UpdateEngine)?
    let now: () -> Date
    private var record: UpdatesFile.Record
    /// Installs the ready update and starts the new Squurl (from the delegate or the driver).
    private var install: (() -> Void)?

    /// `off` with `reason` when the updater must not start; else `engine` is started.
    public init(
        current: String, off reason: UpdateState.Reason?, engine: (any UpdateEngine)?,
        file: UpdatesFile?, now: @escaping () -> Date = Date.init
    ) {
        self.file = file
        self.engine = reason == nil ? engine : nil
        self.now = now
        record = file?.load() ?? UpdatesFile.Record()
        state = UpdateState(
            phase: .off, reason: reason, automatic: false, current: current, available: nil,
            lastChecked: nil, error: nil, noteDismissed: false, updatedFrom: nil)

        // The first run after an update says so until the page acknowledges it.
        if let last = record.lastRun, UpdateState.isOlder(last, than: current) {
            state.updatedFrom = last
        } else if record.lastRun != current {
            record.lastRun = current
        }
        // An update that was ready when Squurl quit and is not here now was not installed.
        if let ready = record.readyAtQuit {
            if UpdateState.isOlder(current, than: ready) {
                state.available = ready
                state.error = .other
            } else {
                record.readyAtQuit = nil
            }
        }
        state.noteDismissed = state.available != nil && record.noteDismissed == state.available
        file?.save(record)

        guard reason == nil else { return }
        guard let engine else {
            state.reason = .notSetUp
            return
        }
        do {
            try engine.start()
            state.automatic = engine.automaticallyChecksForUpdates
            state.phase = state.available == nil ? .idle : .failed
        } catch {
            state.phase = .failed
            state.error = .other
        }
    }

    // MARK: From the page and the menu

    /// `shell.checkForUpdates`: a quiet check unless one is already under way or an update is ready.
    public func check() {
        guard let engine, [.idle, .failed].contains(state.phase) else { return }
        engine.checkForUpdatesInBackground()
    }

    /// `shell.setAutomaticUpdateChecks`: the framework's own switch.
    public func setAutomatic(_ on: Bool) {
        guard let engine else { return }
        engine.automaticallyChecksForUpdates = on
        change { $0.automatic = engine.automaticallyChecksForUpdates }
    }

    /// `shell.restartToUpdate`: installs the ready update and starts the new Squurl. False when
    /// no update is ready.
    @discardableResult
    public func restartToUpdate() -> Bool {
        guard state.phase == .ready, let install else { return false }
        self.install = nil
        change { $0.phase = .installing }
        install()
        return true
    }

    /// `shell.dismissUpdateNote`: the note for `version` is not shown again (one version kept).
    public func dismissNote(_ version: String) {
        record.noteDismissed = version
        file?.save(record)
        change { _ in }
    }

    /// `shell.acknowledgeUpdated`: the page has said that Squurl was updated.
    public func acknowledgeUpdated() {
        record.lastRun = state.current
        file?.save(record)
        change { $0.updatedFrom = nil }
    }

    // MARK: From Sparkle

    func checkBegan() {
        if record.readyAtQuit != nil {
            record.readyAtQuit = nil
            file?.save(record)
        }
        change {
            $0.phase = .checking
            $0.available = nil
            $0.error = nil
        }
    }

    func found(_ version: String) {
        change {
            $0.phase = .downloading
            $0.available = version
            $0.lastChecked = stamp()
        }
    }

    func notFound() {
        change {
            $0.phase = .idle
            $0.available = nil
            $0.error = nil
            $0.lastChecked = stamp()
        }
    }

    /// Downloaded and checked: it installs when Squurl quits, or at once through `install`.
    func ready(_ version: String, install: @escaping () -> Void) {
        self.install = install
        record.readyAtQuit = version
        file?.save(record)
        change {
            $0.phase = .ready
            $0.available = version
        }
    }

    func installing() { change { $0.phase = .installing } }

    func failed(_ error: any Error) {
        install = nil
        change {
            $0.phase = .failed
            $0.error = Self.failure(error)
            $0.lastChecked = stamp()
        }
    }

    /// The end of an update cycle. Nil or "no update" ends a check still under way as `idle`.
    func cycleEnded(_ error: (any Error)?) {
        if let error, !Self.isNoUpdate(error) {
            if ![.failed, .ready, .installing].contains(state.phase) { failed(error) }
        } else if state.phase == .checking {
            notFound()
        }
    }

    // MARK: Reading the feed

    /// A version from the feed as it is shown, kept and printed: control, format (direction
    /// overrides, invisible characters), separator, private-use and unassigned characters
    /// removed, spaces at the ends trimmed, and at most `UpdatesFile.maxVersion` characters, what
    /// `updates.json` keeps and `shell.dismissUpdateNote` accepts back.
    static func shownVersion(_ raw: String) -> String {
        let kept = raw.unicodeScalars.filter { scalar in
            switch scalar.properties.generalCategory {
            case .control, .format, .lineSeparator, .paragraphSeparator, .privateUse, .surrogate,
                .unassigned:
                return false
            default: return true
            }
        }
        let text = String(String.UnicodeScalarView(kept)).trimmingCharacters(in: .whitespaces)
        return String(String.UnicodeScalarView(text.unicodeScalars.prefix(UpdatesFile.maxVersion)))
    }

    // MARK: Reading Sparkle's errors

    static let sparkleDomain = "SUSparkleErrorDomain"
    /// Sparkle's sentence for an update whose signature did not validate, looked up as the
    /// framework itself looks it up (`SPUInstallerDriver`: its own bundle, table "Sparkle").
    static let improperlySigned = Bundle(for: SPUUpdater.self).localizedString(
        forKey: "The update is improperly signed and could not be validated. Please try again "
            + "later or contact the app developer.", value: nil, table: "Sparkle")

    /// `offline` when the network could not be reached, `bad-signature` when the feed or the
    /// update failed its signature check, else `other`; the whole chain of underlying errors counts.
    static func failure(_ error: any Error) -> UpdateState.Failure {
        let chain = errorChain(error as NSError)
        if chain.contains(where: { $0.domain == sparkleDomain && [3001, 3002].contains($0.code) }) {
            return .badSignature
        }
        // An archive signed with another key, measured (`just update-test`'s probe): 4005 over
        // 4005, with no validation error left in the chain; only Sparkle's own sentence for it
        // (in the app's language) tells it from another failed install.
        if let first = chain.first, first.domain == sparkleDomain, first.code == 4005,
            first.localizedDescription == improperlySigned
        {
            return .badSignature
        }
        let offline: Set<Int> = [
            NSURLErrorNotConnectedToInternet, NSURLErrorCannotConnectToHost,
            NSURLErrorCannotFindHost, NSURLErrorTimedOut, NSURLErrorNetworkConnectionLost,
            NSURLErrorDNSLookupFailed, NSURLErrorInternationalRoamingOff,
            NSURLErrorDataNotAllowed,
        ]
        if chain.contains(where: { $0.domain == NSURLErrorDomain && offline.contains($0.code) }) {
            return .offline
        }
        return .other
    }

    /// Sparkle's "no update" (1001) and a check canceled by an installation already under way
    /// end a cycle without failing it.
    static func isNoUpdate(_ error: any Error) -> Bool {
        let error = error as NSError
        return error.domain == sparkleDomain && error.code == 1001
    }

    private static func errorChain(_ error: NSError) -> [NSError] {
        var chain = [error]
        while chain.count < 8, let next = chain.last?.userInfo[NSUnderlyingErrorKey] as? NSError {
            chain.append(next)
        }
        return chain
    }

    // MARK: -

    #if DEBUG
        /// `StaticString`, so the line's start sits in the binary as plain bytes: the build checks
        /// that the release app does not contain it, and `just update-test` that the debug one does.
        static let changePrefix: StaticString = "update: "
    #endif

    private func stamp() -> String { ISO8601DateFormatter().string(from: now()) }

    private func change(_ body: (inout UpdateState) -> Void) {
        var next = state
        body(&next)
        next.noteDismissed = next.available != nil && record.noteDismissed == next.available
        guard next != state else { return }
        state = next
        #if DEBUG
            if printsChanges {
                print("\(Self.changePrefix)\(next.phase.rawValue) \(next.available ?? "-")")
                fflush(stdout)
            }
        #endif
        for handler in onChange { handler(next) }
    }
}
