import AppKit
import SquurlCore
import SquurlModels

/// Keep in Sight: pictures of the library in bare windows over the person's work, five at most. They are
/// the shell's, as Copy is: no command of the Core API opens one or tells of it, so no agent can.
@MainActor
package final class SightController {
    let open: @Sendable () async throws -> Session
    let resolver: any MediaResolver
    package let stage: any SightStage
    /// Whether what can move may; the Mac's Reduce Motion says no.
    var mayMove: () -> Bool = { !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
    /// How many there are has changed.
    var counted: () -> Void = {}
    /// Told what the library was asked and how it answered; only the checks ask (`ShellHost.onPage`).
    package var onAnswer: (@MainActor (_ request: String, _ answer: Data) -> Void)?

    package private(set) var sights = Sights()
    private var windows: [String: any SightWindow] = [:]
    /// Asked for, and being read.
    private(set) var coming: Set<String> = []
    private var library: SightLibrary?
    /// Goes up as all are closed: what was being read for before does not come any more.
    private var round = 0
    private var over = false
    private var watching: [(NotificationCenter, any NSObjectProtocol)] = []

    init(
        open: @escaping @Sendable () async throws -> Session, resolver: any MediaResolver,
        stage: any SightStage
    ) {
        (self.open, self.resolver, self.stage) = (open, resolver, stage)
        watch(
            NSWorkspace.shared.notificationCenter,
            NSWorkspace.accessibilityDisplayOptionsDidChangeNotification
        ) { $0.setMotion() }
        watch(.default, NSApplication.didChangeScreenParametersNotification) { sights in
            for sight in sights.sights.all { sights.act(.displaced, on: sight.id) }
        }
    }

    private func watch(
        _ center: NotificationCenter, _ name: Notification.Name,
        _ then: @escaping @MainActor (SightController) -> Void
    ) {
        let token = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { if let self { then(self) } }
        }
        watching.append((center, token))
    }

    // MARK: Asked for

    struct Asked: Decodable { var itemIds: [String] }

    func register(on bridge: ShellBridge) {
        bridge.register("shell.keepInSight") { [weak self] payload in
            let ids = try HostInput.itemIDs(ShellPayload.decode(Asked.self, payload).itemIds)
            guard let self else { throw BridgeError.unavailable("Squurl is quitting") }
            return ShellPayload.encode(try await keep(ids).answer)
        }
    }

    package enum Kept: Equatable {
        /// So many of them are in sight now.
        case kept(Int)
        /// None was opened: there would be more than five, with so many in sight already.
        case tooMany(already: Int)

        var answer: [String: Int] {
            switch self {
            case .kept(let count): ["kept": count]
            case .tooMany(let already): ["most": SightLayout.most, "already": already]
            }
        }
    }

    /// Opens a window for each of these that has none, and brings those that have one to the front. All
    /// of them or none.
    package func keep(_ asked: [String]) async throws -> Kept {
        guard !over else { throw BridgeError.unavailable("Squurl is quitting") }
        var ids: [String] = []
        for id in asked where !ids.contains(id) { ids.append(id) }
        let new = ids.filter { sights[$0] == nil && !coming.contains($0) }
        let already = sights.all.count + coming.count
        guard new.count + already <= SightLayout.most else { return .tooMany(already: already) }
        for id in ids where sights[id] != nil {
            // Asked for by the person who can perhaps not get at it.
            act(.takeClicks, on: id)
            windows[id]?.comeForward()
        }
        guard !new.isEmpty else { return .kept(ids.count) }

        coming.formUnion(new)
        let mine = round
        defer { if mine == round { coming.subtract(new) } }
        let library = library ?? listen()
        library.onAnswer = onAnswer
        do {
            let items = try await library.pictures(new)
            for id in new {
                guard let item = items.first(where: { $0.id.rawValue == id }),
                    let picture = await SightPicture.of(item, from: resolver)
                else { continue }
                // Everything can have gone while it was read.
                guard mine == round else { break }
                show(item, picture)
            }
            // What became of them meanwhile was told before there was a window to close.
            if mine == round { await look(at: Set(new)) }
        } catch {
            if mine == round { endWhenEmpty(leaving: new) }
            throw error
        }
        guard mine == round else { throw BridgeError.unavailable("the library went away") }
        let shown = ids.count { sights[$0] != nil }
        endWhenEmpty(leaving: new)
        guard shown > 0 else { throw BridgeError.unavailable("there is no picture to show") }
        return .kept(shown)
    }

    private func show(_ item: API.Item, _ picture: SightPicture) {
        let id = item.id.rawValue
        coming.remove(id)
        let pointer = stage.pointer
        let rooms = stage.rooms
        guard
            let room = SightLayout.room(
                of: CGRect(origin: pointer, size: CGSize(width: 1, height: 1)), among: rooms)
        else { return }
        let sight = sights.open(
            id, name: Self.name(item), picture: picture.size, pointer: pointer, in: room)
        let window = stage.window(sight, picture) { [weak self] in self?.act($0, on: id) }
        windows[id] = window
        window.move(mayMove())
        counted()
    }

    static func name(_ item: API.Item) -> String {
        let title = (item.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !title.isEmpty { return title }
        return item.kind == .video ? "Video" : item.kind == .gif ? "GIF" : "Image"
    }

    // MARK: What is done to them

    package func act(_ act: SightAct, on id: String) {
        guard sights[id] != nil else { return }
        guard let sight = sights.apply(act, to: id, rooms: stage.rooms) else { return gone(id) }
        windows[id]?.update(sight)
    }

    private func gone(_ id: String) {
        sights.remove(id)
        windows.removeValue(forKey: id)?.close()
        counted()
        endWhenEmpty()
    }

    /// Whole, in front, on a screen, and taking clicks: nobody has to look for one.
    package func bringBack() {
        sights.bringBack(rooms: stage.rooms)
        for sight in sights.all {
            windows[sight.id]?.update(sight)
            windows[sight.id]?.comeForward()
        }
    }

    package func closeAll() {
        round += 1
        coming = []
        for sight in sights.all { gone(sight.id) }
        endWhenEmpty()
    }

    /// Squurl quits: they go, and none comes any more.
    func tearDown() {
        over = true
        closeAll()
        for (center, token) in watching { center.removeObserver(token) }
        watching = []
    }

    private func setMotion() { for window in windows.values { window.move(mayMove()) } }

    // MARK: The library

    private func listen() -> SightLibrary {
        let new = SightLibrary(open: open)
        library = new
        new.hear { [weak self] items in
            guard let self else { return }
            Task { await self.look(at: items) }
        }
        return new
    }

    /// Closes those of `items` (nil: of all) that were hidden, moved to the Trash or deleted.
    private func look(at items: Set<String>?) async {
        let ids = sights.all.map(\.id).filter { items?.contains($0) ?? true }
        guard !ids.isEmpty, let library, let left = try? await library.pictures(ids) else { return }
        for id in ids where !left.contains(where: { $0.id.rawValue == id }) {
            if sights[id] != nil { gone(id) }
        }
    }

    private func endWhenEmpty(leaving done: [String] = []) {
        coming.subtract(done)
        guard sights.all.isEmpty, coming.isEmpty else { return }
        library?.end()
        library = nil
    }
}
