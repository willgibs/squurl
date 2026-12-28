import Foundation

/// An identifier made of a short type prefix and a ULID, such as `itm_01JD...`. Each kind of
/// record has its own type so ids cannot be mixed up at compile time.
public protocol PrefixedID: Hashable, Comparable, Sendable, Codable, LosslessStringConvertible {
    /// The prefix before the underscore, such as `itm`.
    static var prefix: String { get }
    /// The full id text, prefix included.
    var rawValue: String { get }
    /// Wraps text without validating it. Use `init?(_:)` for untrusted input.
    init(unchecked rawValue: String)
}

extension PrefixedID {
    /// Parses and validates an id, returning nil when the prefix or the ULID is wrong.
    public init?(_ description: String) {
        let parts = description.split(
            separator: "_", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2, parts[0] == Self.prefix, ULID.isValid(parts[1]) else {
            return nil
        }
        self.init(unchecked: description)
    }

    /// A new id stamped with the given time, or with the latest time already used if that is
    /// later, so ids stay in creation order.
    public static func generate(at date: Date = Date()) -> Self {
        generate(at: date, using: ULID.shared)
    }

    /// A new id from the given generator. Tests that check the encoded time use their own.
    static func generate(at date: Date, using generator: ULID.Generator) -> Self {
        Self(unchecked: "\(prefix)_\(generator.make(at: date))")
    }

    public var description: String { rawValue }

    /// The time encoded in the id.
    public var date: Date? { ULID.date(of: rawValue.dropFirst(Self.prefix.count + 1)) }

    public static func < (lhs: Self, rhs: Self) -> Bool { lhs.rawValue < rhs.rawValue }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        let text = try container.decode(String.self)
        guard let id = Self(text) else {
            throw DecodingError.dataCorruptedError(
                in: container, debugDescription: "Not a valid \(Self.prefix)_ id: \(text)")
        }
        if let reading = decoder.userInfo[IDReading.key] as? IDReading {
            self = Self(unchecked: reading.read(id.rawValue))
        } else {
            self = id
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }
}

/// Put into a decoder's `userInfo`: every id that is decoded is read as what this makes of it.
public struct IDReading: Sendable {
    public static let key = CodingUserInfoKey(rawValue: "squurl.idReading")!
    let read: @Sendable (String) -> String

    public init(_ read: @escaping @Sendable (String) -> String) { self.read = read }
}

/// A saved item (image, video, link, post...).
public struct ItemID: PrefixedID {
    public static let prefix = "itm"
    public let rawValue: String
    public init(unchecked rawValue: String) { self.rawValue = rawValue }
}

/// A collection of items.
public struct CollectionID: PrefixedID {
    public static let prefix = "col"
    public let rawValue: String
    public init(unchecked rawValue: String) { self.rawValue = rawValue }
}

/// A tag.
public struct TagID: PrefixedID {
    public static let prefix = "tag"
    public let rawValue: String
    public init(unchecked rawValue: String) { self.rawValue = rawValue }
}

/// A board (an infinite canvas).
public struct BoardID: PrefixedID {
    public static let prefix = "brd"
    public let rawValue: String
    public init(unchecked rawValue: String) { self.rawValue = rawValue }
}

/// A node on a board.
public struct NodeID: PrefixedID {
    public static let prefix = "nod"
    public let rawValue: String
    public init(unchecked rawValue: String) { self.rawValue = rawValue }
}

/// A detail of an item's picture.
public struct DetailID: PrefixedID {
    public static let prefix = "det"
    public let rawValue: String
    public init(unchecked rawValue: String) { self.rawValue = rawValue }
}

/// A kept search.
public struct SearchID: PrefixedID {
    public static let prefix = "sch"
    public let rawValue: String
    public init(unchecked rawValue: String) { self.rawValue = rawValue }
}

/// A client of the core: the app itself, a paired agent, the extension or the CLI.
public struct ClientID: PrefixedID {
    public static let prefix = "cli"
    public let rawValue: String
    public init(unchecked rawValue: String) { self.rawValue = rawValue }
}

/// One entry in the activity log: one mutation with its inverse.
public struct ActivityID: PrefixedID {
    public static let prefix = "act"
    public let rawValue: String
    public init(unchecked rawValue: String) { self.rawValue = rawValue }
}

/// A group of activities that undo together, such as one agent session or one bulk action.
public struct BatchID: PrefixedID {
    public static let prefix = "bat"
    public let rawValue: String
    public init(unchecked rawValue: String) { self.rawValue = rawValue }
}

/// A library: one `.squurllibrary` package.
public struct LibraryID: PrefixedID {
    public static let prefix = "lib"
    public let rawValue: String
    public init(unchecked rawValue: String) { self.rawValue = rawValue }
}
