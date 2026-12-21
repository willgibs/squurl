import Foundation
import SquurlModels

/// Why `resources/read` failed.
enum ResourceFailure: Error, Sendable {
    /// No such record: `-32602` with `data: { uri }`, or `-32002` in the legacy era.
    case notFound
    /// The app is closed, the agent is not allowed, the core failed: `-32603` with the tool
    /// error's sentence and `data: { code }`.
    case failed(ToolError)

    func response(id: JSON, uri: String, modern: Bool) -> JSON {
        switch self {
        case .notFound:
            MCPServer.error(
                id: id, code: modern ? -32602 : -32002, "Resource not found",
                data: ["uri": .string(uri)])
        case .failed(let error):
            MCPServer.error(
                id: id, code: -32603, error.sentence, data: ["code": .string(error.code)])
        }
    }
}

extension MCPServer {
    func readResource(_ uri: String) async -> Result<[JSON], ResourceFailure> {
        let parts =
            uri.hasPrefix("squurl://")
            ? uri.dropFirst("squurl://".count).split(
                separator: "/", omittingEmptySubsequences: false
            ).map(String.init) : []
        do {
            switch parts.count {
            case 1 where parts[0] == "library":
                let context = try await connect(scope: .read)
                let info = try await ReadTools.libraryInfo.run(context, Arguments(json: [:]))
                return .success([Self.jsonContent(uri, info.structured)])
            case 2 where parts[0] == "items":
                guard let id = ItemID(parts[1]) else { return .failure(.notFound) }
                let context = try await connect(scope: .read)
                let result = try await context.call("items.get", ["ids": [.string(id.rawValue)]])
                guard let item = result["items"]?.array?.first else { return .failure(.notFound) }
                return .success([Self.jsonContent(uri, ItemRecords.named(item))])
            case 3 where parts[0] == "items" && parts[2] == "thumbnail":
                guard let id = ItemID(parts[1]) else { return .failure(.notFound) }
                let context = try await connect(scope: .read)
                let result = try await context.call(
                    "items.media",
                    ImageTools.mediaParams([.string(id.rawValue)], variant: "thumbnail"))
                if result["pending"]?.array?.isEmpty == false {
                    return .failure(
                        .failed(
                            ToolError(
                                sentence:
                                    "The thumbnail is still being prepared; try again shortly.",
                                code: "PENDING", message: "", retryable: true)))
                }
                guard let entry = result["media"]?.array?.first else { return .failure(.notFound) }
                let shown = await ImageTools.show(entry, variant: "thumbnail", context)
                guard let block = shown.block else { return .failure(.notFound) }
                return .success([
                    [
                        "uri": .string(uri), "mimeType": .string(block.mimeType),
                        "blob": .string(block.base64),
                    ]
                ])
            case 2 where parts[0] == "collections":
                guard let id = CollectionID(parts[1]) else { return .failure(.notFound) }
                let context = try await connect(scope: .read)
                let all = try await context.call("collections.list")["collections"]?.array ?? []
                guard let collection = all.first(where: { $0["id"]?.string == id.rawValue }) else {
                    return .failure(.notFound)
                }
                let page = try await context.call(
                    "items.query",
                    [
                        "filter": ["collectionIds": [.string(id.rawValue)], "scope": "all"],
                        "limit": 200,
                    ])
                let ids = (page["rows"]?.array ?? []).compactMap { $0.array?.first }
                return .success([
                    Self.jsonContent(uri, ["collection": collection, "itemIds": .array(ids)])
                ])
            default:
                return .failure(.notFound)
            }
        } catch let error as ToolError {
            return .failure(error.code == "NOT_FOUND" ? .notFound : .failed(error))
        } catch {
            return .failure(
                .failed(
                    ToolError(
                        sentence: ToolError.Sentence.internalError, code: "INTERNAL", message: "")))
        }
    }

    /// JSON text whose `<`, `>` and `&` are escaped, so it stays valid JSON and no saved string
    /// can open or close a tag around it.
    static func jsonContent(_ uri: String, _ value: JSON) -> JSON {
        [
            "uri": .string(uri), "mimeType": "application/json",
            "text": .string(value.serialized(forData: true)),
        ]
    }
}
