import Foundation
import SquurlModels

/// One client as stored in `clients.json` (socket.md, "Registry"). Never holds a token, only its
/// SHA-256 in hex; `iphone`, watch-folder and other non-socket records have none.
struct StoredClient: Codable, Hashable, Sendable {
    var id: ClientID
    var label: String
    var name: String
    var kind: API.ClientKind
    var scopes: [API.Scope]
    var state: API.ClientRecordState
    var setup: API.ClientSetup
    var tokenSha256: String?
    var createdAt: Date
    var lastSeenAt: Date?
    /// Paused alone (`clients.setPaused`); nil when not, so older files read unchanged. Never the
    /// extension (`Registry.normalised`).
    var paused: Bool?
    /// The words the person agreed to for this client (`ConsentWords`); nil in a file from before
    /// the number was kept.
    var consent: Int?
    /// The app that started its program when it last connected (`StartingApp`), an
    /// `API.AgentAppSetup`. Kept as its word, so that one a later version adds does not make the file
    /// unreadable to this one.
    var app: String?

    /// Whether it may see boards at all. What a person agreed to never grows by itself: a client
    /// allowed before the words named boards has none until the person says so.
    /// Only agents and command-line tools are given a level.
    var boards: Bool {
        !Grants.hasLevel(kind) || (consent ?? ConsentWords.first) >= ConsentWords.boards
    }
}

/// The versions of the words a person agrees to: what the pairing request says of each level, and
/// Organize and Allow Boards in Settings › Agents. A level that comes to cover something its words
/// did not name gets a new version, and a client that agreed to an older one does without it.
enum ConsentWords {
    /// Items, collections and tags.
    static let first = 1
    /// Boards too: Read sees them, Organize arranges them.
    static let boards = 2
    static let current = boards

    /// Whether a change of scopes in Settings is a yes to the newest words: Organize was chosen, or
    /// the level it already had (Allow Boards). Less than it had, or Add where it had Read, says
    /// nothing about boards, so what was agreed stays as it was.
    static func agreed(from old: [API.Scope], to new: [API.Scope], _ kind: API.ClientKind) -> Bool {
        Grants.hasLevel(kind) && (new.contains(.canvas) || Set(new) == Set(old))
    }
}

/// The whole registry: the app-wide clients, the agent switches and the declined labels.
struct Registry: Codable, Hashable, Sendable {
    static let currentVersion = 1
    /// More than this many bytes is not a registry this app wrote.
    static let maxFileBytes = 4 * 1024 * 1024
    static let maxDeclined = 1000

    var version: Int = Registry.currentVersion
    /// Off until the person turns it on with `clients.setAccess`.
    var agentAccess = false
    var agentsPaused = false
    var declined: [String] = []
    var clients: [StoredClient] = []

    /// The active record with this label.
    func active(label: String) -> StoredClient? {
        clients.first { $0.label == label && $0.state == .active }
    }

    /// The latest revoked record with this label, unless the app has set the label up again (an
    /// active record holds it). While one is returned, a program with this label and no valid
    /// token is refused as revoked, until `clients.remove` deletes the record.
    func revoked(label: String) -> StoredClient? {
        guard active(label: label) == nil else { return nil }
        return clients.last { $0.label == label && $0.state == .revoked }
    }

    func index(of id: ClientID) -> Int? { clients.firstIndex { $0.id == id } }

    /// Keeps at most one revoked record per label, the latest, so one `clients.remove` always
    /// frees the label. A file written before that rule is tidied on reading and so on its next
    /// write; revoking drops the older records itself, keeping the one it revokes.
    mutating func keepLatestRevoked() {
        var seen = Set<String>()
        let kept = clients.reversed().filter {
            $0.state != .revoked || seen.insert($0.label).inserted
        }
        clients = kept.reversed()
    }

    /// The record whose stored hash equals `hash`, comparing against every record in constant
    /// time per record, so the time taken does not say which record (if any) matched.
    func record(forTokenHash hash: String) -> StoredClient? {
        var found: StoredClient?
        for client in clients {
            guard let stored = client.tokenSha256 else { continue }
            if ConstantTime.equal(stored, hash), found == nil { found = client }
        }
        return found
    }

    mutating func decline(_ label: String) {
        declined.removeAll { $0 == label }
        declined.append(label)
        if declined.count > Self.maxDeclined {
            declined.removeFirst(declined.count - Self.maxDeclined)
        }
    }

    // MARK: Reading and writing

    func encoded() throws -> Data {
        var data = try APICoders.encoder().encode(self)
        data.append(0x0A)
        return data
    }

    /// Decodes and checks a registry. Anything this app would not have written is refused:
    /// the caller fails closed and keeps the file for the person.
    static func decode(_ data: Data) throws(RegistryProblem) -> Registry {
        // Any process of this user can write the file: counted before anything parses it.
        if let refusal = JSONGuard.check(data, maxBytes: maxFileBytes) {
            throw .corrupt("the file \(refusal)")
        }
        struct Version: Decodable { var version: Int }
        guard let version = try? JSONDecoder().decode(Version.self, from: data) else {
            throw .corrupt("not a registry (no version)")
        }
        guard version.version <= currentVersion else { throw .newerFormat(version.version) }
        guard version.version == currentVersion else {
            throw .corrupt("unknown version \(version.version)")
        }
        let registry: Registry
        do {
            registry = try APICoders.decoder().decode(Registry.self, from: data)
        } catch {
            throw .corrupt("does not decode: \(error)")
        }
        try registry.check()
        return registry.normalised()
    }

    private func check() throws(RegistryProblem) {
        var ids = Set<ClientID>()
        var activeLabels = Set<String>()
        var hashes = Set<String>()
        for c in clients {
            guard ids.insert(c.id).inserted else { throw .corrupt("duplicate id \(c.id)") }
            guard SocketProtocol.isValidLabel(c.label) else {
                throw .corrupt("bad label in \(c.id)")
            }
            // The app is never a registered client; this app cannot have written one.
            guard c.kind != .app else { throw .corrupt("an app record in \(c.id)") }
            guard (1...120).contains(c.name.unicodeScalars.count) else {
                throw .corrupt("bad name in \(c.id)")
            }
            if c.state == .active, !activeLabels.insert(c.label).inserted {
                throw .corrupt("two active clients labelled \(c.label)")
            }
            if let hash = c.tokenSha256 {
                guard ConstantTime.isSHA256Hex(hash) else { throw .corrupt("bad hash in \(c.id)") }
                guard hashes.insert(hash).inserted else { throw .corrupt("shared hash") }
            }
        }
        guard declined.allSatisfy(SocketProtocol.isValidLabel) else {
            throw .corrupt("bad declined label")
        }
    }

    /// Narrows what was read to what the app could have granted: scopes outside the kind's
    /// grantable list are dropped (never added), declined labels deduplicated and capped. An
    /// extension that an earlier version let somebody pause is not paused: nothing shows that it
    /// is, and nothing could resume it.
    private func normalised() -> Registry {
        var out = self
        out.keepLatestRevoked()
        for i in out.clients.indices {
            out.clients[i].scopes = Grants.limit(out.clients[i].scopes, to: out.clients[i].kind)
            if out.clients[i].kind == .extension { out.clients[i].paused = nil }
        }
        var seen = Set<String>()
        out.declined = out.declined.filter { seen.insert($0).inserted }
        if out.declined.count > Self.maxDeclined {
            out.declined.removeFirst(out.declined.count - Self.maxDeclined)
        }
        return out
    }
}

/// The registry's files: `<folder>/clients.json` (`0600`) and `<folder>/credentials/<label>.token`
/// (folder `0700`, files `0600`). The app is the only writer of both.
struct RegistryFiles {
    static let registryName = "clients.json"
    static let credentialsName = "credentials"

    let path: String
    let fault: FaultHook?

    func folder() throws(RegistryProblem) -> Folder { try Folder.open(path: path, fault: fault) }

    func credentials() throws(RegistryProblem) -> Folder {
        try folder().child(Self.credentialsName)
    }

    /// Reads the registry: missing means no clients and agent access off.
    func load() throws(RegistryProblem) -> Registry {
        let base = try folder()
        _ = try base.child(Self.credentialsName)
        switch try base.read(Self.registryName, maxBytes: Registry.maxFileBytes) {
        case .missing: return Registry()
        case .contents(let data): return try Registry.decode(data)
        }
    }

    /// Saves the registry. Refuses a file larger than `load` accepts, which would fail closed at
    /// the next launch.
    func save(_ registry: Registry) throws {
        let data = try registry.encoded()
        guard data.count <= Registry.maxFileBytes else {
            throw ServiceError(
                .conflict, "Squurl’s list of paired apps is full.",
                details: ["reason": .string("registry_full")])
        }
        try folder().write(data, to: Self.registryName)
    }

    /// Writes a credential file. Any entry the file system treats as the same name (another
    /// case, a Unicode case fold such as `ſ` for `s`) is removed first: renaming over it would
    /// keep the old spelling, which the launch cleanup would not recognise.
    func writeToken(_ token: ClientToken, label: String) throws {
        precondition(SocketProtocol.isValidLabel(label))
        let creds = try credentials()
        try creds.remove("\(label).token")
        try creds.write(token.fileContents, to: "\(label).token")
    }

    func removeToken(label: String) throws {
        precondition(SocketProtocol.isValidLabel(label))
        try credentials().remove("\(label).token")
    }

    /// Removes what a crash can leave behind: temporary files, and credential files with no
    /// active socket client of that label (written before a registry write that never landed,
    /// or left by a revoke cut short). Only called once the registry has been read cleanly.
    func clean(keeping registry: Registry) throws {
        let base = try folder()
        for name in base.names()
        where name.hasPrefix(".\(Self.registryName).") && name.hasSuffix(".tmp") {
            try? base.remove(name)
        }
        let creds = try base.child(Self.credentialsName)
        // Kept files are recognised by what the file system resolves each active client's own
        // path to, never by spelling: on a case-insensitive volume `Cursor.token` and
        // `curſor.token` are `cursor.token`, and removing them by name would remove its token.
        var keep = Set<Folder.FileID>()
        for c in registry.clients
        where c.state == .active && Grants.usesSocket(c.kind) && c.tokenSha256 != nil {
            if let id = creds.fileID("\(c.label).token") { keep.insert(id) }
        }
        // Only this service's own files: the app keeps `extension-origins.json` here too, and
        // may be writing it (through a temporary file) right now.
        for name in creds.names() {
            if Self.isTokenTemp(name) {
                try? creds.remove(name)
                continue
            }
            guard name.hasSuffix(".token") else { continue }
            if let id = creds.fileID(name), keep.contains(id) { continue }
            try? creds.remove(name)
        }
    }

    /// `.<label>.token.<hex>.tmp`: what `writeToken` leaves if it stops before its rename.
    static func isTokenTemp(_ name: String) -> Bool {
        guard name.hasPrefix("."), name.hasSuffix(".tmp") else { return false }
        let parts = name.dropFirst().dropLast(4).split(
            separator: ".", omittingEmptySubsequences: false)
        return parts.count == 3 && parts[1] == "token"
            && !parts[2].isEmpty && parts[2].allSatisfy(\.isHexDigit)
    }

    /// Moves a registry the app could not use aside, as `clients.json.unusable-<time>`.
    func moveAside(at date: Date) throws -> String {
        let stamp = APITimestamp.format(date).replacingOccurrences(of: ":", with: "-")
        let target = "\(Self.registryName).unusable-\(stamp)"
        try folder().renameAside(Self.registryName, to: target)
        return target
    }
}
