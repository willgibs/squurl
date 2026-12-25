import Darwin
import Foundation
import Synchronization

/// Which file a PDF is, and which writing of it: one replaced outside Squurl is another.
struct PDFIdentity: Hashable, Sendable {
    let path: String
    let device: Int32
    let number: UInt64
    let size: Int64
    let changed: Int
    let changedNanoseconds: Int

    init?(_ url: URL) {
        var facts = stat()
        guard url.isFileURL, lstat(url.path, &facts) == 0, facts.st_mode & S_IFMT == S_IFREG
        else { return nil }
        path = url.path
        (device, number, size) = (facts.st_dev, facts.st_ino, facts.st_size)
        (changed, changedNanoseconds) = (facts.st_mtimespec.tv_sec, facts.st_mtimespec.tv_nsec)
    }

    /// Whether every byte can be read, and it is still this file then. Not so on a disk that was
    /// pulled out, for a file that is being replaced, or one that a service has yet to bring down.
    /// What the bytes say is not looked at.
    func isReadable(within limit: Duration) -> Bool {
        let file = open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard file >= 0 else { return false }
        defer { close(file) }
        let end = ContinuousClock.now + limit
        var piece = [UInt8](repeating: 0, count: 1 << 20)
        var left = size
        while left > 0 {
            let count = read(file, &piece, piece.count)
            guard count > 0, ContinuousClock.now < end else { return false }
            left -= Int64(count)
        }
        return left == 0 && PDFIdentity(URL(fileURLWithPath: path)) == self
    }
}

/// A helper that is running. It is given one file and is asked about that file only; it ends when
/// this is let go of, and by itself when Squurl is gone.
final class PDFChild: Sendable {
    /// Whether it says it stands behind the wall.
    let walled: Bool
    let pid: pid_t
    private let line: Int32
    private let tool: PDFTool
    /// How it ended, once that is known: then its number may be another process's.
    private let status = Mutex<Int32?>(nil)

    /// `reading`: the PDF; nil for the trial.
    init(
        _ tool: PDFTool, walled: Bool, as role: PDFWire.Role,
        limit megabytes: Int = PDFReader.megabytes,
        reading path: String?
    ) throws(PDFTrouble) {
        let start = try tool.start(walled: walled, as: role, limit: megabytes)
        let (line, other) = try Self.line()
        // On a pipe or a device this must not wait.
        let file =
            path.map { Self.raised(open($0, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)) } ?? -1
        let ready = line >= 0 && other >= 0 && (path == nil || file >= 0)
        var pid: pid_t = 0
        let error = ready ? Self.spawn(start, &pid, line: other, file: file) : errno
        // At once: held here, the helper's own end would never be heard.
        close(other)
        close(file)
        guard error == 0 else {
            close(line)
            throw Self.without(ready ? "it did not start" : "no file for it", error)
        }
        var patience = timeval(tv_sec: 10, tv_usec: 0)
        setsockopt(line, SOL_SOCKET, SO_SNDTIMEO, &patience, socklen_t(MemoryLayout<timeval>.size))
        self.line = line
        self.pid = pid
        self.tool = tool
        // Its greeting: that it is the helper this app knows, and whether it is behind the wall.
        let said = Result { () throws(Silence) in
            try Self.hear(on: line, most: 64, until: Self.now + tool.startLimit)
        }
        guard case .success(let greeting) = said, greeting.bytes == tool.greeting else {
            self.walled = false
            end(gone: true)
            if case .failure(.tooSlow) = said { throw .tooSlow }
            throw .noHelper("it is not the one this Squurl knows")
        }
        self.walled = greeting.status == 1
    }

    deinit {
        end()
        close(line)
    }

    /// The answer's status and bytes. After anything thrown the helper is of no more use.
    func answer(_ ask: PDFAsk, most: Int, limit: Duration) throws(PDFTrouble) -> (
        status: Int32, bytes: Data
    ) {
        try answer(ask.bytes, most: most, limit: tool.limit(ask, limit))
    }

    func answer(_ question: Data, most: Int, limit: Duration) throws(PDFTrouble) -> (
        status: Int32, bytes: Data
    ) {
        let before = processorTime
        do throws(Silence) {
            guard say(question) else { throw .gone }
            return try Self.hear(on: line, most: most, until: Self.now + limit)
        } catch {
            let worked = processorTime - before
            let status = end(gone: error == .gone)
            switch error {
            case .gone: throw trouble(status)
            // One that had little of the processor was kept by this Mac or its disk, not by the PDF.
            case .tooSlow where worked < limit * tool.ownShare:
                throw .notNow("this Mac was too busy to read it in time")
            case .tooSlow: throw .tooSlow
            // Only a PDF that has taken it over makes it say what no helper says.
            case .nonsense: throw .ended(memory: false)
            }
        }
    }

    /// Whether all of it was taken. A helper that takes nothing for ten seconds is as good as gone.
    private func say(_ question: Data) -> Bool {
        question.withUnsafeBytes { bytes in
            var sent = 0
            while sent < bytes.count {
                let count = write(line, bytes.baseAddress! + sent, bytes.count - sent)
                if count < 0, errno == EINTR { continue }
                guard count > 0 else { return false }
                sent += count
            }
            return true
        }
    }

    /// What its end says. Any signal but those a program brings on itself came from outside: from
    /// macOS, or a person. It catches its own, but not on every thread.
    private func trouble(_ status: Int32) -> PDFTrouble {
        let (signal, code) = (status & 0x7F, status >> 8 & 0xFF)
        guard signal == 0 || PDFWire.ownSignals.contains(signal) else {
            return .notNow("it was stopped (signal \(signal))")
        }
        if signal == 0, code == PDFWire.noFile { return .notNow("it could not read the file") }
        if signal == 0, code == SVGWire.tooSlow { return .tooSlow }
        if signal == 0, code == SVGWire.starved {
            return .notNow("this Mac was too busy to draw it in time")
        }
        return .ended(memory: signal == 0 && code == PDFWire.outOfMemory)
    }

    /// How long it has had a processor to itself, all its threads together.
    var processorTime: Duration {
        var usage = rusage_info_v2()
        let got = withUnsafeMutablePointer(to: &usage) {
            $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) {
                proc_pid_rusage(pid, RUSAGE_INFO_V2, $0)
            }
        }
        var base = mach_timebase_info()
        guard got == 0, mach_timebase_info(&base) == KERN_SUCCESS else { return .zero }
        let ticks = Double(usage.ri_user_time + usage.ri_system_time)
        return .nanoseconds(Int64(ticks * Double(base.numer) / Double(base.denom)))
    }

    /// Ends it, if it runs. `gone`: it was ending by itself, so it is left a moment to say how.
    @discardableResult func end(gone: Bool = false) -> Int32 {
        status.withLock { known in
            if let known { return known }
            var status: Int32 = 0
            var left = gone ? 1000 : 0
            while left > 0, waitpid(pid, &status, WNOHANG) == 0 {
                usleep(1000)
                left -= 1
            }
            if !gone || left == 0 {
                kill(pid, SIGKILL)
                while waitpid(pid, &status, 0) == -1, errno == EINTR {}
            }
            known = status
            return status
        }
    }

    // MARK: Starting

    /// Too many processes or open files, or no memory, will pass.
    private static func without(_ what: String, _ error: Int32) -> PDFTrouble {
        let why = "\(what) (errno \(error))"
        return [EAGAIN, ENOMEM, EMFILE, ENFILE].contains(error) ? .notNow(why) : .noHelper(why)
    }

    /// Both ends of the line to a helper: Squurl's own and the one the helper gets.
    static func line() throws(PDFTrouble) -> (own: Int32, its: Int32) {
        var pair: [Int32] = [-1, -1]
        guard socketpair(AF_UNIX, SOCK_STREAM, 0, &pair) == 0 else {
            throw without("no socket", errno)
        }
        let size = socklen_t(MemoryLayout<Int32>.size)
        // Of macOS's own accord it holds 8 KB, and a page of 7 MB takes a thousand turns.
        var room: Int32 = 1 << 20
        // To write to a helper that is gone fails, and does not end Squurl. Said while both ends are
        // open: of a line whose other end is closed macOS takes no option any more, and a helper can
        // be gone as soon as it has greeted.
        var one: Int32 = 1
        for end in pair {
            setsockopt(end, SOL_SOCKET, SO_SNDBUF, &room, size)
            setsockopt(end, SOL_SOCKET, SO_RCVBUF, &room, size)
            guard setsockopt(end, SOL_SOCKET, SO_NOSIGPIPE, &one, size) == 0 else {
                let error = errno
                for end in pair { close(end) }
                throw without("no socket", error)
            }
        }
        // High, so that none of them is one of those the helper gets, and closed in every other
        // program Squurl may start meanwhile.
        return (raised(pair[0]), raised(pair[1]))
    }

    private static func raised(_ file: Int32) -> Int32 {
        guard file >= 0 else { return file }
        defer { close(file) }
        return fcntl(file, F_DUPFD_CLOEXEC, 10)
    }

    /// Starts it with what it needs and nothing more: no variable of this process's environment, and
    /// no open file but its line and the PDF. What macOS prints about a PDF goes nowhere.
    private static func spawn(
        _ start: PDFTool.Start, _ pid: inout pid_t, line: Int32, file: Int32
    ) -> Int32 {
        var actions: posix_spawn_file_actions_t?
        posix_spawn_file_actions_init(&actions)
        defer { posix_spawn_file_actions_destroy(&actions) }
        posix_spawn_file_actions_adddup2(&actions, line, PDFWire.line)
        posix_spawn_file_actions_addopen(&actions, 1, "/dev/null", O_WRONLY, 0)
        posix_spawn_file_actions_addopen(&actions, 2, "/dev/null", O_WRONLY, 0)
        if file >= 0 { posix_spawn_file_actions_adddup2(&actions, file, PDFWire.file) }
        var attributes: posix_spawnattr_t?
        posix_spawnattr_init(&attributes)
        defer { posix_spawnattr_destroy(&attributes) }
        // Signals as a new program expects them, whatever this process does with its own.
        var (all, none) = (sigset_t(), sigset_t())
        sigfillset(&all)
        sigemptyset(&none)
        posix_spawnattr_setsigdefault(&attributes, &all)
        posix_spawnattr_setsigmask(&attributes, &none)
        posix_spawnattr_setflags(
            &attributes,
            Int16(POSIX_SPAWN_CLOEXEC_DEFAULT | POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK))
        var arguments: [UnsafeMutablePointer<CChar>?] = start.arguments.map { strdup($0) } + [nil]
        defer { for argument in arguments { free(argument) } }
        var environment: [UnsafeMutablePointer<CChar>?] = [nil]
        return posix_spawn(
            &pid, start.program, &actions, &attributes, &arguments, &environment)
    }

    // MARK: Listening

    /// Why nothing was heard.
    enum Silence: Error { case gone, tooSlow, nonsense }

    /// Seconds this Mac has been awake, so that a sleep in the middle counts for nothing.
    private static var now: Duration {
        .nanoseconds(Int64(clock_gettime_nsec_np(CLOCK_UPTIME_RAW)))
    }

    /// One answer: its status and its bytes. Room is made for what has arrived, never for what is
    /// said to come.
    static func hear(on line: Int32, most: Int, until end: Duration) throws(Silence) -> (
        status: Int32, bytes: Data
    ) {
        var head = WireBytes(try hear(PDFWire.headBytes, on: line, until: end))
        guard let status = try? head.number(), let length = try? head.number(),
            (0...most).contains(length)
        else { throw .nonsense }
        return (Int32(clamping: status), try hear(length, on: line, until: end))
    }

    private static func hear(_ count: Int, on line: Int32, until end: Duration) throws(Silence)
        -> Data
    {
        var heard = Data()
        var piece = [UInt8](repeating: 0, count: min(max(count, 1), 262_144))
        while heard.count < count {
            let left = (end - now).components
            guard left.seconds >= 0, left.attoseconds >= 0 else { throw .tooSlow }
            var wait = pollfd(fd: line, events: Int16(POLLIN), revents: 0)
            let milliseconds = left.seconds * 1000 + left.attoseconds / 1_000_000_000_000_000 + 1
            let ready = poll(&wait, 1, Int32(clamping: milliseconds))
            if ready == 0 || (ready < 0 && errno == EINTR) { continue }
            let got = read(line, &piece, min(piece.count, count - heard.count))
            if got < 0, errno == EINTR { continue }
            guard ready > 0, got > 0 else { throw .gone }
            heard.append(contentsOf: piece[0..<got])
        }
        return heard
    }
}
