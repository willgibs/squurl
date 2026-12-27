import AppKit
import OSLog
import SquurlStore

/// Files given to the app by the system: a drop on the Dock icon, Open With in Finder, `open -a`,
/// and the Services item "Add to Squurl". They reach the library as a drop on the window does:
/// the shell holds their paths and the page takes them with `shell.takeOpened` and adds them with
/// `items.add` file inputs. Nothing is added here.
///
/// Events are not replayed, so the paths are held until the page asks. `shell.filesOpened`
/// (payload `null`) says there is something to take; it never carries a path, since any page
/// script can hear it. The page also asks once when it starts; an ask that comes while the
/// library is still opening waits for it, so the start ask takes what the launch held without the
/// event, which a window that has not drawn (an off-screen copy) never delivers.
///
/// The hold waits while the library opens and ends when the page takes the files or the library
/// cannot be opened (or no library is open: the sample library). At most `FileIntake.maxFiles`
/// paths are held; paths only, never contents. Picture data from the Services item is written
/// through the paste path's temporary folder and released by `shell.releasePasted`.
///
/// A library among them is not added: the page asks whether to open it. It takes the path with
/// `shell.takeLibrary`, and `shell.libraryGiven` (payload `null`) says there is one. That does not
/// wait for the open library, which may be the one that is missing.
@MainActor
public final class OpenedFiles {
    enum State { case waiting, open, closed }

    /// One answer to `shell.takeOpened`: files, or one picture-data file with its release token.
    struct Batch {
        var paths: [URL]
        var release: String?
    }

    private(set) var state = State.waiting
    private var batches: [Batch] = []
    /// The library given last. One question at a time, so an earlier one that nobody took is dropped.
    private var library: URL?
    /// Asks from the page that came while the library was opening.
    private var asking: [CheckedContinuation<Void, Never>] = []
    private let pasted: PastedFiles
    private let log = Logger(subsystem: "com.squurl.app", category: "intake")

    /// Runs when the system gives files that are held (the app brings its window forward).
    public var onArrival: (() -> Void)?
    /// Runs when there is something for the page to take (the app emits `shell.filesOpened`).
    public var onAvailable: (() -> Void)?
    /// Runs when there is a library to ask about (the app emits `shell.libraryGiven`).
    public var onLibrary: (() -> Void)?

    public convenience init() { self.init(temporaryRoot: FileIntake.defaultTemporaryRoot()) }

    init(temporaryRoot: URL) { pasted = PastedFiles.at(temporaryRoot) }

    var heldCount: Int { batches.reduce(0) { $0 + $1.paths.count } }
    var askingCount: Int { asking.count }

    public func register(on bridge: ShellBridge) {
        bridge.register("shell.takeOpened") { [weak self] _ in
            await self?.ask() ?? FileIntake.paths([])
        }
        bridge.register("shell.takeLibrary") { [weak self] _ in
            FileIntake.folder(self?.takeLibrary())
        }
    }

    /// The library to ask about, once.
    func takeLibrary() -> URL? {
        defer { library = nil }
        return library
    }

    private static func isLibrary(_ url: URL) -> Bool {
        url.pathExtension.lowercased() == LibraryPackage.pathExtension
    }

    /// Files opened with the app. Returns whether any was held.
    @discardableResult public func receive(_ urls: [URL]) -> Bool {
        let given = urls.filter(\.isFileURL)
        if let last = given.last(where: Self.isLibrary) {
            library = last
            log.notice("a library to be opened is held")
            onArrival?()
            onLibrary?()
        }
        let files = given.filter { !Self.isLibrary($0) }
        guard !files.isEmpty else { return library != nil }
        guard state != .closed else {
            log.notice("\(files.count, privacy: .public) opened files dropped: no library is open")
            return false
        }
        let room = FileIntake.maxFiles - heldCount
        if files.count > room {
            log.notice(
                "\(files.count - max(room, 0), privacy: .public) opened files over the limit dropped"
            )
        }
        let kept = Array(files.prefix(max(room, 0)))
        guard !kept.isEmpty else { return false }
        if let last = batches.indices.last, batches[last].release == nil {
            batches[last].paths += kept
        } else {
            batches.append(Batch(paths: kept))
        }
        log.notice("\(kept.count, privacy: .public) opened files held")
        arrived()
        return true
    }

    /// Picture data sent by the Services item, kept as a paste keeps it.
    @discardableResult func receive(picture data: Data, ext: String) -> Bool {
        guard state != .closed else {
            log.notice("a picture sent to the app dropped: no library is open")
            return false
        }
        guard heldCount < FileIntake.maxFiles else {
            log.notice("a picture sent to the app dropped: over the limit")
            return false
        }
        do {
            let (file, token) = try pasted.keep(data, ext: ext)
            batches.append(Batch(paths: [file], release: token))
        } catch {
            log.error(
                "a picture sent to the app was not kept: \(LogLine.clean(error), privacy: .public)")
            return false
        }
        arrived()
        return true
    }

    private func arrived() {
        onArrival?()
        if state == .open { onAvailable?() }
    }

    /// The library is open: anything held can be taken.
    public func libraryOpened() {
        guard state != .open else { return }
        state = .open
        // A waiting ask takes the hold; the event is for a page that has not asked.
        if asking.isEmpty, !batches.isEmpty { onAvailable?() }
        answerAsking()
    }

    /// The library is away: what comes now is held until it is back. Whoever asks meanwhile gets
    /// nothing, for the page begins anew with the library, and asks again.
    public func libraryWent() {
        state = .waiting
        answerAsking()
    }

    /// The library could not be opened, or none is open: nothing held is taken, nothing more is.
    public func libraryUnavailable() {
        state = .closed
        if heldCount > 0 {
            log.notice(
                "\(self.heldCount, privacy: .public) opened files dropped: no library is open")
        }
        for batch in batches { if let token = batch.release { pasted.release(token) } }
        batches.removeAll()
        answerAsking()
    }

    private func answerAsking() {
        let waiting = asking
        asking.removeAll()
        for ask in waiting { ask.resume() }
    }

    /// `shell.takeOpened`: `take()`, once the library has opened or failed to.
    func ask() async -> String {
        if state == .waiting { await withCheckedContinuation { asking.append($0) } }
        return await take()
    }

    /// `shell.takeOpened`: the next batch, once; nothing until the library is open.
    func take() async -> String {
        guard state == .open, !batches.isEmpty else { return FileIntake.paths([]) }
        let batch = batches.removeFirst()
        log.notice("\(batch.paths.count, privacy: .public) opened files given to the page")
        if !batches.isEmpty { onAvailable?() }
        return await FileIntake.answer(batch.paths, release: batch.release)
    }
}

/// The Services item "Add to Squurl" (Info.plist `NSServices`, message `addToSquurl`): files or
/// picture data, from the pasteboard the system hands over, never the general one. No text.
@MainActor
public final class SquurlServices: NSObject {
    private let opened: OpenedFiles

    public init(opened: OpenedFiles) { self.opened = opened }

    @objc public func addToSquurl(
        _ pboard: NSPasteboard, userData: String?,
        error: AutoreleasingUnsafeMutablePointer<NSString?>
    ) {
        switch PasteboardContent.read(pboard) {
        case .files(let files): opened.receive(files)
        case .picture(let data, let ext): opened.receive(picture: data, ext: ext)
        case .nothing: break
        }
    }
}
