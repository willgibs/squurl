import Foundation
import SquurlStore

/// What a collection is called that a folder becomes (packages/api README, "Bringing in folders",
/// "Collections").
enum FolderName {
    /// The contract's most, counted as JavaScript does.
    static let most = 200
    /// Between the names of a folder and of those it lies in.
    static let within = " / "

    /// As the Finder shows it: a slash is stored as a colon.
    static func shown(_ name: String) -> String {
        whole(name.replacingOccurrences(of: ":", with: "/"))
    }

    /// Composed, since a disk may keep an accent as a character of its own, which would count twice.
    static func whole(_ name: String) -> String {
        let name = name.precomposedStringWithCanonicalMapping
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? "Folder" : name
    }

    /// The name of the folder that `way` leads to, by whole names.
    static func of(_ way: some Sequence<String>) -> String {
        let name = way.joined(separator: within)
        guard name.utf16.count > most else { return name }
        // Two that begin and end alike are two collections, and each is found by this name again.
        let middle = "… \(mark(of: name)) …"
        let left = most - middle.utf16.count
        let start = cut(name, to: left / 2)
        let end = String(cut(String(name.reversed()), to: left - left / 2).reversed())
        return start.trimmingCharacters(in: .whitespaces) + middle
            + end.trimmingCharacters(in: .whitespaces)
    }

    /// The first 200 characters.
    static func start(of name: String) -> String {
        let start = cut(name, to: most)
        return start.isEmpty ? "Folder" : start
    }

    /// What earlier versions called the collection of a folder with a longer name at the first or
    /// the second level, `at` the step of its place; nil when that is what it is called today.
    static func former(_ way: [String], at step: Int) -> String? {
        guard way.count == step + 1, let name = way.last, name.utf16.count > most else {
            return nil
        }
        return start(of: name)
    }

    /// Name by name, each as the Finder sorts them, and a folder before what is in it.
    static func isBefore(_ a: [String], _ b: [String]) -> Bool {
        for (one, other) in zip(a, b) where one != other {
            switch one.localizedStandardCompare(other) {
            case .orderedAscending: return true
            case .orderedDescending: return false
            case .orderedSame: return one < other
            }
        }
        return a.count < b.count
    }

    /// Whole characters, as many as fit into `units`.
    private static func cut(_ name: String, to units: Int) -> String {
        var (cut, count) = ("", 0)
        for character in name {
            count += character.utf16.count
            if count > units { break }
            cut.append(character)
        }
        return cut
    }

    /// Seven letters and digits: FNV-1a in 32 bits of the name as collections are told apart, in base 36.
    private static func mark(of name: String) -> String {
        let hash = LibraryStore.foldedCollection(name).utf8.reduce(UInt32(2_166_136_261)) {
            ($0 ^ UInt32($1)) &* 16_777_619
        }
        let digits = String(hash, radix: 36)
        return String(repeating: "0", count: 7 - digits.count) + digits
    }
}
