import Foundation
import SquurlModels

/// What each kind of client may hold (`GRANTABLE_SCOPES` in packages/api, socket.md "Scopes per
/// client kind") and the host-only command list for the extension.
public enum Grants {
    /// The scopes a kind can ever hold, in contract order.
    public static func scopes(for kind: API.ClientKind) -> [API.Scope] {
        switch kind {
        case .app: [.read, .add, .organize, .canvas, .settings, .destroy]
        case .agent, .cli: [.read, .add, .organize, .canvas]
        case .extension: [.read, .add]
        case .phone: [.add]
        }
    }

    /// The default grant for a kind (socket.md): what a pairing prompt starts from.
    public static func defaults(for kind: API.ClientKind) -> [API.Scope] {
        switch kind {
        case .app: scopes(for: .app)
        case .agent, .cli: [.read, .add, .organize]
        case .extension: [.read, .add]
        case .phone: [.add]
        }
    }

    /// `scopes` limited to what the kind may hold, without duplicates, in contract order. Never
    /// adds a scope.
    public static func limit(_ scopes: [API.Scope], to kind: API.ClientKind) -> [API.Scope] {
        let wanted = Set(scopes)
        return Self.scopes(for: kind).filter { wanted.contains($0) }
    }

    /// The commands an `extension` session may call (native-host.md); nil for every other kind.
    public static func allowedCommands(for kind: API.ClientKind) -> Set<String>? {
        kind == .extension ? extensionCommands : nil
    }

    public static let extensionCommands: Set<String> = [
        "library.info", "collections.list", "tags.list", "items.add", "sync.upsert",
    ]

    /// Only these kinds connect over the socket, and only they get a credential file.
    static func usesSocket(_ kind: API.ClientKind) -> Bool {
        kind == .agent || kind == .cli || kind == .extension
    }

    /// Only these kinds may ask to pair (Flow B).
    static func mayRequestPairing(_ kind: API.ClientKind) -> Bool {
        kind == .agent || kind == .cli
    }

    /// Pause covers these kinds.
    static func pausable(_ kind: API.ClientKind) -> Bool { kind == .agent || kind == .cli }
}

/// Label and name rules shared with the contract.
enum Names {
    /// `^[a-z][a-z0-9-]{0,31}$`, checked byte by byte so nothing outside ASCII slips through.
    static func isLabel(_ s: String) -> Bool {
        let bytes = Array(s.utf8)
        guard (1...32).contains(bytes.count), (0x61...0x7A).contains(bytes[0]) else {
            return false
        }
        return bytes.dropFirst().allSatisfy {
            (0x61...0x7A).contains($0) || (0x30...0x39).contains($0) || $0 == 0x2D
        }
    }

    /// A client name as `nameInUse` compares it (socket.md, "Pairing"): NFKC, default-ignorable
    /// code points (zero-width characters, bidi controls, variation selectors, soft hyphen)
    /// removed, white space trimmed and collapsed to one space, each code point lower-cased on
    /// its own, then NFKC again (removing a character can leave a mark to compose). The mock's
    /// `comparableName` takes the same steps. Look-alike letters from other scripts stay apart.
    static func comparable(_ name: String) -> [Unicode.Scalar] {
        var out = String.UnicodeScalarView()
        var space = false
        for scalar in name.precomposedStringWithCompatibilityMapping.unicodeScalars {
            let p = scalar.properties
            if p.isDefaultIgnorableCodePoint { continue }
            if p.isWhitespace {
                space = !out.isEmpty
                continue
            }
            if space { out.append(" ") }
            space = false
            out.append(contentsOf: p.lowercaseMapping.unicodeScalars)
        }
        return Array(String(out).precomposedStringWithCompatibilityMapping.unicodeScalars)
    }

    /// 1 to 120 code points after trimming, or nil.
    static func clientName(_ s: String?) -> String? {
        guard let trimmed = s?.trimmingCharacters(in: .whitespacesAndNewlines),
            (1...120).contains(trimmed.unicodeScalars.count)
        else { return nil }
        return trimmed
    }

    /// An absolute path of 2 to 4096 code points, or nil (`PairingRequest.executablePath`).
    static func executablePath(_ s: String?) -> String? {
        guard let s, s.hasPrefix("/"), (2...4096).contains(s.unicodeScalars.count) else {
            return nil
        }
        return s
    }
}

/// The sentences clients show as is. Names in them are the ones the person confirmed, or the
/// claim the client itself sent.
enum Messages {
    static func revoked(_ name: String) -> String {
        "Squurl access for \(name) was turned off in Squurl. Set it up again in Settings → Agents."
    }
    static func denied(_ name: String) -> String {
        "Squurl didn't allow \(name). Change this in Settings → Agents."
    }
    static let agentsOff = "Agent access is turned off in Squurl. Turn it on in Settings → Agents."
    static let paused = "Agent access is paused in Squurl. Resume it in Settings → Agents."
    static func notPaired(_ name: String) -> String {
        "\(name) is not set up in Squurl. Set it up in Settings → Agents."
    }
    static let clientMismatch =
        "This credential belongs to another client. Set this client up again in Squurl Settings → Agents."
    static let originNotAllowed =
        "Squurl didn't set up this browser. Turn on the browser extension in Squurl Settings."
    static let kindNotAllowed = "This kind of client can't connect to Squurl here."
    static let pairKindNotAllowed =
        "Only agents and the command line can ask to connect; set this up in Squurl Settings."
    static let pairingBusy =
        "Squurl is already waiting for an answer to a request to connect. Try again once it has been answered."
    static let pairingTimeout =
        "No answer in Squurl; the request stays in Settings → Agents for a while."
    static func labelTaken(_ label: String) -> String {
        "A client called \(label) is already set up in Squurl. Revoke it in Settings → Agents first."
    }
    static let registryUnavailable =
        "Squurl can't read its list of connected apps. Open Settings → Agents to fix it."
    static let resetFailed =
        "Squurl couldn't reset its list of connected apps: its support folder isn't safe to use."
    static let helperMissing = "Squurl couldn't find its command-line helper in the app."
}
