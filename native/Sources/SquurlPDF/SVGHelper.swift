import Darwin
import Foundation
import SquurlIngest
import Synchronization
import WebKit

/// The helper that draws SVGs: `squurl`, started by Squurl with a word of its own (`PDFTool`). It
/// draws one after another in a web view that belongs to no window, until its line is closed. The
/// drawing is done by processes of WebKit's that belong to this one alone, and macOS ends them with
/// it, also at their work: so whatever an SVG does, it ends here (docs/adr/0016).
///
/// It ends itself when it and they take more memory or time than they may, and when Squurl is gone.
public enum SVGHelper {
    /// Never returns when this process was started to be the helper; otherwise does nothing.
    @MainActor public static func runIfAsked() {
        let arguments = CommandLine.arguments
        guard arguments.count == 4, arguments[1] == SVGWire.word,
            let role = PDFWire.Role(rawValue: arguments[2]),
            let megabytes = Int(arguments[3]), megabytes > 0
        else { return }
        // Started by hand, it has nobody to talk to.
        var facts = stat()
        guard fstat(PDFWire.line, &facts) == 0, facts.st_mode & S_IFMT == S_IFSOCK else {
            exit(64)
        }
        PDFHelper.endPlainly()
        pthread_set_qos_class_self_np(
            role == .calm ? QOS_CLASS_UTILITY : QOS_CLASS_USER_INITIATED, 0)
        // WebKit makes an application of every program. This one is never seen as one: no icon in
        // the Dock, no menu bar, no window, and it can take the keys from nobody.
        NSApplication.shared.setActivationPolicy(.prohibited)
        let family = Family(limit: UInt64(megabytes) << 20)
        let drawer = SVGDrawer(family)
        PDFHelper.answer(0, SVGWire.greeting)
        let listener = Thread { listen(drawer, family) }
        listener.qualityOfService = role == .calm ? .utility : .userInitiated
        listener.start()
        CFRunLoopRun()
        exit(0)
    }

    /// The line is read on a thread of its own, since WebKit wants the main one to itself.
    private static func listen(_ drawer: SVGDrawer, _ family: Family) {
        while let head = heard(PDFWire.questionBytes), let asked = SVGAsk.read(head),
            let file = heard(asked.file)
        {
            family.begins(limit: asked.limit)
            let done = DispatchSemaphore(value: 0)
            CFRunLoopPerformBlock(CFRunLoopGetMain(), CFRunLoopMode.commonModes.rawValue) {
                MainActor.assumeIsolated {
                    drawer.answer(asked.ask, file) { said in
                        family.ends()
                        PDFHelper.answer(
                            said == nil ? PDFWire.Status.unreadable : PDFWire.Status.answered,
                            said ?? Data())
                        done.signal()
                    }
                }
            }
            CFRunLoopWakeUp(CFRunLoopGetMain())
            done.wait()
        }
        // Not `exit`: that takes WebKit apart while its threads run.
        _exit(0)
    }

    private static func heard(_ count: Int) -> Data? {
        guard count > 0 else { return Data() }
        var bytes = Data(count: count)
        let got = bytes.withUnsafeMutableBytes {
            recv(PDFWire.line, $0.baseAddress, count, MSG_WAITALL)
        }
        return got == count ? bytes : nil
    }
}

/// This process and those WebKit started for it, looked at every 5 ms while an SVG is drawn.
///
/// WebKit says which they are by two names it does not promise to keep. Where one is missing nothing
/// can be measured: then the time alone is held to, and it is a short one.
final class Family: Sendable {
    private struct Watched {
        /// WebKit's process for the page, and its one for the graphics card.
        var others: [pid_t] = []
        var until: UInt64?
        var limit: Duration = .zero
        /// The processor time each had had when this SVG's turn began, or when it joined.
        var before: [pid_t: Duration] = [:]
    }
    private let watched = Mutex(Watched())
    private let began = DispatchSemaphore(value: 0)
    private let memory: UInt64

    static let page = "_webProcessIdentifier"
    static let graphics = "_gpuProcessIdentifier"
    static let canMeasure = [page, graphics].allSatisfy {
        WKWebView.instancesRespond(to: NSSelectorFromString($0))
    }
    /// The longest an SVG may take where nothing can be measured.
    static let blindLimit: Duration = .seconds(3)

    init(limit memory: UInt64) {
        self.memory = memory
        let squurl = getppid()
        let thread = Thread { [self] in
            while true {
                began.wait()
                while let now = watched.withLock({ $0.until == nil ? nil : $0 }) {
                    if getppid() != squurl { _exit(0) }
                    look(now)
                    usleep(5000)
                }
            }
        }
        thread.qualityOfService = .userInteractive
        thread.start()
    }

    func begins(limit: Duration) {
        let limit = Self.canMeasure ? limit : min(limit, Self.blindLimit)
        watched.withLock {
            $0.until = Self.now + UInt64(limit / .nanoseconds(1))
            $0.limit = limit
            $0.before = [:]
            for process in [getpid()] + $0.others { $0.before[process] = Self.worked(process) }
        }
        began.signal()
    }

    var members: [pid_t] { watched.withLock { $0.others } }

    func ends() { watched.withLock { $0.until = nil } }

    /// Who they are now. The one for the graphics card may come late, but never change at work: then
    /// the SVG brought it down.
    func are(page: pid_t, graphics: pid_t) {
        let isLost = watched.withLock { watched in
            let before = watched.others.last ?? 0
            let now = [page, graphics]
            guard watched.others != now else { return false }
            for new in now where !watched.others.contains(new) {
                watched.before[new] = Self.worked(new)
            }
            watched.others = now
            return watched.until != nil && before > 0 && graphics != before
        }
        if isLost { _exit(PDFWire.broughtDown) }
    }

    private func look(_ now: Watched) {
        var usage = rusage_info_v2()
        let all = [getpid()] + now.others
        let taken = all.reduce(UInt64(0)) {
            $0 + (Self.usage($1, &usage) ? usage.ri_phys_footprint : 0)
        }
        if taken > memory { _exit(PDFWire.outOfMemory) }
        guard let until = now.until, Self.now > until else { return }
        // Half of the time with a processor: less is this Mac's doing, not the file's.
        let had = all.reduce(Duration.zero) {
            $0 + Self.worked($1) - (now.before[$1] ?? .zero)
        }
        _exit(Self.canMeasure && had * 2 >= now.limit ? SVGWire.tooSlow : SVGWire.starved)
    }

    /// Time this Mac has been awake, so that a sleep in the middle counts for nothing.
    private static var now: UInt64 { clock_gettime_nsec_np(CLOCK_UPTIME_RAW) }

    private static func usage(_ process: pid_t, _ usage: inout rusage_info_v2) -> Bool {
        process > 0
            && withUnsafeMutablePointer(to: &usage) {
                $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) {
                    proc_pid_rusage(process, RUSAGE_INFO_V2, $0)
                }
            } == 0
    }

    /// The processor time a process has had.
    private static func worked(_ process: pid_t) -> Duration {
        var (base, facts) = (mach_timebase_info(), rusage_info_v2())
        guard mach_timebase_info(&base) == KERN_SUCCESS, usage(process, &facts) else {
            return .zero
        }
        let ticks = Double(facts.ri_user_time + facts.ri_system_time)
        return .nanoseconds(Int64(ticks * Double(base.numer) / Double(base.denom)))
    }
}
