import Foundation
import SquurlBench

// The bench's helper (native/App/scripts/bench.sh runs it; never shipped in the app):
//   squurl-bench art <folder> <count>              the first <count> pictures as JPEG files
//   squurl-bench fill <library> <count> [large]    fill a library to <count> items (BenchWriter),
//                                                  the first [large] of them large pictures
//   squurl-bench boards <folder>                   times the core with boards of 5,000 things and
//                                                  with 200 boards, on a library it makes there
//   squurl-bench years <library> <count> [<pictures>]
//                                                  a library as ten years leave it (BenchYears)
//   squurl-bench years-times <library> <lines> [<part of a name>...]
//                                                  times the core with a copy of one, which it
//                                                  changes, a JSON line for each figure
//   squurl-bench report <mode> <lines> <json>      the table, the JSON, and the exit code
//   squurl-bench memory <app pid> <launched>       with `lsappinfo list` on stdin: the footprint
//                                                  in MB of the app and its WebKit processes,
//                                                  summed and each named (what Activity Monitor
//                                                  shows), or why it is not measured

let arguments = Array(CommandLine.arguments.dropFirst())
func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data("squurl-bench: \(message)\n".utf8))
    exit(64)
}

switch (arguments.first, arguments.count) {
case ("art", 3):
    guard let count = Int(arguments[2]) else { fail("count is not a number") }
    let folder = URL(fileURLWithPath: arguments[1], isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    for index in 0..<count {
        guard let data = BenchArt.jpeg(BenchArt.spec(index)) else { fail("picture \(index)") }
        let title = BenchArt.text(index).title
        try data.write(to: folder.appending(path: "\(title).jpg"))
    }
case ("fill", 3), ("fill", 4):
    guard let count = Int(arguments[2]), let large = Int(arguments.count > 3 ? arguments[3] : "0")
    else { fail("count is not a number") }
    let library = URL(fileURLWithPath: arguments[1], isDirectory: true)
    let scratch = library.deletingLastPathComponent().appending(path: "fill-scratch")
    let started = ContinuousClock.now
    let added = try await BenchWriter.fill(
        library: library, count: count, large: large, scratch: scratch
    ) {
        FileHandle.standardError.write(Data("squurl-bench: \($0) items\n".utf8))
    }
    try? FileManager.default.removeItem(at: scratch)
    let seconds = (ContinuousClock.now - started) / .seconds(1)
    print("added \(added) items in \(String(format: "%.1f", seconds)) s")
case ("boards", 2):
    let folder = URL(fileURLWithPath: arguments[1], isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    for line in try await BenchBoards.run(in: folder) {
        let name = line.name.padding(toLength: 40, withPad: " ", startingAt: 0)
        let times = String(format: "%8.1f ms %8.1f ms", line.middle, line.slowest)
        let sizes = String(
            format: "%8.0f kB in %8.0f kB out", Double(line.request) / 1000,
            Double(line.response) / 1000)
        print(line.response > 0 ? "\(name) \(times) \(sizes)" : "\(name) \(times)")
    }
case ("years", 3), ("years", 4):
    guard let count = Int(arguments[2]) else { fail("count is not a number") }
    let library = URL(fileURLWithPath: arguments[1], isDirectory: true)
    let started = ContinuousClock.now
    try await BenchYears.make(
        library: library, count: count,
        pictures: arguments.count > 3
            ? URL(fileURLWithPath: arguments[3], isDirectory: true) : nil,
        scratch: library.deletingLastPathComponent().appending(path: "years-scratch")
    ) { line in
        let seconds = (ContinuousClock.now - started) / .seconds(1)
        FileHandle.standardError.write(
            Data("squurl-bench: \(line), \(String(format: "%.0f", seconds)) s\n".utf8))
    }
case ("years-times", 3...):
    let library = URL(fileURLWithPath: arguments[1], isDirectory: true)
    try await BenchYearsTimes(
        library: library, lines: URL(fileURLWithPath: arguments[2]),
        only: Array(arguments.dropFirst(3)),
        scratch: library.deletingLastPathComponent().appending(path: "years-scratch")
    ).run()
case ("report", 4):
    guard let mode = BenchReport.Mode(rawValue: arguments[1]) else { fail("unknown mode") }
    let text = try String(contentsOfFile: arguments[2], encoding: .utf8)
    let lines = text.split(separator: "\n").compactMap(BenchReport.Line.init)
    let result = BenchReport.make(mode: mode, lines: lines)
    print(BenchReport.table(result))
    try BenchReport.json(result).write(to: URL(fileURLWithPath: arguments[3]))
    exit(result.exitCode)
case ("memory", 3):
    guard let app = Int32(arguments[1]), let launched = Double(arguments[2]) else {
        fail("memory <app pid> <launched, seconds since 1970>")
    }
    let list = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
    let found: [(name: String, pid: Int32)]
    switch BenchHelpers.find(list: list, app: app, launched: launched, started: startTime) {
    case .success(let processes): found = processes
    case .failure(let reasons): fail(reasons.sentence)
    }
    var total = 0.0
    var parts: [String] = []
    for (name, pid) in found {
        var info = rusage_info_v4()
        let read = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) {
                proc_pid_rusage(pid, RUSAGE_INFO_V4, $0)
            }
        }
        // One process that cannot be read makes the whole figure unmeasured: never a part.
        guard read == 0 else { fail("\(name) (pid \(pid)) could not be read") }
        let megabytes = Double(info.ri_phys_footprint) / 1_048_576
        total += megabytes
        parts.append("\(name) \(String(format: "%.1f", megabytes))")
    }
    print("\(String(format: "%.1f", total))\t\(parts.joined(separator: ", "))")
default:
    fail(
        "usage: squurl-bench art <folder> <count> | fill <library> <count> | boards <folder> | years <library> <count> [<pictures>] | years-times <library> <lines> [<name>...] | report <mode> <lines> <json> | memory <app pid> <launched>"
    )
}

/// When a process started, in seconds since 1970; nil when it cannot be read.
func startTime(_ pid: Int32) -> Double? {
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    var name = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
    guard sysctl(&name, 4, &info, &size, nil, 0) == 0, size > 0 else { return nil }
    let start = info.kp_proc.p_un.__p_starttime
    return Double(start.tv_sec) + Double(start.tv_usec) / 1_000_000
}
