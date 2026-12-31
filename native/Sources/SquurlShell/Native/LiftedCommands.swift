import AppKit
import SquurlCore
import SquurlModels

/// Has the core take the things out of a picture and says where the file is; the file is then the
/// caller's (`Core.cutoutForApp`).
public typealias LiftedMaker =
    @Sendable (API.ItemsCutoutParams) async throws -> (made: API.ItemsCutoutResult, file: URL)

extension ShellPayload {
    /// Things of a picture on a clear ground, as the page asks for them (BRIDGE.md, "What is lifted
    /// out of a picture").
    struct Lifted: OutgoingFileWanted {
        struct Point: Decodable, Equatable {
            var x: Double
            var y: Double
        }
        typealias Drawn = API.ItemsCutoutResult
        static let ending = "png"
        static let unnamed = "Picture"
        var id: String
        /// A point on each of the things; without any, all of them.
        var at: [Point]?
        /// What the file is called, without its extension.
        var name: String
        /// Another one whenever the picture itself changed.
        var version: String

        func params() throws -> API.ItemsCutoutParams {
            guard let id = ItemID(id),
                at.map({ (1...API.Limits.subjectsMax).contains($0.count) }) ?? true,
                (at ?? []).allSatisfy({ (0...1).contains($0.x) && (0...1).contains($0.y) })
            else { throw BridgeError.badRequest("not the things of a picture") }
            return API.ItemsCutoutParams(
                id: id, at: at?.map { API.PicturePoint(x: $0.x, y: $0.y) })
        }
    }

    struct LiftedDrag: Decodable {
        var lifted: Lifted
        var grab: DragOut.Grab?
    }
}

typealias LiftedDesk = OutgoingDesk<ShellPayload.Lifted>

extension NativeCommands {
    func registerLifted(on bridge: ShellBridge) {
        bridge.register("shell.readyLifted") { [weak self] in
            try await self?.readyLifted($0) ?? "null"
        }
        bridge.register("shell.copyLifted") { [weak self] in
            try await self?.copyLifted($0) ?? "null"
        }
        bridge.register("shell.dragLifted") { [weak self] in
            try await self?.dragLifted($0) ?? "null"
        }
    }

    // MARK: shell.readyLifted

    /// Makes the file now, for whatever comes next; `null` lets go of it.
    func readyLifted(_ payload: String) async throws -> String {
        guard let wanted = try ShellPayload.decode(ShellPayload.Lifted?.self, payload) else {
            lifted.clear()
            return "null"
        }
        let made = try await lifted.file(wanted, keep: false)
        return ShellPayload.encode(["width": made.drawn.width, "height": made.drawn.height])
    }

    // MARK: shell.copyLifted

    /// The file and its data on the general pasteboard, as `shell.copyPicture` does it.
    func copyLifted(_ payload: String) async throws -> String {
        let wanted = try ShellPayload.decode(ShellPayload.Lifted.self, payload)
        let made = try await lifted.file(wanted, keep: true)
        guard effects.copy(files: [made.file]) else {
            throw BridgeError.failed("nothing was copied")
        }
        return ShellPayload.encode(["copied": true])
    }

    // MARK: shell.dragLifted

    /// Lets the things be dragged out, from the press the page took them with; `none` when the button
    /// came up before the file was made.
    func dragLifted(_ payload: String) async throws -> String {
        let request = try ShellPayload.decode(ShellPayload.LiftedDrag.self, payload)
        return try await dragOut {
            let made = try await lifted.file(request.lifted, keep: true)
            return Dragged(
                writers: { [made.file as NSURL] },
                pieces: [
                    DragPicture.Piece(thumbnail: Self.small(made.file), standsFree: true)
                ],
                count: 1, grab: request.grab)
        }
    }
}
