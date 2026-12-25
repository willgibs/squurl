import Foundation
import SquurlModels

/// The commands an entry may carry.
public enum SpoolCommand: String, Sendable, Hashable, CaseIterable {
    case itemsAdd = "items.add"
    case syncUpsert = "sync.upsert"
}

/// Which root an entry was found in; it decides which source may write there and the limits.
public enum SpoolRootKind: Sendable, Hashable {
    /// `~/Library/Application Support/Squurl/Inbox/`, written by the native host. (The iPhone
    /// saves plain files into a folder Squurl watches, never spool entries.)
    case local

    /// The only source allowed to write in this root.
    var source: API.InboxSource { .extension }
}

/// The limits of `docs/protocols/inbox-spool.md` ("Limits").
public enum SpoolLimits {
    public static let entryJSONBytes = 1 << 20
    public static let inputs = 200
    public static let payloadFiles = 64
    /// One payload file in the local root (the envelope limit).
    public static let localPayloadBytes: Int64 = 32 << 20
    /// The largest payload sent back to the core as a `data` input: the contract caps
    /// `base64` at 28,000,000 characters, which is 21,000,000 bytes. Larger goes as a `file`.
    public static let dataInputBytes = 21_000_000
    /// The largest picture sent with a link: the contract caps its `base64` at 2,800,000
    /// characters. A link goes without a larger one.
    public static let linkPictureBytes = 2_100_000
    /// One payload file outside the local root (none is read today).
    public static let remotePayloadBytes: Int64 = 2 << 30
    public static let entryBytes: Int64 = 4 << 30
    /// Arrays and objects inside one another in `entry.json` or `failure.json`, counted by
    /// `JSONGuard` before decoding (decoding recurses once per level). Stricter than the
    /// contract's `API.Limits.maxJSONDepth` (64), so the request an entry imports as always fits.
    public static let jsonDepth = 32
    /// All of `new/` and `processing/` in the local root.
    public static let localSpoolBytes: Int64 = 2 << 30
    /// The local volume must keep this much free.
    public static let minimumFreeBytes: Int64 = 1 << 30
}

/// Why an entry could not be imported: `reason` is one of the document's reasons (or an API
/// error code), `message` is for a person.
public struct SpoolFailure: Error, Hashable, Sendable, CustomStringConvertible {
    public var reason: String
    public var message: String
    public var inputs: [API.InboxFailedInput]

    public init(_ reason: String, _ message: String, inputs: [API.InboxFailedInput] = []) {
        self.reason = reason
        self.message = message
        self.inputs = inputs
    }

    public var description: String { "\(reason): \(message)" }

    public static let badEntry = "bad_entry"
    public static let wrongRoot = "wrong_root"
    public static let notPaired = "not_paired"
    public static let tooLarge = "too_large"
    public static let inputsFailed = "inputs_failed"
    public static let newerFormat = "newer_format"

    static func bad(_ message: String) -> SpoolFailure { SpoolFailure(badEntry, message) }
}

/// Names the spool accepts. Both patterns are ASCII only and checked byte by byte, so neither
/// can express `..`, `/` or a trailing newline, and no path built from them leaves its folder.
public enum SpoolNames {
    /// `^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$`
    public static func isEntryID(_ name: String) -> Bool { check(name, rest: 7...63) }
    /// `^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$`, and not one of the entry's own files.
    public static func isPayloadName(_ name: String) -> Bool {
        check(name, rest: 0...99) && name != entryFile && name != failureFile
    }

    /// What the name of a link's picture ends in: the core tells its kind by its bytes.
    static let pictureExtension = "picture"
    static let entryFile = "entry.json"
    static let failureFile = "failure.json"

    private static func check(_ name: String, rest: ClosedRange<Int>) -> Bool {
        let bytes = Array(name.utf8)
        guard let first = bytes.first, isAlnum(first), rest.contains(bytes.count - 1) else {
            return false
        }
        return bytes.dropFirst().allSatisfy {
            isAlnum($0) || $0 == 0x2E || $0 == 0x5F || $0 == 0x2D
        }
    }

    private static func isAlnum(_ b: UInt8) -> Bool {
        (0x30...0x39).contains(b) || (0x41...0x5A).contains(b) || (0x61...0x7A).contains(b)
    }
}

/// A parsed, checked `entry.json`.
public struct SpoolEntry: Sendable, Hashable {
    public var id: String
    public var createdAt: Date
    public var source: API.InboxSource
    /// The writing app, for display only.
    public var sourceApp: String?
    /// The browser the extension queued it in; nil when the host could not tell, or for an id
    /// not on the list.
    public var browser: API.BrowserId?
    public var command: SpoolCommand
    /// The command's params as written, with `spoolFile` inputs.
    public var params: [String: API.JSONValue]
    /// Declared payload sizes (required in the local root).
    public var files: [String: Int64]?
    /// Every payload the entry names (in `files`, in a `spoolFile` input or as a link's picture).
    public var payloads: Set<String>

    /// Parses and checks `entry.json` found in folder `folder` of a root of `kind`.
    /// `newer_format` means "leave it alone"; any other failure moves the entry to `failed/`.
    public static func parse(_ data: Data, folder: String, root: SpoolRootKind) -> Result<
        SpoolEntry, SpoolFailure
    > {
        guard data.count <= SpoolLimits.entryJSONBytes else {
            return .failure(.bad("entry.json is over 1 MiB"))
        }
        guard !JSONGuard.nests(data, deeperThan: SpoolLimits.jsonDepth) else {
            return .failure(.bad("entry.json is nested more than \(SpoolLimits.jsonDepth) deep"))
        }
        guard let json = try? JSONDecoder().decode(API.JSONValue.self, from: data),
            case .object(let top) = json
        else { return .failure(.bad("entry.json is not a JSON object")) }
        do {
            return .success(try parse(top, folder: folder, root: root))
        } catch {
            return .failure(error)
        }
    }

    private static func parse(_ top: [String: API.JSONValue], folder: String, root: SpoolRootKind)
        throws(SpoolFailure) -> SpoolEntry
    {
        guard case .number(let version)? = top["spool"], version >= 1, version.rounded() == version
        else { throw .bad("spool must be 1") }
        guard version == 1 else {
            throw SpoolFailure(SpoolFailure.newerFormat, "This entry needs a newer Squurl.")
        }
        guard case .string(let id)? = top["id"], SpoolNames.isEntryID(id), id == folder else {
            throw .bad("id is missing, malformed or not the folder’s name")
        }
        guard case .string(let created)? = top["createdAt"],
            let createdAt = APITimestamp.parse(created)
        else { throw .bad("createdAt is not a timestamp") }
        guard case .object(let sourceObject)? = top["source"],
            case .string(let kind)? = sourceObject["kind"],
            let source = API.InboxSource(rawValue: kind)
        else { throw .bad("source.kind must be extension or phone") }
        var sourceApp: String?
        switch sourceObject["app"] {
        case nil: break
        case .string(let app)? where app.unicodeScalars.count <= 120: sourceApp = app
        default: throw .bad("source.app must be a string of at most 120 characters")
        }
        // Only the native host queues a save from a browser: a phone entry names none.
        var browser: API.BrowserId?
        if source == .extension, case .string(let id)? = sourceObject["browser"] {
            browser = API.BrowserId(rawValue: id)
        }
        guard case .string(let commandName)? = top["command"],
            let command = SpoolCommand(rawValue: commandName)
        else { throw .bad("command must be items.add or sync.upsert") }
        guard case .object(let params)? = top["params"] else {
            throw .bad("params is not an object")
        }
        var files: [String: Int64]?
        switch top["files"] {
        case nil:
            if root == .local { throw .bad("files is required") }
        case .object(let declared)?:
            guard declared.count <= SpoolLimits.payloadFiles else {
                throw .bad("more than \(SpoolLimits.payloadFiles) payload files")
            }
            var sizes: [String: Int64] = [:]
            for (name, value) in declared {
                guard SpoolNames.isPayloadName(name) else { throw .bad("bad payload file name") }
                guard case .number(let size) = value, size >= 0, size.rounded() == size,
                    size <= Double(SpoolLimits.entryBytes)
                else { throw .bad("files.\(name) is not a size") }
                sizes[name] = Int64(size)
            }
            files = sizes
        default: throw .bad("files is not an object")
        }
        // Checked after the shape, so a malformed entry is bad_entry whatever its source.
        guard source == root.source else {
            throw SpoolFailure(
                SpoolFailure.wrongRoot, "A \(source.rawValue) entry cannot be in this Inbox.")
        }
        var referenced = Set<String>()
        try checkInputs(command, params, files: files, referenced: &referenced)
        let payloads = referenced.union(files.map { Set($0.keys) } ?? [])
        guard payloads.count <= SpoolLimits.payloadFiles else {
            throw .bad("more than \(SpoolLimits.payloadFiles) payload files")
        }
        return SpoolEntry(
            id: id, createdAt: createdAt, source: source, sourceApp: sourceApp, browser: browser,
            command: command, params: params, files: files, payloads: payloads)
    }

    /// Checks the inputs (count, no `file` inputs, `spoolFile` names), collecting the payloads
    /// they name. Everything else in params is the core's to validate.
    private static func checkInputs(
        _ command: SpoolCommand, _ params: [String: API.JSONValue], files: [String: Int64]?,
        referenced: inout Set<String>
    ) throws(SpoolFailure) {
        let list: [API.JSONValue]
        switch command {
        case .itemsAdd:
            guard case .array(let inputs)? = params["inputs"] else {
                throw .bad("params.inputs is not a list")
            }
            list = inputs
        case .syncUpsert:
            guard case .array(let records)? = params["records"] else {
                throw .bad("params.records is not a list")
            }
            list = records.map { record in
                if case .object(let fields) = record, let input = fields["input"] {
                    input
                } else {
                    .null
                }
            }
        }
        guard list.count <= SpoolLimits.inputs else {
            throw .bad("more than \(SpoolLimits.inputs) inputs")
        }
        for input in list {
            guard case .object(let fields) = input, case .string(let kind)? = fields["kind"] else {
                throw .bad("an input has no kind")
            }
            switch kind {
            case "file": throw .bad("file inputs are not allowed in the Inbox")
            case "spoolFile":
                guard case .string(let name)? = fields["file"], SpoolNames.isPayloadName(name)
                else {
                    throw .bad("a spoolFile input has a bad file name")
                }
                guard case .string? = fields["mime"] else {
                    throw .bad("a spoolFile input has no mime")
                }
                if let files, files[name] == nil { throw .bad("\(name) is not listed in files") }
                referenced.insert(name)
            case "url":
                guard case .object(let picture)? = fields["picture"], let file = picture["file"]
                else { break }
                guard case .string(let name) = file, SpoolNames.isPayloadName(name) else {
                    throw .bad("the picture of a link has a bad file name")
                }
                if let files, files[name] == nil { throw .bad("\(name) is not listed in files") }
                referenced.insert(name)
            default: break
            }
        }
    }

    /// The params to send to the core. Each `spoolFile` input becomes the `data` input it was
    /// before queueing (the payload read back from `folder`, an absolute, resolved path), so the
    /// item is named and typed as a relayed save would be. A payload the `data` input cannot
    /// carry (over `dataBytes`, past the request's room, or unreadable) becomes a contract `file`
    /// input naming it instead, which takes the name from the path and drops `mime` and
    /// `fileName`: it still imports. A link gets its picture's bytes back the same way, and goes
    /// without it where they do not fit or cannot be read. Inputs without `capturedAt` get the
    /// entry's `createdAt`, and `force` is dropped.
    public func commandParams(
        folder: String, dataBytes: Int = SpoolLimits.dataInputBytes,
        requestBytes: Int = API.Limits.maxRequestBytes
    ) -> [String: API.JSONValue] {
        let base = folder.hasSuffix("/") ? folder : folder + "/"
        let captured = API.JSONValue.string(APITimestamp.format(createdAt))
        func asFile(_ input: API.JSONValue) -> API.JSONValue {
            guard case .object(var fields) = input else { return input }
            if case .string("spoolFile")? = fields["kind"], case .string(let name)? = fields["file"]
            {
                fields["kind"] = .string("file")
                fields["path"] = .string(base + name)
                fields["file"] = nil
                fields["mime"] = nil
                fields["fileName"] = nil
            }
            if Self.pictureFile(fields) != nil { fields["picture"] = nil }
            if fields["capturedAt"] == nil { fields["capturedAt"] = captured }
            return .object(fields)
        }
        // First every payload as a `file` input (small, and always within the request limit),
        // then each one in turn as a `data` input while the whole request still fits.
        var params = command.mapInputs(self.params, asFile)
        params["force"] = nil
        let encoder = JSONEncoder()
        func size(_ value: API.JSONValue) -> Int { (try? encoder.encode(value).count) ?? .max }
        // The envelope around params: {"v":1,"id":"inbox-<58>","command":"sync.upsert","params":}.
        var room = requestBytes - size(.object(params)) - 256
        let directory = try? Directory.open(path: folder, create: false, fixMode: false)
        func asData(_ original: API.JSONValue) -> API.JSONValue {
            let fallback = asFile(original)
            guard let directory, case .object(var fields) = original else { return fallback }
            let picture = Self.pictureFile(fields)
            let payload: String
            if let picture {
                payload = picture
            } else if case .string("spoolFile")? = fields["kind"],
                case .string(let name)? = fields["file"], case .string? = fields["mime"]
            {
                payload = name
            } else {
                return fallback
            }
            // Opened without following a link, and never more read than the input can carry.
            let most = picture == nil ? dataBytes : min(dataBytes, SpoolLimits.linkPictureBytes)
            guard let bytes = try? directory.read(payload, limit: most) else { return fallback }
            let base64 = bytes.base64EncodedString()
            func fill(_ base64: String) {
                if picture == nil {
                    fields["base64"] = .string(base64)
                } else {
                    fields["picture"] = .object(["base64": .string(base64)])
                }
            }
            if picture == nil {
                fields["kind"] = .string("data")
                fields["file"] = nil
            }
            if fields["capturedAt"] == nil { fields["capturedAt"] = captured }
            fill("")
            // The encoder writes "/" as "\/": base64 grows by one byte per slash.
            let cost =
                size(.object(fields)) + base64.utf8.count
                + base64.utf8.reduce(0) { $1 == UInt8(ascii: "/") ? $0 + 1 : $0 } - size(fallback)
            guard cost <= room else { return fallback }
            room -= cost
            fill(base64)
            return .object(fields)
        }
        params = command.mapInputs(self.params, asData)
        params["force"] = nil
        return params
    }

    /// The payload a link's picture is in, when these are the fields of such a link.
    private static func pictureFile(_ fields: [String: API.JSONValue]) -> String? {
        guard case .string("url")? = fields["kind"], case .object(let picture)? = fields["picture"],
            case .string(let name)? = picture["file"]
        else { return nil }
        return name
    }
}

extension SpoolEntry {
    /// How many inputs it has, or records.
    public var inputCount: Int { command.inputs(params).count }
}

extension SpoolCommand {
    /// The name of its list: an outcome's `index` is a place in it.
    private var list: String {
        switch self {
        case .itemsAdd: "inputs"
        case .syncUpsert: "records"
        }
    }

    func inputs(_ params: [String: API.JSONValue]) -> [API.JSONValue] {
        if case .array(let inputs)? = params[list] { inputs } else { [] }
    }

    /// `params` with only the inputs at these places.
    func keepInputs(_ params: [String: API.JSONValue], at places: [Int])
        -> [String: API.JSONValue]
    {
        let all = inputs(params)
        var params = params
        params[list] = .array(places.filter(all.indices.contains).map { all[$0] })
        return params
    }

    /// `params` with `transform` applied to each input, in order: `inputs` for `items.add`,
    /// each record's `input` for `sync.upsert`.
    func mapInputs(
        _ params: [String: API.JSONValue], _ transform: (API.JSONValue) -> API.JSONValue
    ) -> [String: API.JSONValue] {
        var params = params
        switch self {
        case .itemsAdd:
            if case .array(let inputs)? = params["inputs"] {
                params["inputs"] = .array(inputs.map(transform))
            }
        case .syncUpsert:
            if case .array(let records)? = params["records"] {
                params["records"] = .array(
                    records.map { record in
                        guard case .object(var fields) = record, let input = fields["input"] else {
                            return record
                        }
                        fields["input"] = transform(input)
                        return .object(fields)
                    })
            }
        }
        return params
    }
}
