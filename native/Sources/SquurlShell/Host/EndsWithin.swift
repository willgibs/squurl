/// Runs `work` and waits for it to end, but never longer than `limit`; says whether it ended.
/// Work still running then is cancelled and left to itself.
///
/// Not a task group: a group returns only when every child has, so work that does not answer its
/// cancellation would hold the caller past any limit.
public func endsWithin(
    _ limit: Duration, _ work: @escaping @Sendable () async -> Void
) async -> Bool {
    let (ends, end) = AsyncStream.makeStream(of: Bool.self)
    let working = Task {
        await work()
        end.yield(true)
    }
    let clock = Task {
        try? await Task.sleep(for: limit)
        end.yield(false)
    }
    var first = ends.makeAsyncIterator()
    let ended = await first.next() ?? false
    working.cancel()
    clock.cancel()
    return ended
}
