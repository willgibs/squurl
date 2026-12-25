import ArgumentParser
import Foundation
import SquurlModels
import SquurlStore

/// `squurl bring-in`: counts what folders or a collection file hold and, with `--yes`, brings them in. It
/// asks nothing on the terminal, as no subcommand does.
struct BringIn: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        commandName: "bring-in",
        abstract:
            "Count the pictures in whole folders, or in a collection saved as one file, and, with --yes, bring them in.",
        discussion:
            "The folders become collections. Their files are copied, and nothing in the folders changes. Without --yes it only says what they hold. A library of the app Eagle comes in the same way, by itself, with the folders, tags, notes and addresses its items have there. So does a collection saved as one file (.squurl), which becomes a collection. When there is one of its name, --collection says which to join, or --as-new makes another."
    )

    @Argument(
        help: "Folders, and files beside them; or one Eagle library, or one collection file.")
    var paths: [String]

    @Option(name: .long, help: "The collection they go into, by name or id.")
    var collection: String?

    @Flag(name: .long, help: "Bring them in.")
    var yes = false

    @Flag(name: .long, help: "Keep the stars of an Eagle library as tags, such as \"5 stars\".")
    var starsAsTags = false

    @Flag(
        name: .long, help: "Make a collection of its own of a collection file, whatever its name.")
    var asNew = false

    @OptionGroup var global: GlobalOptions

    func validate() throws {
        if asNew, collection != nil {
            throw ValidationError("Give --collection or --as-new, not both.")
        }
    }

    func run() async throws {
        var request = CLI.BringInRequest(
            paths: paths, collection: collection, starts: yes, starsAsTags: starsAsTags)
        request.asNew = asNew
        throw ExitCode(await global.cli().bringIn(request))
    }
}

extension CLI {
    struct BringInRequest: Sendable {
        var paths: [String]
        var collection: String?
        var starts = false
        var starsAsTags = false
        var asNew = false
        /// Relative paths are made absolute against this folder.
        var folder = FileManager.default.currentDirectoryPath
    }

    func bringIn(_ request: BringInRequest) async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            _ = try await connect()
            let paths = request.paths.map { $0.hasPrefix("/") ? $0 : request.folder + "/" + $0 }
            var params: [String: Any] = ["paths": paths]
            // Folders go into a collection from the start; a collection file is asked about once it is
            // open.
            let isFile = paths.contains(where: Self.isCollectionFile)
            var into: String?
            if let wanted = request.collection {
                into = try await collectionID(wanted)
                if !isFile { params["into"] = into }
            }
            var move = Self.move(try await call("moves.look", params))
            guard let id = move["id"] as? String else { return 1 }
            move = try await follow(id, move, while: "looking")
            guard request.starts, move["blocked"] == nil else {
                if output.json {
                    printJSON(["move": move])
                } else {
                    Self.counted(move, keepsStars: request.starsAsTags).forEach(say)
                }
                // Nothing was brought in: the count is put away, as nobody is to start it later.
                _ = try await call("moves.stop", ["id": id])
                return move["blocked"] == nil || !request.starts ? 0 : 7
            }
            if !output.json { Self.counted(move, keepsStars: request.starsAsTags).forEach(say) }
            var start: [String: Any] = ["id": id]
            if request.starsAsTags { start["starsAsTags"] = true }
            if isFile, let into { start["into"] = into }
            if request.asNew { start["asNew"] = true }
            do throws(Failure) {
                move = Self.move(try await call("moves.start", start))
            } catch {
                // Nobody is to start it later, and what came out of a file takes room.
                _ = try? await call("moves.stop", ["id": id])
                throw error
            }
            move = try await follow(id, move, while: "moving")
            if output.json { printJSON(["move": move]) } else { say(Self.ended(move)) }
            guard move["end"] as? String == "done" else { return 1 }
            return Self.count(move, "progress", "failed") > 0 ? 11 : 0
        }
    }

    /// Whether a path is that of a collection saved as one file, as the core sees it.
    private static func isCollectionFile(_ path: String) -> Bool {
        var info = stat()
        guard stat(path, &info) == 0 else {
            return CollectionFile.isOne(name: path, head: Data())
        }
        guard info.st_mode & S_IFMT == S_IFREG,
            let file = try? FileHandle(forReadingFrom: URL(filePath: path))
        else { return false }
        defer { try? file.close() }
        return CollectionFile.isOne(name: path, head: CollectionFile.head(of: file.fileDescriptor))
    }

    private static func move(_ result: [String: Any]) -> [String: Any] {
        result["move"] as? [String: Any] ?? [:]
    }

    /// Asks how far it is until it is in another state. It goes on in the app when this ends.
    private func follow(_ id: String, _ first: [String: Any], while state: String)
        async throws(Failure) -> [String: Any]
    {
        var move = first
        while move["state"] as? String == state {
            try? await Task.sleep(for: .milliseconds(250))
            let moves = try await call("moves.list")["moves"] as? [[String: Any]] ?? []
            guard let now = moves.first(where: { $0["id"] as? String == id }) else { break }
            move = now
        }
        return move
    }

    /// What `history.undo` of a batch answers, once the move it takes back has come to its end. A large
    /// move can take longer than a request is waited for; it goes on all the same, and `moves.list`
    /// says how far it is. Nil when no move is being taken back with that batch.
    func takenBack(_ batch: String) async throws(Failure) -> [String: Any]? {
        let moves = try await call("moves.list")["moves"] as? [[String: Any]] ?? []
        guard
            let move = moves.first(where: {
                $0["batchId"] as? String == batch
                    && ($0["state"] as? String == "taking_back"
                        || $0["end"] as? String == "taken_back")
            }), let id = move["id"] as? String
        else { return nil }
        _ = try await follow(id, move, while: "taking_back")
        var (undone, undos): ([String], [String]) = ([], [])
        var params: [String: Any] = ["batchId": batch, "limit": 500, "changes": true]
        while true {
            let page = try await call("history.list", params)
            let activities = page["activities"] as? [[String: Any]] ?? []
            for activity in activities {
                guard let id = activity["id"] as? String, let undo = activity["undoneBy"] as? String
                else { continue }
                undone.append(id)
                undos.append(undo)
            }
            guard page["hasMore"] as? Bool == true, let last = activities.last?["id"] else { break }
            params["before"] = last
        }
        return ["undone": undone, "activityIds": undos]
    }

    private static func count(_ move: [String: Any], _ part: String, _ name: String) -> Int {
        ((move[part] as? [String: Any])?[name] as? NSNumber)?.intValue ?? 0
    }

    /// The count, then what is left out, a line each.
    static func counted(_ move: [String: Any], keepsStars: Bool = false) -> [String] {
        let found = [
            (count(move, "found", "images"), "picture", "pictures"),
            (count(move, "found", "videos"), "video", "videos"),
            (count(move, "found", "pdfs"), "PDF", "PDFs"),
            (count(move, "found", "links"), "link", "links"),
            (count(move, "found", "notes"), "note", "notes"),
        ].filter { $0.0 > 0 }.map { "\($0.0) \($0.0 == 1 ? $0.1 : $0.2)" }
        let folders = count(move, "found", "folders")
        let file = move["collection"] as? [String: Any]
        let place = file == nil ? ("folder", "folders") : ("collection", "collections")
        let tagged = count(move, "found", "tagged")
        let noted = count(move, "found", "noted")
        let size = ByteCountFormatter.string(
            fromByteCount: Int64(count(move, "found", "bytes")), countStyle: .file)
        var lines = [
            found.isEmpty
                ? "No pictures, videos or PDFs."
                : "\(found.joined(separator: ", ")) in \(folders) \(folders == 1 ? place.0 : place.1), \(size)."
        ]
        if file != nil, let name = (move["names"] as? [String])?.first {
            lines[0] = "\(Terminal.clean(name)): \(lines[0])"
        }
        if tagged + noted > 0 { lines.append("\(tagged) with tags, \(noted) with a note.") }
        if let file { lines += against(file) }
        let out = [
            (count(move, "leftOut", "other"), "other file", "other files"),
            (count(move, "leftOut", "cloud"), "file only in iCloud", "files only in iCloud"),
            (
                count(move, "leftOut", "cloudFolders"), "folder only in iCloud",
                "folders only in iCloud"
            ),
            (count(move, "leftOut", "links"), "link", "links"),
            (count(move, "leftOut", "packages"), "package", "packages"),
            (
                count(move, "leftOut", "unreadable"), "that could not be read",
                "that could not be read"
            ),
            (count(move, "leftOut", "trashed"), "in Eagle’s trash", "in Eagle’s trash"),
            (count(move, "leftOut", "locked"), "in a locked folder", "in locked folders"),
        ].filter { $0.0 > 0 }.map { "\($0.0) \($0.0 == 1 ? $0.1 : $0.2)" }
        if !out.isEmpty { lines.append("Left out: \(out.joined(separator: ", ")).") }
        let stays = [
            (keepsStars ? 0 : count(move, "noPlace", "stars"), "with stars", "with stars"),
            (count(move, "noPlace", "comments"), "with comments", "with comments"),
            (count(move, "noPlace", "smartFolders"), "smart folder", "smart folders"),
        ].filter { $0.0 > 0 }.map { "\($0.0) \($0.0 == 1 ? $0.1 : $0.2)" }
        if !stays.isEmpty {
            let stars = !keepsStars && count(move, "noPlace", "stars") > 0
            lines.append(
                "Squurl has no place for: \(stays.joined(separator: ", "))."
                    + (stars ? " --stars-as-tags keeps the stars as tags." : ""))
        }
        switch move["blocked"] as? String {
        case "too_many_files"?:
            lines.append(
                "That is more than \(API.Limits.moveFilesMax) files. Bring in the folders inside it one at a time."
            )
        case "library_unreadable"?:
            return [
                "Its list of folders is damaged, or has not finished syncing. Open the library in Eagle once, then bring it in again."
            ]
        case "no_room"?:
            let bytes = {
                ByteCountFormatter.string(
                    fromByteCount: Int64(count(move, "room", $0)), countStyle: .file)
            }
            lines.append(
                "There is not enough room: this needs \(bytes("needed")), and \(bytes("free")) is free."
            )
        default: break
        }
        return lines
    }

    /// What the library has of a collection file, and what is called as it is.
    private static func against(_ file: [String: Any]) -> [String] {
        var lines: [String] = []
        let (there, trashed) = (count(file, "already", "items"), count(file, "already", "trashed"))
        if there > 0 {
            lines.append(
                "\(there) in the library already"
                    + (trashed > 0 ? ", \(trashed) in the Trash." : "."))
        }
        for same in file["sameName"] as? [[String: Any]] ?? [] {
            let (id, items, shared) = (
                same["id"] as? String ?? "", (same["items"] as? NSNumber)?.intValue ?? 0,
                (same["shared"] as? NSNumber)?.intValue ?? 0
            )
            lines.append(
                "There is a collection of this name, \(id), with \(items) \(items == 1 ? "item" : "items"), \(shared) of these among them. --collection \(id) joins it, --as-new makes another."
            )
        }
        return lines
    }

    static func ended(_ move: [String: Any]) -> String {
        let restored = count(move, "progress", "restored")
        let back = restored > 0 ? ", \(restored) of them from the Trash" : ""
        let isFile = move["from"] as? String == "collection"
        let parts = ["added", "there", "failed"].map { count(move, "progress", $0) }
        let why =
            switch move["end"] as? String {
            case "stopped"?: " (stopped)"
            case "no_room"?: " (the disk is full)"
            case "folder_gone"?: isFile ? " (the file went away)" : " (the folder went away)"
            case "failed"?: " (the library could not be written to)"
            case "taken_back"?: " (taken back)"
            default: move["state"] as? String == "taking_back" ? " (being taken back)" : ""
            }
        return "added \(parts[0]), already there \(parts[1])\(back), failed \(parts[2])\(why)"
    }
}
