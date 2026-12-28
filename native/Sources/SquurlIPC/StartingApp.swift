import Foundation
import SquurlModels

#if os(macOS)
    import Security
#endif

/// Which agent app started the program on the other end of a connection. Told by macOS alone: the
/// process that started it, and by whom and as what that one is signed. What a client says of itself
/// (its name, its label) has no part in it, so it cannot wear another's icon.
///
/// Only the process right above counts. One further up says nothing: in an editor's terminal runs
/// whatever a person started there.
public struct StartingApp: Sendable {
    /// An app, and what its processes are signed as.
    struct Signed: Sendable {
        let app: API.AgentAppSetup
        /// The requirement language of `codesign`.
        let requirement: String

        init(_ app: API.AgentAppSetup, requirement: String) {
            self.app = app
            self.requirement = requirement
        }

        /// `team` alone is not enough: Claude Code has Claude's, and all of Microsoft's have one.
        init(_ app: API.AgentAppSetup, team: String, identifiers: [String]) {
            let any = identifiers.map { "identifier \"\($0)\"" }.joined(separator: " or ")
            self.init(
                app,
                requirement:
                    "anchor apple generic and certificate leaf[subject.OU] = \"\(team)\" and (\(any))"
            )
        }
    }

    /// Those Settings can set up. Claude Code is none of them: it is a command line, without an icon.
    static let known = [
        // Claude starts what it runs through a small program of its own.
        Signed(
            .claudeDesktop, team: "Q6L2SF6YDW",
            identifiers: [
                "com.anthropic.claudefordesktop", "com.anthropic.claudefordesktop.helper",
                "disclaimer",
            ]),
        // The helper that runs Cursor's extensions has the name Electron gave it.
        Signed(
            .cursor, team: "VDXQ22DGB9",
            identifiers: [
                "com.todesktop.230313mzl4w4u92", "com.todesktop.230313mzl4w4u92.helper",
                "com.github.Electron.helper",
            ]),
        Signed(
            .vscode, team: "UBF8T346G9",
            identifiers: ["com.microsoft.VSCode", "com.microsoft.VSCode.helper"]),
    ]

    let apps: [Signed]

    public init() { apps = Self.known }
    init(apps: [Signed]) { self.apps = apps }

    /// The app, or nil when it is none of them or cannot be told.
    public func app(of peer: SocketPeer) -> API.AgentAppSetup? {
        #if os(macOS)
            guard let pid = peer.processID, let above = Posix.parent(of: pid), above > 1 else {
                return nil
            }
            var guest: SecCode?
            let attributes = [kSecGuestAttributePid: above] as CFDictionary
            guard SecCodeCopyGuestWithAttributes(nil, attributes, [], &guest) == errSecSuccess,
                let guest
            else { return nil }
            let found = apps.first { signed in
                var requirement: SecRequirement?
                guard
                    SecRequirementCreateWithString(signed.requirement as CFString, [], &requirement)
                        == errSecSuccess, let requirement
                else { return false }
                return SecCodeCheckValidity(guest, [], requirement) == errSecSuccess
            }
            // A process whose parent ends gets another one: still the same means it ran all along, so
            // its number was no other's meanwhile.
            guard let found, Posix.parent(of: pid) == above else { return nil }
            return found.app
        #else
            return nil
        #endif
    }
}
