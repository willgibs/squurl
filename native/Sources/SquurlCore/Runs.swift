import Foundation
import SquurlModels
import SquurlStore

/// Runs of screenshots (packages/api/README.md, "Runs of screenshots"). The mock core takes the same
/// steps (packages/core-mock/src/runs.ts); `conformance/screenshot-names.json` holds names with the
/// time each says, which both cores' unit tests read.
enum Runs {
    static func answer(_ call: Call, _ params: API.ItemsRunsParams) async throws
        -> API.ItemsRunsResult
    {
        let dated = try await call.store.datedPictures(
            ItemFilter(params.filter ?? API.ItemFilter(), for: call.seer))
        return API.ItemsRunsResult(
            runs: of(dated).map { run in
                API.ItemRun(
                    rows: run.shots.map {
                        let row = $0.picture.row
                        return API.LayoutRow(
                            id: row.id, width: row.width, height: row.height,
                            color: row.placeholder.map(Int.init))
                    }, app: run.app)
            })
    }

    struct Shot {
        var picture: DatedPicture
        /// By the clock on the wall, in seconds.
        var at: Int
    }

    struct Run {
        var shots: [Shot]
        /// The app they all show, where a name for it is known.
        var app: String?
    }

    /// The runs among these pictures, the one with the newest screenshot first.
    static func of(_ pictures: [DatedPicture]) -> [Run] {
        var byApp: [String?: [Shot]] = [:]
        for picture in pictures {
            guard let at = takenAt(picture.fileName) else { continue }
            let name = picture.source?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            byApp[name.isEmpty ? nil : name, default: []].append(Shot(picture: picture, at: at))
        }
        var runs: [Run] = []
        for (app, shots) in byApp {
            var run: [Shot] = []
            for shot in shots.sorted(by: isBefore) {
                if let last = run.last, shot.at - last.at > API.Limits.runGapSeconds {
                    if run.count > 1 { runs.append(Run(shots: run, app: app)) }
                    run = []
                }
                run.append(shot)
            }
            if run.count > 1 { runs.append(Run(shots: run, app: app)) }
        }
        runs.sort { isBefore($1.shots[$1.shots.count - 1], $0.shots[$0.shots.count - 1]) }
        var items = 0
        return Array(
            runs.prefix { run in
                items += run.shots.count
                return items <= API.Limits.runItemsMax
            })
    }

    /// As they were taken; of one second, as they were added.
    private static func isBefore(_ a: Shot, _ b: Shot) -> Bool {
        if a.at != b.at { return a.at < b.at }
        let (one, other) = (a.picture, b.picture)
        if one.addedAt != other.addedAt { return one.addedAt < other.addedAt }
        return one.row.id.rawValue < other.row.id.rawValue
    }

    // MARK: The name

    private static let names = API.Limits.screenshotNames.map(scalars)
    /// The words for the half of the day that stand before a time, and whether each is the first.
    private static let halves: [([Unicode.Scalar], isMorning: Bool)] = [
        ("上午", true), ("下午", false), ("오전", true), ("오후", false), ("午前", true), ("午後", false),
    ].map { (scalars($0.0), isMorning: $0.1) }

    private static func scalars(_ text: String) -> [Unicode.Scalar] {
        Array(text.precomposedStringWithCanonicalMapping.lowercased().unicodeScalars)
            .filter { $0 != "\u{ad}" }
    }

    /// What the name of a screenshot's file says of when it was taken, in seconds of the clock on the
    /// wall.
    struct Reading {
        var at: Int
        /// Whether the half of the day is certain: a word says it, or the hour does.
        var isCertain: Bool

        /// Each time the name can mean.
        var possible: [Int] {
            isCertain ? [at] : [at, at % 86400 < 43200 ? at + 43200 : at - 43200]
        }
    }

    /// As its file's name says it; nil for the name of anything else. A time with no word that is known
    /// for the half of the day is taken as it stands.
    static func takenAt(_ fileName: String) -> Int? { reading(fileName)?.at }

    static func reading(_ fileName: String) -> Reading? {
        let name = scalars(fileName)
        guard let date = firstDate(name) else { return nil }
        guard names.contains(where: { holds(name[..<date.start], $0) }) else { return nil }
        guard let time = firstTime(name[date.end...]) else { return nil }
        guard (1...12).contains(date.month), (1...31).contains(date.day) else { return nil }
        guard time.hour <= 23, time.minute <= 59, time.second <= 59 else { return nil }
        var hour = time.hour
        if let isMorning = time.isMorning, hour <= 12 { hour = hour % 12 + (isMorning ? 0 : 12) }
        return Reading(
            at: days(date.year, date.month, date.day) * 86400 + hour * 3600 + time.minute * 60
                + time.second,
            isCertain: time.isMorning != nil || !(1...12).contains(time.hour))
    }

    /// The first YYYY-MM-DD with no other digit at either end.
    private static func firstDate(_ name: [Unicode.Scalar])
        -> (start: Int, end: Int, year: Int, month: Int, day: Int)?
    {
        guard name.count >= 10 else { return nil }
        for start in 0...(name.count - 10) {
            guard start == 0 || digit(name[start - 1]) == nil else { continue }
            let end = start + 10
            guard end == name.count || digit(name[end]) == nil else { continue }
            guard name[start + 4] == "-", name[start + 7] == "-",
                let year = number(name[start..<(start + 4)]),
                let month = number(name[(start + 5)..<(start + 7)]),
                let day = number(name[(start + 8)..<end])
            else { continue }
            return (start, end, year, month, day)
        }
        return nil
    }

    private struct Time {
        var hour: Int
        var minute: Int
        var second: Int
        /// Nil where no word that is known says it.
        var isMorning: Bool?
    }

    /// The first H.MM.SS, or with colons, and the word before or after it for the half of the day.
    private static func firstTime(_ text: ArraySlice<Unicode.Scalar>) -> Time? {
        func isPoint(_ at: Int) -> Bool {
            at < text.endIndex && (text[at] == "." || text[at] == ":")
        }
        for start in text.indices {
            guard digit(text[start]) != nil else { continue }
            guard start == text.startIndex || digit(text[start - 1]) == nil else { continue }
            let point = isPoint(start + 1) ? start + 1 : start + 2
            let end = point + 6
            guard isPoint(point), isPoint(point + 3), end <= text.endIndex,
                end == text.endIndex || digit(text[end]) == nil,
                let hour = number(text[start..<point]),
                let minute = number(text[(point + 1)..<(point + 3)]),
                let second = number(text[(point + 4)..<end])
            else { continue }
            return Time(
                hour: hour, minute: minute, second: second,
                isMorning: before(text[..<start]) ?? after(text[end...]))
        }
        return nil
    }

    /// 下午3.07.12
    private static func before(_ text: ArraySlice<Unicode.Scalar>) -> Bool? {
        let word = text.last?.properties.isWhitespace == true ? text.dropLast() : text
        return halves.first { word.suffix($0.0.count).elementsEqual($0.0) }?.isMorning
    }

    /// 3.07.12 PM, or p.m.
    private static func after(_ text: ArraySlice<Unicode.Scalar>) -> Bool? {
        func skip(_ rest: ArraySlice<Unicode.Scalar>, _ what: (Unicode.Scalar) -> Bool)
            -> ArraySlice<Unicode.Scalar>
        {
            rest.first.map(what) == true ? rest.dropFirst() : rest
        }
        let isSpace = { (scalar: Unicode.Scalar) in scalar.properties.isWhitespace }
        let half = skip(text, isSpace)
        guard let letter = half.first, letter == "a" || letter == "p" else { return nil }
        let rest = skip(skip(half.dropFirst(), { $0 == "." }), isSpace)
        guard rest.first == "m" else { return nil }
        if let next = rest.dropFirst().first, ("a"..."z").contains(next) { return nil }
        return letter == "a"
    }

    private static func digit(_ scalar: Unicode.Scalar) -> Int? {
        ("0"..."9").contains(scalar) ? Int(scalar.value) - 48 : nil
    }

    private static func number(_ text: ArraySlice<Unicode.Scalar>) -> Int? {
        guard !text.isEmpty else { return nil }
        var value = 0
        for scalar in text {
            guard let digit = digit(scalar) else { return nil }
            value = value * 10 + digit
        }
        return value
    }

    private static func holds(_ text: ArraySlice<Unicode.Scalar>, _ word: [Unicode.Scalar]) -> Bool
    {
        guard text.count >= word.count else { return false }
        return (text.startIndex...(text.endIndex - word.count)).contains {
            text[$0..<($0 + word.count)].elementsEqual(word)
        }
    }

    /// Days from 1 January 1970 to a day of the Gregorian calendar. One past the month's end runs on
    /// into the next month.
    private static func days(_ year: Int, _ month: Int, _ day: Int) -> Int {
        // March is the year's first month here, so that a leap day is its last.
        let year = month <= 2 ? year - 1 : year
        let era = (year >= 0 ? year : year - 399) / 400
        let ofEra = year - era * 400
        let ofYear = (153 * (month + (month > 2 ? -3 : 9)) + 2) / 5 + day - 1
        return era * 146097 + ofEra * 365 + ofEra / 4 - ofEra / 100 + ofYear - 719468
    }
}
