import Foundation
import SquurlIngest
import SquurlModels
import SquurlStore

/// What comes closest to a search that finds nothing (contract 1.1.0; packages/api/README.md, "What
/// comes closest"): which of its words are looked for and how a color word is judged. The store
/// finds and orders the items (`queryClosest`), and the mock core takes the same steps
/// (packages/core-mock/src/closest.ts).
enum Closest {
    /// A page of what comes closest to the words of a filter, and what is said of them.
    static func page(_ call: Call, _ filter: API.ItemFilter, after: PageCursor?, limit: Int)
        async throws -> (ItemPage, API.ClosestAnswer?)
    {
        let found = try await call.store.queryClosest(
            ItemFilter(filter, for: call.seer), words: words(filter.text ?? ""),
            enough: API.Limits.closestEnough, most: API.Limits.closestMax, after: after,
            limit: limit)
        return (
            found.page,
            found.words.map {
                API.ClosestAnswer(
                    words: $0.words, most: $0.most, missing: $0.missing, colors: $0.colors)
            }
        )
    }

    /// The first page of what comes closest, where a search goes on beyond the `page` it found; nil
    /// where that is the answer. It goes on when it found nothing, and for a color word also when only
    /// their descriptions gave what it found every word: a description names colors, and the pictures
    /// that have the color are to be found beside it as they are without one. Then its answer counts
    /// only when it has every word and a picture's color is among them.
    static func beyond(_ page: ItemPage, _ call: Call, _ filter: API.ItemFilter, limit: Int)
        async throws -> (ItemPage, API.ClosestAnswer?)?
    {
        if page.total > 0 {
            guard words(filter.text ?? "").contains(where: { $0.color != nil }) else { return nil }
            var others = ItemFilter(filter, for: call.seer)
            others.passesOverDescriptions = true
            guard try await call.store.queryLayout(others, limit: 1).total == 0 else { return nil }
        }
        let near = try await self.page(call, filter, after: nil, limit: limit)
        guard page.total > 0 else { return near }
        guard let says = near.1, says.most == says.words, !says.colors.isEmpty else { return nil }
        return near
    }

    /// The words of a search without the fillers, and without the single letters and digits that
    /// begin a word of nearly everything.
    static func words(_ text: String) -> [SoughtWord] {
        SearchWords.asked(text).compactMap { asked in
            if API.Limits.fillerWords.contains(asked.phrase) || isSingle(asked.phrase) {
                return nil
            }
            return SoughtWord(
                phrase: asked.phrase, typed: asked.typed,
                color: API.Limits.colorWords[asked.phrase].map(sought))
        }
    }

    private static func isSingle(_ phrase: String) -> Bool {
        guard phrase.utf8.count == 1, let byte = phrase.utf8.first else { return false }
        return (UInt8(ascii: "a")...UInt8(ascii: "z")).contains(byte)
            || (UInt8(ascii: "0")...UInt8(ascii: "9")).contains(byte)
    }

    private static func sought(_ color: Int) -> SoughtColor {
        let (lab, named) = (Colors.lab(color), NamedColor(color))
        return SoughtColor(condition: Colors.condition(color)) {
            distance(Palette.entries($0), from: lab, named: named)
        }
    }

    /// How far a picture without colors is from any, and how much further than it measures a color
    /// without a name is from one that has a name; in tenths.
    static let far = 10_000
    static let nameless = 100

    /// How far a palette is from a color, in tenths, however far that is: the nearest of its main
    /// colors and its vivid one. Somebody who says a color with a name means its hue, so lightness
    /// counts half, and a color that has none, the gray of a wall, is further than it measures.
    static func distance(_ palette: [API.PaletteEntry], from color: Colors.Lab, named: NamedColor)
        -> Int
    {
        let vivid = Colors.vividEntry(palette)
        let isHue = named.name != nil
        var nearest = far
        for (index, entry) in palette.enumerated()
        where entry.share >= API.Limits.colorMatchMinShare || index == vivid {
            let measured = Colors.tenths(
                color, Colors.lab(entry.color), lightness: isHue ? 2 : 1)
            let isPlain = isHue && NamedColor(entry.color).name == nil
            nearest = min(nearest, measured + (isPlain ? nameless : 0))
        }
        return nearest
    }
}
