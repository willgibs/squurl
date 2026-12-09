import Foundation

/// The bench's app and the WebKit processes that serve it, found in the system's app list
/// (`lsappinfo list`), from outside the app. The list names each helper after the app it serves
/// ("<name> Web Content", "<name> Networking", "<name> Graphics and Media") and sometimes gives
/// its parent entry. A helper is the app's when its parent entry is the app's or another of the
/// app's helpers, or, when the list gives no parent, when it started at or after the second the
/// bench started the app. Anything else is "not measured" with its reason: never a guess. Pure,
/// so a crafted list is tested; the list's text is parsed, never run.
public enum BenchHelpers {
    /// One entry of the list: its name, its ASN, its pid and its parent's ASN, when given.
    public struct Entry: Equatable, Sendable {
        public var name: String
        public var asn: String
        public var pid: Int32?
        public var parent: String?
    }

    /// The helpers that must exist, in the order they are printed.
    public static let kinds = ["Web Content", "Networking", "Graphics and Media"]

    /// The entries of `lsappinfo list`. A line that starts an entry but cannot be read ends the
    /// entry before it, so a later `pid` line is never given to the wrong entry.
    public static func entries(_ list: String) -> [Entry] {
        let header = /\s*\d+\) "(.*)" ASN:(0x[0-9a-fA-F]+-0x[0-9a-fA-F]+):\s*/
        let parentLine = /\s*parentASN=.* ASN:(0x[0-9a-fA-F]+-0x[0-9a-fA-F]+):.*/
        var out: [Entry] = []
        var current: Entry?
        for line in list.split(separator: "\n", omittingEmptySubsequences: false) {
            let text = String(line)
            if text.wholeMatch(of: /\s*\d+\) .*/) != nil {
                if let current { out.append(current) }
                current = text.wholeMatch(of: header).map {
                    Entry(name: String($0.1), asn: String($0.2), pid: nil, parent: nil)
                }
            } else if current != nil, current?.pid == nil,
                let match = text.wholeMatch(of: /\s*pid = (\d+)(?: .*)?/)
            {
                current?.pid = Int32(match.1)
            } else if current != nil, current?.parent == nil,
                let match = text.wholeMatch(of: parentLine)
            {
                current?.parent = String(match.1)
            }
        }
        if let current { out.append(current) }
        return out
    }

    /// The app's name and pid, then each helper's, named "<name> <kind>"; or every reason none
    /// can be said.
    public static func find(
        list: String, app: Int32, launched: Double, started: (Int32) -> Double?
    ) -> Result<[(name: String, pid: Int32)], Reasons> {
        let all = entries(list)
        guard let mine = all.first(where: { $0.pid == app }) else {
            return .failure(
                Reasons(["the system's app list has no entry for the bench's app (pid \(app))"]))
        }
        let byASN = Dictionary(all.map { ($0.asn, $0) }, uniquingKeysWith: { first, _ in first })
        let names = Set(kinds.map { "\(mine.name) \($0)" })
        func belongs(_ entry: Entry, _ depth: Int) -> Bool {
            guard let pid = entry.pid, names.contains(entry.name), depth < 4 else { return false }
            guard let parent = entry.parent else {
                return started(pid).map { $0 >= launched } ?? false
            }
            if parent == mine.asn { return true }
            return byASN[parent].map { belongs($0, depth + 1) } ?? false
        }
        var found: [(name: String, pid: Int32)] = [(mine.name, app)]
        var reasons: [String] = []
        for kind in kinds {
            let name = "\(mine.name) \(kind)"
            let kept = all.filter { $0.name == name && belongs($0, 0) }.compactMap(\.pid)
            switch kept.count {
            case 1: found.append((name, kept[0]))
            case 0: reasons.append("no \"\(name)\" process belongs to the bench's app")
            default:
                reasons.append(
                    "\(kept.count) \"\(name)\" processes belong to the bench's app by the list "
                        + "(pids \(kept.map(String.init).joined(separator: " "))), "
                        + "so which one is its own is not known")
            }
        }
        return reasons.isEmpty ? .success(found) : .failure(Reasons(reasons))
    }

    /// Why the memory is not measured, each reason once.
    public struct Reasons: Error, Equatable {
        public var all: [String]
        public init(_ all: [String]) { self.all = all }
        public var sentence: String { all.joined(separator: "; ") }
    }
}
