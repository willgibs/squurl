import Foundation
import SquurlIPC
import SquurlMCP
import SquurlModels
import Synchronization

/// The command-line client (`docs/protocols/cli.md`): Core API commands over a `CoreLink` of
/// kind `cli`, results on `out`, problems on `err`, an exit code back. It never opens a library
/// and never starts the app.
struct CLI: Sendable {
    struct Output: Sendable {
        var json = false
        var quiet = false
        var out: @Sendable (String) -> Void = {
            print($0)
            fflush(stdout)
        }
        var err: @Sendable (String) -> Void = {
            FileHandle.standardError.write(Data(($0 + "\n").utf8))
        }
    }

    /// A failure already worded for a person, with its exit code.
    struct Failure: Error {
        var code: Int32
        var message: String
        var issues: [String] = []
        /// The ApiError as JSON, for `--json`.
        var error: Data?
        /// The answer was waited for in vain; the app may still be at it.
        var isTimeout = false
        /// Squurl itself is open, though this ended with 3.
        var isOpen = false

        init(
            code: Int32, message: String, issues: [String] = [], isOpen: Bool = false,
            error: [String: Any]? = nil
        ) {
            self.isOpen = isOpen
            self.code = code
            self.message = message
            self.issues = issues
            self.error = error.flatMap { try? JSONSerialization.data(withJSONObject: $0) }
        }
    }

    static let notOpen = "Squurl is not open. Open Squurl to continue."
    static let busy = "Squurl is busy; try again shortly."
    static let notPaired = "Squurl has not allowed the command line yet. Run `squurl pair`."
    static let pairingTimeout =
        "No answer in Squurl; the request stays in Settings › Agents. Run `squurl pair` again after allowing it."
    static let defaultScopes: [API.Scope] = [.read, .add, .organize]

    /// The sentence for a socket path no connection can use. A person's own Squurl falls back
    /// to the per-user temporary folder when the support folder's path is too long, so a person
    /// meets this only when that fallback is missing too, and has nothing to shorten: the line
    /// says what is wrong and asks nothing impossible. A debug build, whose paths come from
    /// `SQUURL_SUPPORT` or `SQUURL_SOCKET` and have no fallback, also says what to set.
    static let pathTooLong: String = {
        let line =
            "The command line cannot reach Squurl: the path to its socket is longer than macOS allows (103 bytes)."
        #if DEBUG
            return line
                + " Set \(DebugOverride.socket) to a shorter path, for the app and the command line alike."
        #else
            return line
        #endif
    }()

    let link: any CoreLink
    /// Set when no candidate socket path fits in `sun_path`; `connect` then says so.
    var socketProblem: String?
    var output = Output()
    /// Waits before the two retries of LIBRARY_LOCKED (cli.md, exit 9).
    var lockedRetries: [Duration] = [.milliseconds(500), .seconds(2)]
    /// How long RATE_LIMITED answers are waited out in all before the command fails (exit 9).
    var rateLimitPatience: Duration = .seconds(30)
    /// Every wait before a retry (a test passes its own).
    var sleep: @Sendable (Duration) async -> Void = { try? await Task.sleep(for: $0) }
    private let counter = Counter()

    init(link: any CoreLink, output: Output = Output(), socketProblem: String? = nil) {
        self.link = link
        self.socketProblem = socketProblem
        self.output = output
    }

    // MARK: Output

    func say(_ line: String) { if !output.quiet && !output.json { output.out(line) } }

    func printJSON(_ value: Any) {
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
        else { return }
        output.out(Terminal.escapeJSON(String(decoding: data, as: UTF8.self)))
    }

    /// Reports `failure` and returns its exit code.
    func report(_ failure: Failure) -> Int32 {
        if output.json {
            let error = failure.error.flatMap { try? JSONSerialization.jsonObject(with: $0) }
            printJSON(["error": error ?? Self.apiError("INTERNAL", failure.message)])
        }
        output.err(Terminal.clean(failure.message))
        for issue in failure.issues { output.err(Terminal.clean(issue)) }
        return failure.code
    }

    /// Runs `body`, turning a `Failure` into its report.
    func run(_ body: () async throws(Failure) -> Int32) async -> Int32 {
        do throws(Failure) {
            let code = try await body()
            await link.close()
            return code
        } catch {
            await link.close()
            return report(error)
        }
    }

    // MARK: Connecting and calling

    static var isBusy: Failure {
        Failure(code: 9, message: busy, error: apiError("LIBRARY_LOCKED", busy))
    }

    /// Connects as the paired command line, or fails as cli.md says.
    func connect() async throws(Failure) -> LinkSession {
        if let socketProblem {
            throw Failure(
                code: 3, message: socketProblem,
                error: Self.apiError("APP_NOT_RUNNING", socketProblem, reason: "path_too_long"))
        }
        switch await link.connect() {
        case .connected(let session): return session
        case .appNotRunning:
            throw Failure(
                code: 3, message: Self.notOpen,
                error: Self.apiError("APP_NOT_RUNNING", Self.notOpen))
        case .busy: throw Self.isBusy
        case .unpaired:
            throw Failure(
                code: 4, message: Self.notPaired,
                error: Self.apiError("ACCESS_DENIED", Self.notPaired, reason: "not_paired"))
        case .refused(let reason, let message): throw Self.refusal(reason, message)
        case .noLibrary(let why, let message): throw Self.noLibrary(why, message)
        }
    }

    /// `pathTooLong` when none of the paths a connection would try fits in `sun_path`.
    static func socketProblem(for location: SocketLocation) -> String? {
        location.candidates.contains { $0.utf8.count <= 103 } ? nil : pathTooLong
    }

    static func refusal(_ reason: String, _ message: String) -> Failure {
        Failure(
            code: 4, message: message, error: apiError("ACCESS_DENIED", message, reason: reason))
    }

    /// Squurl is open and no library is.
    static func noLibrary(_ why: LibraryMissing?, _ message: String) -> Failure {
        Failure(
            code: 3, message: message, isOpen: true,
            error: apiError(
                "APP_NOT_RUNNING", message, reason: why?.rawValue ?? "library_closed"))
    }

    static func apiError(_ code: String, _ message: String, reason: String? = nil) -> [String: Any]
    {
        var error: [String: Any] = ["code": code, "message": message]
        if let reason { error["details"] = ["reason": reason] }
        return error
    }

    /// Sends one command and returns its result. Each attempt is a new request with a new id;
    /// only a LIBRARY_LOCKED or RATE_LIMITED answer (the command did not run) is tried again,
    /// RATE_LIMITED after its `retryAfterMs` for at most `rateLimitPatience` in all. A dropped
    /// connection is never retried: for a write the message says it may have run.
    func call(_ command: String, _ params: [String: Any] = [:]) async throws(Failure) -> [String:
        Any]
    {
        var waits = lockedRetries[...]
        var waited = Duration.zero
        while true {
            let id = "cli-\(counter.next())"
            let body: [String: Any] = ["v": 1, "id": id, "command": command, "params": params]
            let envelope = (try? JSONSerialization.data(withJSONObject: body)) ?? Data()
            let response = await link.send(envelope)
            let object =
                (try? JSONSerialization.jsonObject(with: response)) as? [String: Any] ?? [:]
            if object["status"] as? String == "ok", let result = object["result"] as? [String: Any]
            {
                return result
            }
            let error =
                object["error"] as? [String: Any]
                ?? Self.apiError("INTERNAL", "Squurl sent an answer this tool cannot read.")
            let code = error["code"] as? String ?? "INTERNAL"
            if code == "LIBRARY_LOCKED" {
                let details = error["details"] as? [String: Any]
                let why = (details?["reason"] as? String).flatMap(LibraryMissing.init(rawValue:))
                // One that is missing does not come back for waiting; one that is about to open does.
                if why == nil || why == .moving, let wait = waits.popFirst() {
                    await sleep(wait)
                    continue
                }
                if let why { throw Self.noLibrary(why, why.message) }
            }
            if code == "RATE_LIMITED" {
                let details = error["details"] as? [String: Any]
                let ms = max((details?["retryAfterMs"] as? NSNumber)?.intValue ?? 100, 1)
                let wait = Duration.milliseconds(ms)
                if waited + wait <= rateLimitPatience {
                    waited += wait
                    await sleep(wait)
                    continue
                }
            }
            throw Self.failure(from: error, command: command)
        }
    }

    static func failure(from error: [String: Any], command: String) -> Failure {
        let code = error["code"] as? String ?? "INTERNAL"
        var message = error["message"] as? String ?? code
        let details = error["details"] as? [String: Any]
        let reason = details?["reason"] as? String
        let exit: Int32
        var isTimeout = false
        let writes = API.Commands.all.first { $0.name == command }?.mutates ?? true
        switch code {
        case "APP_NOT_RUNNING":
            exit = 3
            message =
                writes
                ? "The connection to Squurl closed before it answered, so `\(command)` may or may not have run. Check before trying again."
                : notOpen
        case "INTERNAL" where reason == "timeout" && writes:
            // The link gave up waiting and cancelled; the app may still have done it.
            exit = 1
            isTimeout = true
            message =
                "Squurl did not answer in time, so `\(command)` may or may not have run. Check before trying again."
        case "ACCESS_DENIED": exit = 4
        case "SCOPE_DENIED": exit = 5
        case "NOT_FOUND": exit = 6
        case "CONFLICT":
            exit = 7
            if let reason { message += " (\(reason))" }
        case "INVALID": exit = 8
        case "LIBRARY_LOCKED", "RATE_LIMITED": exit = 9
        case "UNKNOWN_COMMAND", "CURSOR_EXPIRED": exit = 10
        default: exit = 1
        }
        let issues = (error["issues"] as? [[String: Any]] ?? []).map { issue in
            let path = (issue["path"] as? [Any])?.map { "\($0)" }.joined(separator: ".") ?? ""
            let text = issue["message"] as? String ?? ""
            return path.isEmpty ? text : "\(path): \(text)"
        }
        var failure = Failure(code: exit, message: message, issues: issues, error: error)
        failure.isTimeout = isTimeout
        return failure
    }
}

/// Request ids for one invocation.
final class Counter: Sendable {
    private let value = Mutex(0)
    func next() -> Int {
        value.withLock {
            $0 += 1
            return $0
        }
    }
}
