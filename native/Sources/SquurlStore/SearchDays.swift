import Foundation
import SquurlModels

/// The days a kept search asks for, as the two bounds of a filter (packages/api/README.md, "Kept
/// searches"). It reckons as `packages/api/src/search-days.ts` does, step for step and not by a
/// `Calendar`, and both are held to `conformance/day-pairs.json`.
///
/// A day is `yyyy-MM-dd` where the library is open. A bound that is nil is open.
enum SearchDays {
    typealias Bounds = (after: Date?, before: Date?)

    /// The ends of what `isDay` admits. Nothing was added before the one or after the other, and
    /// what lies past them is no timestamp, so they leave their end open.
    private static let first = "0001-01-01"
    private static let last = "9999-12-31"

    /// Chosen days, `to` included; one before `from` is swapped with it.
    static func bounds(from: String?, to: String?, in zone: TimeZone) -> Bounds {
        var (from, to) = (from, to)
        if let start = from, let end = to, end < start { (from, to) = (end, start) }
        let after = from.flatMap { $0 <= first ? nil : start(of: $0, in: zone) }
        let before = to.flatMap { $0 >= last ? nil : start(of: adding(1, to: $0), in: zone) }
        // The contract's bound is strict: an item added as the day starts is in it.
        return (after.map { $0.addingTimeInterval(-0.001) }, before)
    }

    /// The days of a range that goes by today.
    static func bounds(_ range: API.SearchRange, at now: Date, in zone: TimeZone) -> Bounds {
        let today = day(of: now.addingTimeInterval(offset(at: now, in: zone)))
        let year = Int(today.prefix(4)) ?? 1
        let (from, to): (String?, String?) =
            switch range {
            case .today: (today, nil)
            case .last7Days: (adding(-6, to: today), nil)
            case .last30Days: (adding(-29, to: today), nil)
            case .thisYear: ("\(today.prefix(4))-01-01", nil)
            case .beforeThisYear: (nil, "\(padded(year - 1))-12-31")
            }
        return bounds(from: from, to: to, in: zone)
    }

    /// Whether the text names a day that is in the calendar.
    static func isDay(_ text: String) -> Bool { text >= first && wall(text) != nil }

    /// The instant a day starts. One whose midnight does not exist in the zone starts at its first
    /// local moment; one whose midnight comes twice at the first.
    private static func start(of day: String, in zone: TimeZone) -> Date? {
        guard let wall = wall(day) else { return nil }
        return [-36.0, 0, 36].compactMap { hours -> Date? in
            // The zone's offset near that day; the days around it have the other one of a change.
            let near = wall.addingTimeInterval(hours * 3600)
            let start = wall.addingTimeInterval(-offset(at: near, in: zone))
            return start.addingTimeInterval(offset(at: start, in: zone)) >= wall ? start : nil
        }.min()
    }

    private static func offset(at date: Date, in zone: TimeZone) -> TimeInterval {
        TimeInterval(zone.secondsFromGMT(for: date))
    }

    /// The day's midnight as if the zone were Greenwich's.
    private static func wall(_ day: String) -> Date? { APITimestamp.parse("\(day)T00:00:00.000Z") }
    private static func day(of wall: Date) -> String {
        String(APITimestamp.format(wall).prefix(10))
    }

    private static func adding(_ days: Int, to day: String) -> String {
        wall(day).map { Self.day(of: $0.addingTimeInterval(TimeInterval(days) * 86_400)) } ?? day
    }

    private static func padded(_ year: Int) -> String {
        String(repeating: "0", count: max(0, 4 - String(year).count)) + String(year)
    }
}
