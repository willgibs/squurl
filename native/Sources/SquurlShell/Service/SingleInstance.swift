import AppKit
import OSLog
import SquurlIPC
import Synchronization

/// One copy of the app per support folder. The copy that takes the instance lock serves; a copy
/// started while another holds it brings that copy's window forward and quits before it shows a
/// window or opens anything. A debug session on its own support folder has its own lock, so it
/// runs beside the installed app.
///
/// The app declares document types and a Services item and has an open handler, so the system
/// can give a copy files. A copy that hands over quits before it reads them (it never runs the
/// app's event loop), so files given to it are dropped, and `handOver` logs that: the hand-over
/// carries the folder and nothing else, on purpose. Files reach the library only through the
/// copy that serves (`OpenedFiles`). The app declares no address scheme.
public enum SingleInstance {
    public enum Claim {
        /// This copy holds the lock: it serves, and keeps the lock for its life.
        case serve(InstanceLock)
        /// Another copy holds it: bring that one forward and quit.
        case handOver
        /// The lock could not be taken for another reason (an unsafe folder): run without
        /// serving, as before, and let the service report why.
        case runWithoutServing(SocketSetupError)

        /// The lock to serve with, when this copy holds it.
        public var lock: InstanceLock? {
            if case .serve(let lock) = self { return lock }
            return nil
        }
    }

    /// Takes the instance lock for `location`, or says who holds it.
    public static func claim(_ location: SocketLocation) -> Claim {
        do {
            return .serve(try InstanceLock.acquire(location))
        } catch .alreadyRunning {
            return .handOver
        } catch {
            return .runWithoutServing(error)
        }
    }

    /// Per bundle, with the support folder as the object, so a copy only ever reaches the copy
    /// serving the same folder. Any process of this user can post or observe it: it carries the
    /// folder's path and nothing else, and all it can do is bring the window forward.
    static func showWindowName(bundleID: String?) -> Notification.Name {
        Notification.Name((bundleID ?? "com.squurl.app") + ".show-window")
    }

    /// The folder as both copies name it: links resolved (`/tmp` and `/private/tmp` are one
    /// folder), no trailing slash. The flock already agrees on the folder; this makes the
    /// notification agree too.
    static func canonical(_ folder: String) -> String {
        guard let resolved = realpath(folder, nil) else {
            return URL(filePath: folder).standardizedFileURL.path(percentEncoded: false)
        }
        defer { free(resolved) }
        return String(cString: resolved)
    }

    /// In the copy that quits: lets the running copy take the focus this launch gave, then asks it
    /// to show its window. Carries nothing but the folder, so no other process can use it to put
    /// anything into the library.
    @MainActor public static func handOver(
        _ location: SocketLocation, bundleID: String? = Bundle.main.bundleIdentifier
    ) {
        if let bundleID {
            let own = ProcessInfo.processInfo.processIdentifier
            for app in NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
            where app.processIdentifier != own {
                NSApplication.shared.yieldActivation(to: app)
            }
        }
        Logger(subsystem: "com.squurl.app", category: "intake").notice(
            "handing over to the running copy; any files given to this copy are not taken")
        DistributedNotificationCenter.default().postNotificationName(
            showWindowName(bundleID: bundleID), object: canonical(location.supportFolder),
            userInfo: nil, deliverImmediately: true)
    }

    /// At most one request to show the window per `interval`: a flood of notifications (any
    /// process can post them) neither keeps the main queue busy nor keeps taking the focus.
    final class Gate: Sendable {
        let interval: Duration
        private let last = Mutex<ContinuousClock.Instant?>(nil)

        init(interval: Duration = .milliseconds(500)) { self.interval = interval }

        func admits(_ now: ContinuousClock.Instant = .now) -> Bool {
            last.withLock { last in
                if let last, now - last < interval { return false }
                last = now
                return true
            }
        }
    }

    /// Whether a notification is a request for `folder` (already canonical): its object is that
    /// path and nothing else. Whatever else it carries is ignored.
    static func isRequest(_ note: Notification, for folder: String) -> Bool {
        guard let object = note.object as? String, object.utf8.count <= Int(PATH_MAX) else {
            return false
        }
        return object == folder
    }

    /// In the copy that serves: `show` runs on `queue` when another copy hands over (at most once
    /// per `gate`'s interval). Keep the token for as long as the copy serves.
    public static func listen(
        _ location: SocketLocation, bundleID: String? = Bundle.main.bundleIdentifier,
        queue: OperationQueue = .main, show: @escaping @Sendable () -> Void
    ) -> any NSObjectProtocol {
        listen(location, bundleID: bundleID, queue: queue, gate: Gate(), show: show)
    }

    static func listen(
        _ location: SocketLocation, bundleID: String?, queue: OperationQueue, gate: Gate,
        show: @escaping @Sendable () -> Void
    ) -> any NSObjectProtocol {
        let folder = canonical(location.supportFolder)
        // The center delivers only notifications whose object is this folder; checked again here.
        return DistributedNotificationCenter.default().addObserver(
            forName: showWindowName(bundleID: bundleID), object: folder, queue: queue
        ) { note in
            if isRequest(note, for: folder), gate.admits() { show() }
        }
    }
}
