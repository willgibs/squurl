import ArgumentParser
import Foundation
import SquurlModels

/// `squurl save-collection`: a collection as one file, to send to somebody.
struct SaveCollection: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        commandName: "save-collection",
        abstract: "Save a collection as one file that another Squurl opens.",
        discussion:
            "The file has the collection’s pictures, videos, PDFs, links and notes, with their titles, sources and tags. Notes on items, details, descriptions and the places where pictures were taken stay out unless you ask for them. Hidden items always do. What else is written in the files themselves goes along, such as the day and the camera."
    )

    @Argument(help: "The collection, by name or id.")
    var collection: String

    @Argument(help: "Where the file goes. Its name ends in .squurl.")
    var file: String

    @Flag(name: .long, help: "Include the notes on its items.")
    var notes = false

    @Flag(name: .long, help: "Include the details of its pictures.")
    var details = false

    @Flag(name: .long, help: "Include what its pictures show, and who wrote that.")
    var descriptions = false

    @Flag(name: .long, help: "Leave in its pictures and videos where they were taken.")
    var places = false

    @Flag(name: .long, help: "Write over a file that is there.")
    var replace = false

    @OptionGroup var global: GlobalOptions

    func run() async throws {
        let request = CLI.SaveRequest(
            collection: collection, path: file, notes: notes, details: details,
            descriptions: descriptions, places: places, replace: replace)
        throw ExitCode(await global.cli().save(request))
    }
}

extension CLI {
    struct SaveRequest: Sendable {
        var collection: String
        var path: String
        var notes = false
        var details = false
        var descriptions = false
        var places = false
        var replace = false
        /// A relative path is made absolute against this folder.
        var folder = FileManager.default.currentDirectoryPath
    }

    func save(_ request: SaveRequest) async -> Int32 {
        await run { () throws(Failure) -> Int32 in
            _ = try await connect()
            let path = request.path
            var params: [String: Any] = [
                "id": try await collectionID(request.collection),
                "path": path.hasPrefix("/") ? path : request.folder + "/" + path,
            ]
            for (name, isOn) in [
                ("notes", request.notes), ("details", request.details),
                ("descriptions", request.descriptions), ("places", request.places),
                ("replace", request.replace),
            ] where isOn { params[name] = true }
            let result = try await call("collections.saveFile", params)
            if output.json { printJSON(result) } else { Self.saved(result).forEach(say) }
            return 0
        }
    }

    static func saved(_ result: [String: Any]) -> [String] {
        func number(_ value: Any?) -> Int { (value as? NSNumber)?.intValue ?? 0 }
        let items = number(result["items"])
        let size = ByteCountFormatter.string(
            fromByteCount: Int64(number(result["byteSize"])), countStyle: .file)
        let left = result["leftOut"] as? [String: Any] ?? [:]
        let out = [
            (number(left["hidden"]), "hidden", "hidden"),
            (number(left["missing"]), "without its file", "without their files"),
            (number(left["otherKinds"]), "other file", "other files"),
            (
                number(left["places"]), "that says where it was taken",
                "that say where they were taken"
            ),
        ].filter { $0.0 > 0 }.map { "\($0.0) \($0.0 == 1 ? $0.1 : $0.2)" }
        let unchecked = number(result["unchecked"])
        return ["saved \(items) \(items == 1 ? "item" : "items"), \(size)"]
            + (out.isEmpty ? [] : ["Left out: \(out.joined(separator: ", "))."])
            + (unchecked == 0
                ? []
                : [
                    "\(unchecked) \(unchecked == 1 ? "video" : "videos") could not be checked for the place where it was taken."
                ])
    }
}
