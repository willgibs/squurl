import AppKit
import SquurlModels

extension ShellPayload {
    /// The file of a collection the page asks for (BRIDGE.md, "A collection as one file").
    struct CollectionFile: OutgoingFileWanted {
        typealias Drawn = API.CollectionsSaveFileResult
        static let ending = "squurl"
        static let unnamed = "Collection"
        var id: String
        /// What the file is called, without its extension.
        var name: String
        var notes: Bool
        var details: Bool
        var descriptions: Bool
        var places: Bool
        /// Another one for every change of the collection: a file made for an earlier one is not used.
        var version: String

        func params() throws -> CollectionFile {
            guard CollectionID(id) != nil else { throw BridgeError.badRequest("not a collection") }
            return self
        }

        /// Has the core write it to `path`. What the core refuses is thrown as `refused`, with the
        /// reason as its message.
        func write(to path: String, replace: Bool, by core: BridgeCommandHandler) async throws
            -> API.CollectionsSaveFileResult
        {
            guard let id = CollectionID(id) else {
                throw BridgeError.badRequest("not a collection")
            }
            let request = API.RequestEnvelope(
                v: 1, id: "shell-collection-file", command: "collections.saveFile",
                params: API.CollectionsSaveFileParams(
                    id: id, path: path, notes: notes, details: details,
                    descriptions: descriptions, places: places, replace: replace))
            let sent = String(decoding: try APICoders.encoder().encode(request), as: UTF8.self)
            let reply = Data(try await core(CoreConnection.requestCommand, sent).utf8)
            switch try APICoders.decoder().decode(
                API.ResponseEnvelope<API.CollectionsSaveFileResult>.self, from: reply)
            {
            case .ok(let answer): return answer.result
            case .error(let refusal):
                if case .string(let reason)? = refusal.error.details?["reason"] {
                    throw BridgeError(code: Self.refused, message: reason)
                }
                throw BridgeError.failed(refusal.error.message)
            }
        }

        /// The same as a file of this process's own, whose place the caller moves it from.
        func made(by core: BridgeCommandHandler) async throws -> (drawn: Drawn, file: URL) {
            let file = FileManager.default.temporaryDirectory
                .appending(path: "\(UUID().uuidString).\(Self.ending)")
            return (try await write(to: file.path, replace: false, by: core), file)
        }

        static let refused = "refused"
    }

    struct CollectionFileDrag: Decodable {
        var file: CollectionFile
        var grab: DragOut.Grab?
    }

    struct CollectionFileShare: Decodable {
        var file: CollectionFile
        var x: Double
        var y: Double
    }

    /// What became of it, for the page's own words.
    struct CollectionFileAnswer: Encodable {
        /// It was saved, dropped somewhere, or handed to the share picker.
        var done = false
        /// Why the core made none (`collections.saveFile`).
        var refused: String?
        var file: API.CollectionsSaveFileResult?

        func text() throws -> String {
            var answer = self
            // Where it lies is nothing to the page.
            answer.file?.path = "/"
            return String(decoding: try APICoders.encoder().encode(answer), as: UTF8.self)
        }
    }
}

typealias CollectionFileDesk = OutgoingDesk<ShellPayload.CollectionFile>

/// A collection on its way out of the app as one file: saved where the person says, dragged, or shared.
extension NativeCommands {
    private typealias Answer = ShellPayload.CollectionFileAnswer

    func registerCollectionFile(on bridge: ShellBridge) {
        bridge.register("shell.readyCollectionFile") { [weak self] in
            try await self?.readyCollectionFile($0) ?? "null"
        }
        bridge.register("shell.saveCollectionFile") { [weak self] in
            try await self?.saveCollectionFile($0) ?? "null"
        }
        bridge.register("shell.shareCollectionFile") { [weak self] in
            try await self?.shareCollectionFile($0) ?? "null"
        }
        bridge.register("shell.dragCollectionFile") { [weak self] in
            try await self?.dragCollectionFile($0) ?? "null"
        }
    }

    /// `body`'s answer, or why the core made no file.
    private func answer(_ body: () async throws -> Answer) async throws -> String {
        do { return try await body().text() } catch let error as BridgeError
            where error.code == ShellPayload.CollectionFile.refused
        {
            return try Answer(refused: error.message).text()
        }
    }

    /// Makes the file now, for a drag, which has to begin while the button is down; `null` lets go of it
    /// (the panel has closed).
    func readyCollectionFile(_ payload: String) async throws -> String {
        guard let wanted = try ShellPayload.decode(ShellPayload.CollectionFile?.self, payload)
        else {
            collectionFiles.clear()
            return "null"
        }
        return try await answer {
            Answer(file: try await collectionFiles.file(wanted, keep: false).drawn)
        }
    }

    /// Asks where, and has the core write it there: it can be gigabytes, so there is no copy on the way.
    func saveCollectionFile(_ payload: String) async throws -> String {
        let wanted = try ShellPayload.decode(ShellPayload.CollectionFile.self, payload)
        guard let core else { throw BridgeError.unavailable("no library to save from") }
        let name = CollectionFileDesk.fileName(wanted.name)
        return try await answer {
            guard let place = try await askWhere(name, boardPictureWindow) else { return Answer() }
            // The save panel has asked about a file that is there.
            let path = place.path(percentEncoded: false)
            return Answer(
                done: true, file: try await wanted.write(to: path, replace: true, by: core))
        }
    }

    /// Shows the share picker beside a point of the page, with the file.
    func shareCollectionFile(_ payload: String) async throws -> String {
        let request = try ShellPayload.decode(ShellPayload.CollectionFileShare.self, payload)
        guard request.x.isFinite, request.y.isFinite else {
            throw BridgeError.badRequest("x and y must be finite")
        }
        return try await answer {
            let made = try await collectionFiles.file(request.file, keep: true)
            let webView = try requireWebView()
            let point = webView.viewPoint(fromPage: CGPoint(x: request.x, y: request.y))
            showShareSheet(
                [made.file as NSURL], NSRect(x: point.x, y: point.y, width: 1, height: 1), webView)
            return Answer(done: true, file: made.drawn)
        }
    }

    /// Lets the file be dragged out, from the press the page took it with.
    func dragCollectionFile(_ payload: String) async throws -> String {
        let request = try ShellPayload.decode(ShellPayload.CollectionFileDrag.self, payload)
        return try await answer {
            var drawn: API.CollectionsSaveFileResult?
            let ended = try await dragOut {
                let made = try await collectionFiles.file(request.file, keep: true)
                drawn = made.drawn
                return Dragged(
                    writers: { [made.file as NSURL] },
                    pieces: [
                        DragPicture.Piece(icon: NSWorkspace.shared.icon(forFile: made.file.path))
                    ],
                    count: 1, grab: request.grab)
            }
            return Answer(done: ended.contains("copy"), file: drawn)
        }
    }
}
