import Foundation
import SquurlModels

/// Library text is untrusted: an agent or a web page chose it. Everything printed from it goes
/// through here first, so a title cannot move the cursor, change colours, set the window title
/// or rewrite an earlier line.
enum Terminal {
    /// `text` for one line of human output: escape sequences (CSI, OSC, DCS and the rest) are
    /// removed whole, every other control character (C0, DEL, C1) and every line or paragraph
    /// separator becomes a space, and the characters nobody can see are removed by the one rule
    /// (`removeInvisible`), bidirectional overrides among them.
    static func clean(_ text: String) -> String {
        var out = String.UnicodeScalarView()
        var scalars = Array(text.unicodeScalars)[...]
        while let scalar = scalars.popFirst() {
            switch scalar.value {
            case 0x1B:
                skipEscape(after: scalar, in: &scalars)
            case 0x9B, 0x9D, 0x90, 0x98, 0x9E, 0x9F:
                // C1 introducers (CSI, OSC, DCS, SOS, PM, APC): drop the whole sequence.
                skipEscape(after: scalar, in: &scalars)
            case 0x00...0x1F, 0x7F...0x9F, 0x2028, 0x2029, 0x85:
                out.append(" ")
            default:
                out.append(scalar)
            }
        }
        return InvisibleText.removeInvisible(String(out))
    }

    /// Consumes the rest of an escape sequence that began with `start` (ESC or a C1 introducer).
    private static func skipEscape(
        after start: Unicode.Scalar, in scalars: inout ArraySlice<Unicode.Scalar>
    ) {
        var kind = start.value
        if kind == 0x1B {
            guard let next = scalars.popFirst() else { return }
            switch next {
            case "[": kind = 0x9B
            case "]": kind = 0x9D
            case "P": kind = 0x90
            case "X", "^", "_": kind = 0x98
            default:
                // Two-character sequences, and ESC plus intermediates then a final byte.
                var current = next
                while (0x20...0x2F).contains(current.value), let more = scalars.popFirst() {
                    current = more
                }
                return
            }
        }
        if kind == 0x9B {
            // Parameters and intermediates, then one final byte in 0x40...0x7E.
            while let next = scalars.popFirst() {
                if (0x40...0x7E).contains(next.value) || next.value < 0x20 { return }
            }
            return
        }
        // String sequences end at BEL, ST (ESC \ or 0x9C), or the end of the text.
        while let next = scalars.popFirst() {
            switch next.value {
            case 0x07, 0x9C: return
            case 0x1B:
                if scalars.first == "\\" { scalars.removeFirst() }
                return
            default: continue
            }
        }
    }

    /// JSON text for a terminal: JSON already escapes C0 controls inside strings; this escapes
    /// DEL, C1 controls, separators and bidirectional overrides too, which JSON allows raw.
    static func escapeJSON(_ json: String) -> String {
        var out = ""
        out.reserveCapacity(json.utf8.count)
        for scalar in json.unicodeScalars {
            switch scalar.value {
            case 0x7F...0x9F, 0x2028, 0x2029, 0x200E, 0x200F, 0x202A...0x202E, 0x2066...0x2069,
                0x061C:
                out += String(format: "\\u%04X", scalar.value)
            default:
                out.unicodeScalars.append(scalar)
            }
        }
        return out
    }
}
