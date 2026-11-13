import Foundation
import GRDB
import SquurlModels

/// Where an item is in ingest.
public enum IngestState: String, Sendable, Hashable {
    /// Added; thumbnails and colours not made yet.
    case pending
    /// The first thumbnail exists.
    case ready
    /// Stored as is; there is nothing to preview (an archive, a text file).
    case noPreview = "no_preview"
    /// The file could not be read or decoded. It is kept; the interface shows a plain tile.
    case failed
}

/// What ingest needs to know about an item to work on it.
public struct IngestTarget: Sendable, Hashable {
    public var id: ItemID
    public var kind: ItemKind
    /// The stored original, nil for items without a file.
    public var originalURL: URL?
    public var fileExtension: String?
    public var state: IngestState
}

/// Facts read from the file itself.
public struct MediaFacts: Sendable, Hashable {
    public var kind: ItemKind?
    public var mime: String?
    public var byteSize: Int64?
    public var width: Int
    public var height: Int
    public var duration: Double?

    public init(
        kind: ItemKind? = nil, mime: String?, byteSize: Int64?, width: Int, height: Int,
        duration: Double?
    ) {
        self.kind = kind
        self.mime = mime
        self.byteSize = byteSize
        self.width = width
        self.height = height
        self.duration = duration
    }
}

/// One palette entry: sRGB hex plus CIE LAB (D65), with the share of the image it covers.
public struct PaletteColor: Sendable, Hashable {
    public var hex: String
    public var l: Double
    public var a: Double
    public var b: Double
    public var weight: Double

    public init(hex: String, l: Double, a: Double, b: Double, weight: Double) {
        self.hex = hex
        self.l = l
        self.a = a
        self.b = b
        self.weight = weight
    }
}

extension LibraryStore {
    /// The item as ingest sees it, or nil if it no longer exists.
    public func ingestTarget(_ id: ItemID) async throws -> IngestTarget? {
        let package = self.package
        return try await pool.read { db in
            guard
                let row = try Row.fetchOne(
                    db,
                    sql: "SELECT kind, original_path, ext, ingest_state FROM items WHERE id = ?",
                    arguments: [id.rawValue])
            else { return nil }
            return IngestTarget(
                id: id, kind: ItemKind(rawValue: row["kind"]) ?? .file,
                originalURL: Self.insidePackage(row["original_path"], package),
                fileExtension: row["ext"],
                state: IngestState(rawValue: row["ingest_state"]) ?? .pending)
        }
    }

    /// The original file of an item, only if it exists and lies inside the library package.
    public func originalFileURL(for id: ItemID) async throws -> URL? {
        guard let url = try await ingestTarget(id)?.originalURL,
            FileManager.default.fileExists(atPath: url.path)
        else { return nil }
        return url
    }

    /// Resolves a stored relative path, refusing anything that leaves the package (a tampered
    /// database row, a symlink out).
    static func insidePackage(_ relative: String?, _ package: LibraryPackage) -> URL? {
        guard let relative, !relative.isEmpty, !relative.hasPrefix("/") else { return nil }
        let url = package.url(forRelativePath: relative)
        let root = package.root.resolvingSymlinksInPath().path + "/"
        let resolved = url.resolvingSymlinksInPath().path
        return resolved.hasPrefix(root) ? url : nil
    }

    /// Records what the file turned out to be. Goes through the write path (so it is in the
    /// change feed) but leaves `updated_at` alone: it is not a user edit.
    public func recordMediaFacts(
        _ id: ItemID, _ facts: MediaFacts, state: IngestState? = nil
    ) async throws {
        try await write("ingest.probe", nil) { tx in
            var set: SQLRow = [
                "width": .int(Int64(facts.width)), "height": .int(Int64(facts.height)),
                "mime": .of(facts.mime), "byte_size": .of(facts.byteSize),
                "duration": .of(facts.duration),
            ]
            if let kind = facts.kind { set["kind"] = .text(kind.rawValue) }
            if let state { set["ingest_state"] = .text(state.rawValue) }
            try tx.update("items", key: ["id": .text(id.rawValue)], set: set)
        }
    }

    public func setIngestState(_ id: ItemID, _ state: IngestState) async throws {
        try await write("ingest.state", nil) { tx in
            try tx.update(
                "items", key: ["id": .text(id.rawValue)],
                set: ["ingest_state": .text(state.rawValue)])
        }
    }

    /// Stores the placeholder colour and the palette (replacing any earlier one) and marks the
    /// item ready.
    public func recordAppearance(
        _ id: ItemID, placeholder: UInt32, palette: [PaletteColor]
    ) async throws {
        let colors = Array(palette.prefix(8))
        try await write("ingest.appearance", nil) { tx in
            let itemKey: SQLRow = ["id": .text(id.rawValue)]
            try tx.update(
                "items", key: itemKey,
                set: [
                    "placeholder": .int(Int64(placeholder)),
                    "ingest_state": .text(IngestState.ready.rawValue),
                ])
            for (index, color) in colors.enumerated() {
                let key: SQLRow = ["item_id": .text(id.rawValue), "idx": .int(Int64(index))]
                let values: SQLRow = [
                    "hex": .text(color.hex), "l": .real(color.l), "a": .real(color.a),
                    "b": .real(color.b), "weight": .real(color.weight),
                ]
                if try tx.fetchRow("item_colors", key: key) != nil {
                    try tx.update("item_colors", key: key, set: values)
                } else {
                    try tx.insert("item_colors", key.merging(values) { $1 })
                }
            }
            for index in colors.count..<8 {
                try tx.delete(
                    "item_colors",
                    key: ["item_id": .text(id.rawValue), "idx": .int(Int64(index))])
            }
        }
    }

    /// The stored palette, strongest first.
    public func palette(of id: ItemID) async throws -> [PaletteColor] {
        try await pool.read { db in
            try Row.fetchAll(
                db,
                sql: "SELECT hex, l, a, b, weight FROM item_colors WHERE item_id = ? ORDER BY idx",
                arguments: [id.rawValue]
            ).map {
                PaletteColor(
                    hex: $0["hex"], l: $0["l"], a: $0["a"], b: $0["b"], weight: $0["weight"])
            }
        }
    }

    /// Items with a file that ingest has not finished with and that have no live job (for
    /// example the app quit between adding the item and queueing its jobs).
    public func itemsAwaitingIngest(limit: Int = 500) async throws -> [ItemID] {
        try await pool.read { db in
            try String.fetchAll(
                db,
                sql: """
                    SELECT id FROM items
                    WHERE ingest_state = 'pending' AND original_path IS NOT NULL
                      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.item_id = items.id
                                      AND j.kind LIKE 'ingest.%')
                    ORDER BY rid LIMIT ?
                    """, arguments: [limit]
            ).map(ItemID.init(unchecked:))
        }
    }

    /// Item ids that have a file, for regenerating derived data library-wide.
    public func itemIDsWithFiles(after: ItemID? = nil, limit: Int = 1000) async throws -> [ItemID] {
        try await pool.read { db in
            try String.fetchAll(
                db,
                sql: """
                    SELECT id FROM items WHERE original_path IS NOT NULL AND id > ?
                    ORDER BY id LIMIT ?
                    """, arguments: [after?.rawValue ?? "", limit]
            ).map(ItemID.init(unchecked:))
        }
    }
}
