/// Who a request is being answered for, for what takes long enough that they may be stopped
/// meanwhile. The service sets it around a request from a program on this Mac; the core asks it while
/// it works and before it leaves anything for them to read.
public enum Asking {
    /// Whether whoever asked may still be answered; nil when nobody can take that away (the app).
    @TaskLocal public static var stillAllowed: (@Sendable () -> Bool)?
}
