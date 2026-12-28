import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlService
import SquurlStore
import Synchronization
import Testing

/// What the interface heard, and whether it did while the service was still starting.
private final class Asked: Sendable {
    let id = Mutex<String?>(nil)
    let inTime = Mutex<Bool?>(nil)
}

/// Runs a task's work on one thread of its own.
private final class OwnThread: TaskExecutor {
    private let queue = DispatchQueue(label: "squurl.test.own-thread")

    func enqueue(_ job: consuming ExecutorJob) {
        let job = UnownedJob(job)
        queue.async { job.runSynchronously(on: self.asUnownedTaskExecutor()) }
    }
}

/// The order in which the service is put together (`ServiceComposition`), on temporary folders.
@Suite struct ServiceCompositionTests {
    /// A folder short enough for a socket's path, and a core over a new library in it.
    static func open() throws -> (folder: URL, core: Core) {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: "sqc\(UUID().uuidString.prefix(6))", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let store = try LibraryStore.create(
            at: folder.appending(path: "T.squurllibrary"), name: "T",
            options: LibraryStore.OpenOptions(dailySnapshot: false))
        return (folder, Core(store: store))
    }

    static func host(
        _ folder: URL, interface: @escaping @Sendable (API.Event) -> Void = { _ in }
    ) throws -> ServiceComposition.Host {
        let support = folder.appending(path: "s", directoryHint: .isDirectory)
        let socket = SocketLocation(
            supportFolder: support.path(percentEncoded: false), fallbackFolder: nil)
        return ServiceComposition.Host(
            lock: try InstanceLock.acquire(socket), socket: socket,
            service: ClientService.Configuration(folder: support), interface: interface)
    }

    /// The hooks come before the socket: a program that connects as soon as it can and asks to pair
    /// is heard by the interface, however long the rest of the start takes. The Inbox cannot be
    /// opened here, and the start is held where it says so, just after the socket opened, until
    /// the interface has heard.
    @Test func whoAsksWhileTheServiceStillStartsIsHeard() async throws {
        let (folder, core) = try Self.open()
        defer { try? FileManager.default.removeItem(at: folder) }
        let (heard, asked) = (DispatchSemaphore(value: 0), Asked())
        var host = try Self.host(
            folder,
            interface: { event in
                guard case .clientPairingRequested(let request) = event else { return }
                asked.id.withLock { $0 = request.request.requestId }
                heard.signal()
            })
        try Data().write(to: folder.appending(path: "s/Inbox"))
        host.service.log = { line in
            guard line.hasPrefix("the Inbox importer did not start") else { return }
            asked.inTime.withLock { $0 = heard.wait(timeout: .now() + 20) == .success }
        }
        let location = host.socket
        let program = Task {
            let pair = Data(
                #"{"control":"pair","kind":"cli","label":"t-cli","name":"T","scopes":["read"]}"#
                    .utf8)
            while !Task.isCancelled {
                do {
                    _ = try await SocketClient.connect(
                        location: location,
                        hello: SocketHello(kind: .cli, label: "t-cli", name: "T"),
                        timeout: .seconds(10), pair: pair, pairingTimeout: .seconds(30))
                    return
                } catch SocketClientError.appNotRunning {
                    try? await Task.sleep(for: .milliseconds(2))
                } catch { return }
            }
        }
        // On a thread of its own, since it is held there: the service answers on Swift's shared
        // threads, of which a small Mac has few.
        let composition = try await withTaskExecutorPreference(OwnThread()) { [host] in
            try await ServiceComposition(core: core, host: host)
        }
        #expect(asked.inTime.withLock { $0 } == true, "heard only after the start, or never")
        if let id = asked.id.withLock({ $0 }) {
            let no =
                #"{"v":1,"id":"t-1","command":"clients.answerPairing","params":{"requestId":"\#(id)","allow":false}}"#
            _ = await composition.service.handle(
                Data(no.utf8), caller: .app(id: core.store.appClientID))
        }
        program.cancel()
        await composition.stop()
        await program.value
        await core.stop()
        try await core.store.close()
    }

    /// A start that cannot have the socket ends before the Inbox is touched: what waits there is
    /// for the copy that serves.
    @Test func aStartWithoutTheSocketImportsNothing() async throws {
        let (folder, core) = try Self.open()
        defer { try? FileManager.default.removeItem(at: folder) }
        var host = try Self.host(folder)
        host.socket = SocketLocation(
            supportFolder: folder.path(percentEncoded: false) + String(repeating: "x", count: 120),
            fallbackFolder: nil)
        await #expect(throws: (any Error).self) {
            _ = try await ServiceComposition(core: core, host: host)
        }
        #expect(
            !FileManager.default.fileExists(
                atPath: folder.appending(path: "s/Inbox").path(percentEncoded: false)))
        await core.stop()
        try await core.store.close()
    }

    /// Which app is in front is listened to only while a folder is watched and a library is open.
    @Test func theFrontAppIsHeardOnlyWhileFoldersAreWatched() async throws {
        let (folder, core) = try Self.open()
        defer { try? FileManager.default.removeItem(at: folder) }
        let front = Heard()
        var host = try Self.host(folder)
        host.frontApps = front
        let composition = try await ServiceComposition(core: core, host: host)
        #expect(front.isOn.withLock { $0 } == false)
        let drop = folder.appending(path: "Drop", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: drop, withIntermediateDirectories: true)
        let request = try JSONSerialization.data(withJSONObject: [
            "v": 1, "id": "1", "command": "inbox.addFolder",
            "params": ["path": drop.path(percentEncoded: false)],
        ])
        _ = await composition.service.handle(request, caller: .app(id: core.store.appClientID))
        #expect(front.isOn.withLock { $0 })
        await composition.detach(.diskAway)
        #expect(front.isOn.withLock { $0 } == false)
        await composition.attach(core)
        await composition.attached()
        #expect(front.isOn.withLock { $0 })
        await composition.stop()
        #expect(front.isOn.withLock { $0 } == false)
        await core.stop()
    }
}

/// Whether it is listened to, and nothing else.
private final class Heard: FrontApps {
    let isOn = Mutex(false)
    func start(_ came: @escaping @Sendable (FrontApp?) -> Void) { isOn.withLock { $0 = true } }
    func stop() { isOn.withLock { $0 = false } }
    func clocks() -> Clocks { .system }
    func surroundings(of app: FrontApp) -> Surroundings { Surroundings(windows: [], displays: 1) }
    func idle() -> TimeInterval { 0 }
}
