import Foundation

/// Whether a preview's file is all there. The core writes previews as HEIC, PNG or JPEG (a GIF is let
/// through as a still). ImageIO fills a file that is cut short with gray instead of failing, and calls
/// it complete, so each must end where its format says it ends.
public enum WholePicture {
    /// `type` is ImageIO's word for what the bytes are.
    public static func holds(_ data: Data, type: String) -> Bool {
        let bytes = [UInt8](data)
        switch type {
        case "public.png":
            return bytes.count >= 12
                && Array(bytes.suffix(8)) == [0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82]
        case "public.jpeg":
            return Array(bytes.suffix(2)) == [0xFF, 0xD9]
        case "com.compuserve.gif":
            return bytes.last == 0x3B
        case "public.heic", "public.heif", "public.heics", "public.avci":
            return boxesFill(bytes)
        default:
            return false
        }
    }

    /// ISO base media boxes, end to end, exactly filling the file.
    private static func boxesFill(_ bytes: [UInt8]) -> Bool {
        func number(_ at: Int, _ count: Int) -> UInt64 {
            bytes[at..<(at + count)].reduce(0) { $0 << 8 | UInt64($1) }
        }
        var at = 0
        while at < bytes.count {
            guard bytes.count - at >= 8 else { return false }
            var size = number(at, 4)
            if size == 0 { return true }
            if size == 1 {
                guard bytes.count - at >= 16 else { return false }
                size = number(at + 8, 8)
            }
            guard size >= 8, size <= UInt64(bytes.count - at) else { return false }
            at += Int(size)
        }
        return true
    }
}
