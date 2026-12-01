import AppKit
import SquurlIPC

/// One copy of the app per support folder. The copy that takes the instance lock serves; a copy
/// started while another holds it brings that copy's window forward and quits before it shows a
/// window or opens anything. A debug session on its own support folder has its own lock, so it
/// runs beside the installed app.
///
/// The app declares no document types and no address scheme and has no open handler, so the
/// system hands a copy no file or address that it could pass on.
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
    /// serving the same folder.
    static func showWindowName(bundleID: String?) -> Notification.Name {
        Notification.Name((bundleID ?? "com.squurl.app") + ".show-window")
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
        DistributedNotificationCenter.default().postNotificationName(
            showWindowName(bundleID: bundleID), object: location.supportFolder, userInfo: nil,
            deliverImmediately: true)
    }

    /// In the copy that serves: `show` runs on `queue` each time another copy hands over. Keep
    /// the token for as long as the copy serves.
    public static func listen(
        _ location: SocketLocation, bundleID: String? = Bundle.main.bundleIdentifier,
        queue: OperationQueue = .main, show: @escaping @Sendable () -> Void
    ) -> any NSObjectProtocol {
        DistributedNotificationCenter.default().addObserver(
            forName: showWindowName(bundleID: bundleID), object: location.supportFolder,
            queue: queue
        ) { _ in show() }
    }
}
