import Foundation

/// Where the time to the first screen went, for the smoke run's report: only that run makes one
/// (`ShellHost.times`). Every step is on the system clock, so the app's and the page's stand on one
/// line: the page gives its start on that clock (`performance.timeOrigin`) and the rest from there.
@MainActor
public final class FirstScreenTimes {
    struct Step: Sendable {
        var name: String
        var asked: Date
        var answered: Date?
    }

    /// The app asked its web view for the page.
    private(set) var loadAsked: Date?
    /// The interface's files, as the web view asked for them.
    private(set) var files: [Step] = []
    /// The page's requests, as they reached the app: a core request by its own command.
    private(set) var requests: [Step] = []
    private var told = false

    package init() {}

    func load() { loadAsked = .now }

    /// The page asked for a file; the returned call says it was handed over.
    func file(_ name: String) -> @MainActor () -> Void { begin(name, in: \.files) }

    /// A request reached the app; the returned call says it was answered.
    func request(_ command: String, _ payload: String) -> @MainActor () -> Void {
        guard !told else { return {} }
        if command == "shell.firstFrame" { told = true }
        return begin(Self.name(command, payload), in: \.requests)
    }

    private func begin(
        _ name: String, in list: ReferenceWritableKeyPath<FirstScreenTimes, [Step]>
    ) -> @MainActor () -> Void {
        let at = self[keyPath: list].count
        self[keyPath: list].append(Step(name: name, asked: .now))
        return { self[keyPath: list][at].answered = .now }
    }

    private struct Envelope: Decodable { var command: String }

    static func name(_ command: String, _ payload: String) -> String {
        guard command == CoreConnection.requestCommand else { return command }
        let core = try? JSONDecoder().decode(Envelope.self, from: Data(payload.utf8))
        return core?.command ?? command
    }

    /// The page's side, read once it has drawn.
    package struct Page: Decodable, Sendable {
        /// `performance.timeOrigin`, and moments counted from it, ms.
        var origin: Double
        var ran: Double
        var committed: Double?
        package var frame: Double?
    }

    package static let readPage = """
        (() => {
          const at = (name) => performance.getEntriesByName(name, "mark")[0]?.startTime ?? null;
          return JSON.stringify({
            origin: performance.timeOrigin,
            ran: performance.timing.domContentLoadedEventStart - performance.timeOrigin,
            committed: at("first-screen"), frame: at("first-screen-frame"),
          });
        })()
        """

    /// Every step in order, ms from the page's own start.
    package func line(_ page: Page) -> String {
        func ms(_ date: Date?) -> Int? {
            date.map { Int(($0.timeIntervalSince1970 * 1000 - page.origin).rounded()) }
        }
        let core = requests.filter { !$0.name.hasPrefix("shell.") }
        let scripts = files.filter { $0.name.hasSuffix(".js") }
        let steps: [(String, Int?)] = [
            ("the app asks for the page", ms(loadAsked)),
            ("the page starts", 0),
            ("its script is asked for", ms(scripts.first?.asked)),
            ("handed over", ms(scripts.first?.answered)),
            ("has run", Int(page.ran)),
            ("the core is asked", ms(core.first?.asked)),
            ("gives its first answer", ms(core.compactMap(\.answered).min())),
            ("the first screen is in the page", page.committed.map { Int($0) }),
            ("its frame", page.frame.map { Int($0) }),
            (
                "the next, and the app is told",
                ms(requests.last { $0.name == "shell.firstFrame" }?.asked)
            ),
        ]
        return steps.map { "\($0.0) \($0.1.map(String.init) ?? "?")" }.joined(separator: ", ")
            + " ms"
    }
}
