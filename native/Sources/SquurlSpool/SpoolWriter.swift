import Darwin
import Foundation
import SquurlModels
import UniformTypeIdentifiers

/// Why an entry was not written. Nothing is left in `new/` when `write` throws.
public enum SpoolWriteError: Error, Hashable, Sendable, CustomStringConvertible {
    /// Over the spool's size limit, short of free space, or the disk filled while writing:
    /// `spool_full`.
    case full(String)
    /// The Inbox folder is a link, not a folder, not ours, or cannot be written:
    /// `spool_unwritable`.
    case unwritable(String)
    /// The request cannot be an entry (a broken limit or shape); answer INVALID.
    case invalid(String)
    /// A `file` input at this index; answer SCOPE_DENIED as the core would.
    case fileInput(index: Int)

    /// The `details.reason` the native host reports.
    public var reason: String {
        switch self {
        case .full: "spool_full"
        case .unwritable: "spool_unwritable"
        case .invalid: "invalid"
        case .fileInput: "file_input"
        }
    }

    public var description: String {
        switch self {
        case .full(let m), .unwritable(let m), .invalid(let m): "\(reason): \(m)"
        case .fileInput(let index): "inputs[\(index)] is a file input"
        }
    }
}

/// One capture to write: the command, its params with `spoolFile` inputs, and the payload
/// files they name.
public struct SpoolDraft: Sendable, Hashable {
    public var command: SpoolCommand
    public var params: [String: API.JSONValue]
    /// Payload file name (`SpoolNames.isPayloadName`) to its bytes.
    public var payloads: [String: Data]
    /// The writing app, for display only (at most 120 characters).
    public var sourceApp: String?
    /// The browser the extension queued it in, when the host could tell.
    public var browser: API.BrowserId?
    public var createdAt: Date

    public init(
        command: SpoolCommand, params: [String: API.JSONValue], payloads: [String: Data] = [:],
        sourceApp: String? = nil, browser: API.BrowserId? = nil, createdAt: Date = Date()
    ) {
        self.command = command
        self.params = params
        self.payloads = payloads
        self.sourceApp = sourceApp
        self.browser = browser
        self.createdAt = createdAt
    }

    /// A draft from a Core API request (`items.add` or `sync.upsert` params as sent): each
    /// `data` input's bytes become a payload file named by its position and type (`0.png`,
    /// `r3.jpg` for record 3) and the input a `spoolFile` input; so do the bytes of the picture a
    /// `url` input carries (`0.picture`), which then names the file; one that does not decode is
    /// left out, for a link is saved all the same. Everything else of `url` and `note` inputs
    /// stays as it is; a `file` input is refused.
    public init(
        request command: String, params: API.JSONValue, sourceApp: String? = nil,
        browser: API.BrowserId? = nil, createdAt: Date = Date()
    ) throws(SpoolWriteError) {
        guard let command = SpoolCommand(rawValue: command) else {
            throw .invalid("only items.add and sync.upsert can be queued")
        }
        guard case .object(var fields) = params else { throw .invalid("params is not an object") }
        var payloads: [String: Data] = [:]
        func convert(_ input: API.JSONValue, index: Int, prefix: String) throws(SpoolWriteError)
            -> API.JSONValue
        {
            guard case .object(var input) = input, case .string(let kind)? = input["kind"] else {
                return input
            }
            switch kind {
            case "file": throw .fileInput(index: index)
            case "data":
                guard case .string(let base64)? = input["base64"],
                    let bytes = Data(base64Encoded: base64)
                else { throw .invalid("inputs[\(index)].base64 does not decode") }
                guard case .string(let mime)? = input["mime"] else {
                    throw .invalid("inputs[\(index)].mime is missing")
                }
                var fileName: String?
                if case .string(let name)? = input["fileName"] { fileName = name }
                let name =
                    prefix + String(index) + "."
                    + Self.fileExtension(mime: mime, fileName: fileName)
                payloads[name] = bytes
                input["kind"] = .string("spoolFile")
                input["file"] = .string(name)
                input["base64"] = nil
                return .object(input)
            case "url":
                guard case .object(let picture)? = input["picture"] else { return .object(input) }
                input["picture"] = nil
                if case .string(let base64)? = picture["base64"],
                    let bytes = Data(base64Encoded: base64), !bytes.isEmpty,
                    bytes.count <= SpoolLimits.linkPictureBytes
                {
                    let name = prefix + String(index) + "." + SpoolNames.pictureExtension
                    payloads[name] = bytes
                    input["picture"] = .object(["file": .string(name)])
                }
                return .object(input)
            default: return .object(input)
            }
        }
        switch command {
        case .itemsAdd:
            guard case .array(let inputs)? = fields["inputs"] else {
                throw .invalid("params.inputs is not a list")
            }
            var converted: [API.JSONValue] = []
            for (index, input) in inputs.enumerated() {
                converted.append(try convert(input, index: index, prefix: ""))
            }
            fields["inputs"] = .array(converted)
        case .syncUpsert:
            guard case .array(let records)? = fields["records"] else {
                throw .invalid("params.records is not a list")
            }
            var converted: [API.JSONValue] = []
            for (index, record) in records.enumerated() {
                guard case .object(var record) = record, let input = record["input"] else {
                    converted.append(record)
                    continue
                }
                record["input"] = try convert(input, index: index, prefix: "r")
                converted.append(.object(record))
            }
            fields["records"] = .array(converted)
        }
        self.init(
            command: command, params: fields, payloads: payloads, sourceApp: sourceApp,
            browser: browser, createdAt: createdAt)
    }

    /// The same draft with the links' pictures left out, or nil when it has none.
    var withoutPictures: SpoolDraft? {
        var draft = self
        draft.params = command.mapInputs(params) { input in
            guard case .object(var fields) = input,
                case .object(let picture)? = fields["picture"],
                case .string(let name)? = picture["file"]
            else { return input }
            draft.payloads[name] = nil
            fields["picture"] = nil
            return .object(fields)
        }
        return draft.payloads.count < payloads.count ? draft : nil
    }

    /// The extension the core will read the type from, chosen as the core's own `data` path
    /// chooses the type: the MIME type's if it has a plain one, else the file name's, else
    /// `bin`. (The file name never overrides the MIME type.)
    static func fileExtension(mime: String, fileName: String?) -> String {
        func plain(_ ext: String) -> Bool {
            (1...16).contains(ext.utf8.count)
                && ext.utf8.allSatisfy { (0x30...0x39).contains($0) || (0x61...0x7A).contains($0) }
        }
        if let ext = UTType(mimeType: mime)?.preferredFilenameExtension?.lowercased(), plain(ext) {
            return ext
        }
        if let fileName {
            let ext = (fileName as NSString).pathExtension.lowercased()
            if plain(ext) { return ext }
        }
        return "bin"
    }
}

/// Where a write may be interrupted, for tests that simulate a crash or a full disk.
enum WriteStep: Sendable, Hashable {
    case createdFolder
    case wrotePayload(String)
    case wroteEntry, synced, renamed
}

/// What a test makes a write do at a step.
enum WriteFault: Sendable, Hashable {
    case proceed
    /// The step fails with this errno; the writer cleans up as it would for a real failure.
    case fail(Int32)
    /// The process dies here: nothing is cleaned up.
    case crash
}

/// Thrown by a simulated crash, so the writer leaves everything where it is.
struct SimulatedCrash: Error {}

extension Spool {
    /// Writes one entry atomically and returns its id (a ULID). The entry is built in
    /// `tmp/<id>/` (payloads first, `entry.json` last, every file and the folder flushed),
    /// then renamed into `new/`, so a reader never sees a partial entry. Refuses with `.full`
    /// rather than writing past the limits, and removes its partial folder on any failure. Where
    /// there is no room for a link's picture, the link is written without it.
    public func write(_ draft: SpoolDraft) throws(SpoolWriteError) -> String {
        do {
            return try write(draft, faults: { _ in .proceed })
        } catch let error as SpoolWriteError {
            throw error
        } catch {
            throw .unwritable("\(error)")
        }
    }

    func write(_ draft: SpoolDraft, faults: (WriteStep) -> WriteFault) throws -> String {
        guard let plain = draft.withoutPictures else { return try writeWhole(draft, faults) }
        guard draft.payloads.count <= SpoolLimits.payloadFiles else {
            return try writeWhole(plain, faults)
        }
        do {
            return try writeWhole(draft, faults)
        } catch SpoolWriteError.full {
            return try writeWhole(plain, faults)
        }
    }

    private func writeWhole(_ draft: SpoolDraft, _ faults: (WriteStep) -> WriteFault) throws
        -> String
    {
        guard kind == .local else {
            throw SpoolWriteError.invalid("only the local root is written here")
        }
        guard draft.payloads.count <= SpoolLimits.payloadFiles else {
            throw SpoolWriteError.invalid("more than \(SpoolLimits.payloadFiles) payload files")
        }
        var total: Int64 = 0
        for (name, data) in draft.payloads {
            guard SpoolNames.isPayloadName(name) else {
                throw SpoolWriteError.invalid("bad payload file name")
            }
            guard Int64(data.count) <= limits.payloadBytes else {
                throw SpoolWriteError.invalid("\(name) is over the payload limit")
            }
            total += Int64(data.count)
        }
        let id = ULID.make(at: now())
        let entryData = try entryJSON(draft, id: id)
        // The writer's own output must be what the reader accepts, payloads and all.
        switch SpoolEntry.parse(entryData, folder: id, root: .local) {
        case .failure(let failure): throw SpoolWriteError.invalid(failure.message)
        case .success(let entry):
            guard entry.payloads == Set(draft.payloads.keys) else {
                throw SpoolWriteError.invalid("payloads and spoolFile inputs do not match")
            }
        }
        total += Int64(entryData.count)

        let (rootDirectory, tmp, new) = try openForWriting()
        try checkSpace(rootDirectory, adding: total)
        func step(_ step: WriteStep) throws {
            switch faults(step) {
            case .proceed: break
            case .fail(let code): throw SpoolIOError("simulated \(step)", code)
            case .crash: throw SimulatedCrash()
            }
        }
        do {
            guard mkdirat(tmp.fd, id, 0o700) == 0 else { throw SpoolIOError("create \(id)") }
            try step(.createdFolder)
            let folder = try tmp.child(id)
            for name in draft.payloads.keys.sorted() {
                try folder.create(name, draft.payloads[name]!)
                try step(.wrotePayload(name))
            }
            try folder.create(SpoolNames.entryFile, entryData)
            try step(.wroteEntry)
            try folder.sync()
            try step(.synced)
            try tmp.rename(id, to: new, as: id, exclusive: true)
            // From here the entry is complete and visible: it is the answer whatever follows.
            try? step(.renamed)
            try? new.sync()
            return id
        } catch let crash as SimulatedCrash {
            throw crash
        } catch {
            if (try? new.info(id)) == nil { try? tmp.removeTree(id) }
            if let io = error as? SpoolIOError, io.isFull { throw SpoolWriteError.full("\(io)") }
            throw SpoolWriteError.unwritable("\(error)")
        }
    }

    private func openForWriting() throws(SpoolWriteError) -> (Directory, Directory, Directory) {
        do {
            let rootDirectory = try openRoot(create: true)
            let tmp = try open(.tmp, in: rootDirectory)
            let new = try open(.new, in: rootDirectory)
            _ = try open(.processing, in: rootDirectory)
            _ = try open(.failed, in: rootDirectory)
            return (rootDirectory, tmp, new)
        } catch {
            throw .unwritable("\(error)")
        }
    }

    /// `spool_full` when `new/` and `processing/` would pass the spool limit, or the volume
    /// would keep less than the minimum free.
    private func checkSpace(_ rootDirectory: Directory, adding bytes: Int64) throws(SpoolWriteError)
    {
        do {
            let used =
                try usage(of: open(.new, in: rootDirectory))
                + usage(of: open(.processing, in: rootDirectory))
            guard used + bytes <= limits.spoolBytes else {
                throw SpoolWriteError.full("the Inbox holds \(used) bytes")
            }
            guard try rootDirectory.freeBytes() - bytes >= limits.minimumFreeBytes else {
                throw SpoolWriteError.full("the disk is nearly full")
            }
        } catch let error as SpoolWriteError {
            throw error
        } catch {
            throw .unwritable("\(error)")
        }
    }

    /// Bytes in the entries of a folder (one level down; links are not followed).
    func usage(of folder: Directory) throws(SpoolIOError) -> Int64 {
        var total: Int64 = 0
        for name in try folder.names() {
            guard let info = try folder.info(name) else { continue }
            if info.st_mode & S_IFMT != S_IFDIR {
                total += Int64(info.st_size)
                continue
            }
            guard let entry = try? folder.child(name) else { continue }
            for inner in (try? entry.names()) ?? [] {
                total += Int64((try? entry.info(inner))?.st_size ?? 0)
            }
        }
        return total
    }

    private func entryJSON(_ draft: SpoolDraft, id: String) throws(SpoolWriteError) -> Data {
        var source: [String: API.JSONValue] = ["kind": .string(API.InboxSource.extension.rawValue)]
        if let app = draft.sourceApp {
            source["app"] = .string(
                String(String.UnicodeScalarView(app.unicodeScalars.prefix(120))))
        }
        if let browser = draft.browser { source["browser"] = .string(browser.rawValue) }
        let entry: [String: API.JSONValue] = [
            "spool": .number(1),
            "id": .string(id),
            "createdAt": .string(APITimestamp.format(draft.createdAt)),
            "source": .object(source),
            "command": .string(draft.command.rawValue),
            "params": .object(draft.params),
            "files": .object(draft.payloads.mapValues { .number(Double($0.count)) }),
        ]
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        guard let data = try? encoder.encode(API.JSONValue.object(entry)) else {
            throw .invalid("the entry does not encode")
        }
        guard data.count <= SpoolLimits.entryJSONBytes else {
            throw .invalid("entry.json is over 1 MiB")
        }
        return data
    }
}
