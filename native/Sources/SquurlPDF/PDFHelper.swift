import Darwin
import Foundation
import SquurlIngest
import Synchronization

/// The helper's own side: `squurl`, started by Squurl with a word of its own (`PDFTool`), reads one
/// PDF and answers questions about it until its line is closed. Whatever a PDF does ends here.
///
/// It ends itself when it takes more memory than it may and when Squurl is gone. Its time is up to
/// Squurl, which ends it from outside. A crash becomes a plain exit, so macOS writes no report and
/// shows nothing.
public enum PDFHelper {
    /// Never returns when this process was started to be the helper; otherwise does nothing.
    public static func runIfAsked() {
        let arguments = CommandLine.arguments
        #if DEBUG
            let words = [PDFWire.word, PDFWire.unwatchedWord]
        #else
            let words = [PDFWire.word]
        #endif
        guard arguments.count == 4, words.contains(arguments[1]),
            let role = PDFWire.Role(rawValue: arguments[2]),
            let megabytes = Int(arguments[3]), megabytes > 0
        else { return }
        // Started by hand, it has nobody to talk to.
        var facts = stat()
        guard fstat(PDFWire.line, &facts) == 0, facts.st_mode & S_IFMT == S_IFSOCK else {
            exit(64)
        }
        run(
            as: role, limit: UInt64(megabytes) << 20, isWatched: arguments[1] == PDFWire.word)
    }

    private static func run(as role: PDFWire.Role, limit: UInt64, isWatched: Bool) -> Never {
        endPlainly()
        pthread_set_qos_class_self_np(
            role == .calm ? QOS_CLASS_UTILITY : QOS_CLASS_USER_INITIATED, 0)
        let watch = Watch(limit: limit, looks: isWatched)
        // PDFKit looks for its own program's bundle, and finds it while it is known already.
        _ = Bundle.main.bundleIdentifier
        // Where PDFs cannot be read at all, every one would seem to have brought its helper down.
        if role == .trial {
            watch.whileAtWork {
                if !PDFFile.readsItsOwn() { _exit(PDFWire.broughtDown) }
            }
        }
        answer(isWalled ? 1 : 0, PDFWire.greeting)
        let file = role == .trial ? Data() : bytes(atOnce: limit / 2)
        var pdf: PDFFile?
        while let ask = question() {
            watch.whileAtWork {
                autoreleasepool {
                    let known = pdf ?? PDFFile(file)
                    pdf = known
                    let said = known.answer(ask)
                    watch.lookBack()
                    answer(
                        said == nil ? PDFWire.Status.unreadable : PDFWire.Status.answered,
                        said ?? Data())
                }
            }
        }
        exit(0)
    }

    /// Whether the wall is up: a file that everyone may read, and the wall does not name, is out of
    /// reach.
    private static var isWalled: Bool {
        let file = open("/etc/hosts", O_RDONLY | O_CLOEXEC)
        guard file >= 0 else { return errno == EPERM }
        close(file)
        return false
    }

    /// The PDF, read from the disk as it is needed. One cut short meanwhile ends the helper, and so
    /// does one whose bytes are not to be had. An empty file is a PDF macOS cannot read.
    ///
    /// `atOnce`: the most that is read in one go, from a disk (some on a network) that cannot give a
    /// file bit by bit.
    private static func bytes(atOnce: UInt64) -> Data {
        var facts = stat()
        guard fstat(PDFWire.file, &facts) == 0, facts.st_mode & S_IFMT == S_IFREG else {
            _exit(PDFWire.noFile)
        }
        guard facts.st_size > 0 else { return Data() }
        if let start = mmap(nil, Int(facts.st_size), PROT_READ, MAP_PRIVATE, PDFWire.file, 0),
            start != MAP_FAILED
        {
            return Data(bytesNoCopy: start, count: Int(facts.st_size), deallocator: .none)
        }
        let file = FileHandle(fileDescriptor: PDFWire.file, closeOnDealloc: false)
        guard UInt64(facts.st_size) <= atOnce, let all = try? file.readToEnd(),
            all.count == Int(facts.st_size)
        else { _exit(PDFWire.noFile) }
        return all
    }

    // MARK: The line

    private static func question() -> PDFAsk? {
        var bytes = [UInt8](repeating: 0, count: PDFWire.questionBytes)
        guard recv(PDFWire.line, &bytes, bytes.count, MSG_WAITALL) == bytes.count else {
            return nil
        }
        return PDFAsk(Data(bytes))
    }

    /// Ends when nobody listens any more.
    static func answer(_ status: Int32, _ bytes: Data) {
        var head = Data()
        head.add(Int(status), bytes.count)
        for part in [head, bytes] {
            part.withUnsafeBytes { part in
                var sent = 0
                while sent < part.count {
                    let count = write(
                        PDFWire.line, part.baseAddress! + sent, part.count - sent)
                    guard count > 0 else { exit(0) }
                    sent += count
                }
            }
        }
    }

    // MARK: Ending

    /// A PDF that makes macOS fall over ends this process as an exit does. On a stack of its own:
    /// what is used up is often the stack.
    static func endPlainly() {
        var none = rlimit(rlim_cur: 0, rlim_max: 0)
        setrlimit(RLIMIT_CORE, &none)
        signal(SIGPIPE, SIG_IGN)
        let size = 65_536
        var stack = stack_t(ss_sp: malloc(size), ss_size: size, ss_flags: 0)
        sigaltstack(&stack, nil)
        for number in PDFWire.ownSignals {
            var action = sigaction()
            action.__sigaction_u.__sa_handler = { _ in _exit(PDFWire.broughtDown) }
            action.sa_flags = SA_ONSTACK
            sigaction(number, &action, nil)
        }
    }
}

/// Looks at this process's memory every 5 ms while it is at work, and whether Squurl is still there.
/// Nothing inside a reading PDFKit could, and nobody outside would once Squurl has been killed. What
/// came and went between two looks is found before the answer goes out (`lookBack`).
private final class Watch: Sendable {
    private let limit: UInt64
    private let atWork = Atomic(false)
    private let began = DispatchSemaphore(value: 0)

    /// `looks`: false only in a test, as if every look came too late.
    init(limit: UInt64, looks: Bool) {
        self.limit = limit
        guard looks else { return }
        let squurl = getppid()
        let thread = Thread { [self] in
            while true {
                began.wait()
                while atWork.load(ordering: .relaxed) {
                    if Self.memory().now > limit { _exit(PDFWire.outOfMemory) }
                    if getppid() != squurl { _exit(0) }
                    usleep(5000)
                }
            }
        }
        thread.qualityOfService = .userInteractive
        thread.start()
    }

    func whileAtWork(_ body: () -> Void) {
        atWork.store(true, ordering: .relaxed)
        began.signal()
        body()
        atWork.store(false, ordering: .relaxed)
    }

    /// Ends the process when it took more at any time than it may.
    func lookBack() {
        if Self.memory().most > limit { _exit(PDFWire.outOfMemory) }
    }

    /// What Activity Monitor calls its memory, and the most it has been.
    private static func memory() -> (now: UInt64, most: UInt64) {
        var facts = task_vm_info_data_t()
        var count = mach_msg_type_number_t(
            MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let result = withUnsafeMutablePointer(to: &facts) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        guard result == KERN_SUCCESS else { return (0, 0) }
        return (facts.phys_footprint, UInt64(max(0, facts.ledger_phys_footprint_peak)))
    }
}
