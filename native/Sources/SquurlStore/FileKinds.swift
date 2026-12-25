import Darwin
import Foundation
import UniformTypeIdentifiers

/// The first and the last bytes of a file: enough to tell what it is, however large it is. No
/// decoder runs on them, since whoever sent the file chose them.
public struct FileBytes: Sendable {
    static let headBytes = 1024
    static let tailBytes = 512

    let head: [UInt8]
    let tail: [UInt8]

    public init(_ data: Data) {
        head = [UInt8](data.prefix(Self.headBytes))
        tail = [UInt8](data.suffix(Self.tailBytes))
    }

    /// Nil when it is no regular file, or cannot be read.
    init?(descriptor: Int32) {
        var facts = stat()
        guard fstat(descriptor, &facts) == 0, facts.st_mode & S_IFMT == S_IFREG,
            let head = Self.read(descriptor, Self.headBytes, at: 0),
            let tail = Self.read(
                descriptor, Self.tailBytes, at: max(0, facts.st_size - off_t(Self.tailBytes)))
        else { return nil }
        (self.head, self.tail) = (head, tail)
    }

    /// Of the file itself, never of what a link at the path names. `downloading`: also of one that
    /// is in iCloud alone, which brings it down; otherwise nil for that.
    public init?(path: String, downloading: Bool = false) {
        let descriptor = open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard descriptor >= 0 else { return nil }
        defer { close(descriptor) }
        var facts = stat()
        guard fstat(descriptor, &facts) == 0,
            downloading || facts.st_flags & UInt32(SF_DATALESS) == 0
        else { return nil }
        self.init(descriptor: descriptor)
    }

    private static func read(_ descriptor: Int32, _ count: Int, at: off_t) -> [UInt8]? {
        var bytes = [UInt8](repeating: 0, count: count)
        let read = pread(descriptor, &bytes, count, at)
        return read < 0 ? nil : Array(bytes.prefix(read))
    }

    fileprivate func has(_ bytes: [UInt8], at: Int = 0) -> Bool {
        head.count >= at + bytes.count && head[at..<(at + bytes.count)].elementsEqual(bytes)
    }
    fileprivate func says(_ word: String, at: Int = 0) -> Bool { has(Array(word.utf8), at: at) }
    fileprivate func holds(_ word: String) -> Bool {
        Data(head).range(of: Data(word.utf8)) != nil
    }
}

/// What a file is by its bytes, which endings those bear out, and which files are opened from
/// Squurl. macOS chooses the app that opens a file by its ending alone, and some apps run what they
/// are given: so an ending is trusted only where the bytes say the same.
///
/// The endings are named here one by one, whatever types the apps on a Mac declare. One that is
/// missing costs a click in Finder; one too many could run a stranger's program.
public enum FileKinds {
    enum Kind { case picture, drawing, movie, sound, page, font, document, words, archive }

    /// A way for a file to begin.
    private struct Sign: Sendable {
        let kind: Kind
        /// What a file that begins so is called when its name does not say.
        let own: String?
        let endings: Set<String>
        let isIn: @Sendable (FileBytes) -> Bool

        init(
            _ kind: Kind, _ own: String?, _ endings: Set<String> = [],
            _ isIn: @escaping @Sendable (FileBytes) -> Bool
        ) {
            (self.kind, self.own, self.isIn) = (kind, own, isIn)
            self.endings = own.map { endings.union([$0]) } ?? endings
        }
    }

    // MARK: What is opened

    /// Whether a file of this ending and these bytes is handed to its app: pictures, movies, sound,
    /// PDFs, fonts and the documents designers keep. Everything else is shown in Finder.
    public static func opens(ending: String, _ bytes: FileBytes) -> Bool {
        let ending = ending.lowercased()
        guard let kind = kind(ofEnding: ending) else { return false }
        return openedSigns.contains { sign in
            guard sign.isIn(bytes) else { return false }
            // A PNG that a page called "photo.jpg" is a picture either way.
            return sign.kind == kind && isExchanged(kind) || sign.endings.contains(ending)
        }
    }

    /// Whether a file of this ending is opened, if its bytes say the same.
    public static func mayOpen(ending: String) -> Bool {
        kind(ofEnding: ending.lowercased()) != nil
    }

    /// The kind an ending names, when files of it are opened.
    private static func kind(ofEnding ending: String) -> Kind? {
        openedSigns.first { $0.endings.contains(ending) }?.kind
    }

    static var openedEndings: Set<String> {
        openedSigns.reduce(into: []) { $0.formUnion($1.endings) }
    }

    private static let openedSigns = signs.filter { $0.kind != .words && $0.kind != .archive }

    private static func isExchanged(_ kind: Kind) -> Bool {
        [.picture, .movie, .sound, .font].contains(kind)
    }

    // MARK: What a file is called

    /// The ending a file from elsewhere is stored under: the first of those that were said that its
    /// bytes bear out, else the one its bytes have, else one that no bytes can tell (`unsigned`),
    /// else none.
    static func ending(said: [String], _ bytes: FileBytes) -> String {
        if let borne = said.first(where: { bears($0, bytes) }) { return borne.lowercased() }
        let own = signs.first { $0.own != nil && $0.isIn(bytes) }
        // Some of them are a ZIP inside.
        if let own, own.kind != .archive { return own.own ?? "" }
        return said.map { $0.lowercased() }.first(where: unsigned.contains) ?? own?.own ?? ""
    }

    /// Kinds of file that designers keep, that begin in no way of their own and that run nothing.
    /// They are kept as they are called, so that their owner can open them from Finder, and are
    /// never opened from here, since nothing tells whether they are what they are called.
    static let unsigned: Set<String> = [
        // Shapes and scenes.
        "c4d", "skp", "3dm", "3ds", "obj", "mtl", "stl", "step", "stp", "iges", "igs", "ply", "dae",
        "abc", "gltf", "usd", "usda", "usdc", "dwg", "dxf", "f3d", "ztl", "spp", "sbsar",
        // Things that move.
        "lottie", "riv", "prproj", "mogrt", "srt", "vtt",
        // Colors, brushes and drawings.
        "aco", "act", "abr", "pat", "grd", "cube", "gpl", "clr", "tga", "drawio", "excalidraw",
        "penpot", "graffle", "xmp",
    ]

    /// Whether the bytes bear the ending out.
    public static func bears(_ ending: String, _ bytes: FileBytes) -> Bool {
        let ending = ending.lowercased()
        return signs.contains { $0.endings.contains(ending) && $0.isIn(bytes) }
    }

    // MARK: What is shown

    /// What the library has a picture of.
    public enum Shown: Sendable, Hashable { case picture, drawing, movie, page }

    /// What a file is shown as, and the ending it is kept under.
    public struct Look: Sendable, Hashable {
        public var kind: Shown
        public var ending: String
    }

    /// What a file from elsewhere is shown as; nil for a program, and for all that has no picture.
    public static func shown(_ said: String, _ bytes: FileBytes) -> Look? {
        guard !isProgram(ending: said, mime: nil, bytes) else { return nil }
        let ending = ending(said: [said], bytes)
        let kind: Shown? =
            switch signs.first(where: { $0.endings.contains(ending) && $0.isIn(bytes) })?.kind {
            case .picture?: .picture
            case .drawing?: .drawing
            case .movie?: .movie
            case .page?: .page
            default: nil
            }
        return kind.map { Look(kind: $0, ending: ending) }
    }

    // MARK: Signs

    private static let signs: [Sign] = [
        Sign(.picture, "png", ["apng"]) {
            $0.has([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        },
        Sign(.picture, "jpg", ["jpeg", "jpe", "jfif"]) { $0.has([0xFF, 0xD8, 0xFF]) },
        Sign(.picture, "gif") { $0.says("GIF87a") || $0.says("GIF89a") },
        Sign(.picture, "webp") { $0.says("RIFF") && $0.says("WEBP", at: 8) },
        // Most cameras write their raw pictures as a TIFF.
        Sign(
            .picture, "tiff",
            [
                "tif", "dng", "cr2", "nef", "nrw", "arw", "sr2", "srf", "pef", "srw", "3fr", "erf",
                "kdc",
            ]
        ) {
            $0.has([0x49, 0x49, 0x2A, 0]) || $0.has([0x4D, 0x4D, 0, 0x2A])
                || $0.has([0x49, 0x49, 0x2B, 0]) || $0.has([0x4D, 0x4D, 0, 0x2B])
        },
        Sign(.picture, nil, ["orf", "rw2", "raw", "crw", "raf", "x3f", "mrw"]) {
            $0.says("IIRO") || $0.says("IIRS") || $0.says("MMOR") || $0.has([0x49, 0x49, 0x55, 0])
                || $0.says("HEAPCCDR", at: 6) || $0.says("FUJIFILMCCD-RAW") || $0.says("FOVb")
                || $0.has([0, 0x4D, 0x52, 0x4D])
        },
        Sign(.picture, "avif") { brands($0).contains { ["avif", "avis"].contains($0) } },
        Sign(.picture, "cr3") { brands($0).contains("crx ") },
        Sign(.picture, "heic", ["heif", "heics", "hif"]) {
            brands($0).contains {
                ["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"].contains($0)
            }
        },
        Sign(.picture, "bmp", ["dib"]) { $0.says("BM") && $0.has([0, 0, 0, 0], at: 6) },
        Sign(.picture, "psd", ["psb"]) { $0.says("8BPS") },
        Sign(.picture, "ico") { $0.has([0, 0, 1, 0]) },
        Sign(.picture, "icns") { $0.says("icns") },
        Sign(.picture, "exr") { $0.has([0x76, 0x2F, 0x31, 0x01]) },
        Sign(.picture, "hdr") { $0.says("#?RADIANCE") || $0.says("#?RGBE") },
        Sign(.picture, "jp2", ["jpx", "jpf", "j2k"]) {
            $0.has([0, 0, 0, 0x0C, 0x6A, 0x50, 0x20, 0x20]) || $0.has([0xFF, 0x4F, 0xFF, 0x51])
        },
        Sign(.picture, "jxl") {
            $0.has([0, 0, 0, 0x0C, 0x4A, 0x58, 0x4C, 0x20]) || $0.has([0xFF, 0x0A])
        },
        // It has its sign at its end.
        Sign(.picture, "tga") {
            $0.tail.count >= 18 && $0.tail.suffix(18).starts(with: Array("TRUEVISION-XFILE".utf8))
        },

        Sign(.page, "pdf", ["ai"]) { $0.holds("%PDF-") },
        Sign(.document, "eps", ["ai", "epsf"]) {
            $0.says("%!PS") || $0.has([0xC5, 0xD0, 0xD3, 0xC6])
        },

        Sign(.movie, "mov", ["qt", "mp4", "m4v"]) { bytes in
            brands(bytes).first == "qt  "
                || ["moov", "mdat", "wide", "free", "skip", "pnot"].contains {
                    bytes.says($0, at: 4)
                }
        },
        Sign(.sound, "m4a", ["m4b"]) { ["M4A ", "M4B "].contains(brands($0).first ?? "") },
        Sign(.movie, "mp4", ["m4v", "mov", "3gp", "3g2", "f4v"]) {
            !brands($0).isEmpty && !isStill($0)
        },
        Sign(.movie, "mkv", ["webm"]) { $0.has([0x1A, 0x45, 0xDF, 0xA3]) },
        Sign(.movie, "avi") { $0.says("RIFF") && $0.says("AVI ", at: 8) },
        Sign(.movie, "flv") { $0.says("FLV") && $0.has([1], at: 3) },
        Sign(.movie, "wmv", ["asf"]) {
            $0.has([0x30, 0x26, 0xB2, 0x75, 0x8E, 0x66, 0xCF, 0x11])
        },
        Sign(.movie, "mpg", ["mpeg", "m2v"]) {
            $0.has([0, 0, 1, 0xBA]) || $0.has([0, 0, 1, 0xB3])
        },
        Sign(.movie, "ts", ["mts", "m2ts"]) {
            $0.has([0x47]) && $0.has([0x47], at: 188)
                || $0.has([0x47], at: 4) && $0.has([0x47], at: 196)
        },
        Sign(.movie, "ogv") { $0.says("OggS") && $0.holds("theora") },

        Sign(.sound, "ogg", ["oga", "opus"]) { $0.says("OggS") },
        Sign(.sound, "mp3") { $0.says("ID3") },
        Sign(.sound, nil, ["mp3", "aac"]) {
            $0.has([0xFF]) && $0.head.count > 1 && $0.head[1] & 0xE0 == 0xE0 && $0.head[1] != 0xFF
        },
        Sign(.sound, "wav", ["wave"]) {
            ($0.says("RIFF") || $0.says("RF64")) && $0.says("WAVE", at: 8)
        },
        Sign(.sound, "aiff", ["aif", "aifc"]) {
            $0.says("FORM") && ($0.says("AIFF", at: 8) || $0.says("AIFC", at: 8))
        },
        Sign(.sound, "flac") { $0.says("fLaC") },
        Sign(.sound, "caf") { $0.says("caff") },
        Sign(.sound, "mid", ["midi"]) { $0.says("MThd") },

        Sign(.font, "ttf") { $0.has([0, 1, 0, 0]) || $0.says("true") },
        Sign(.font, "otf") { $0.says("OTTO") },
        Sign(.font, "ttc", ["otc"]) { $0.says("ttcf") },
        Sign(.font, "woff") { $0.says("wOFF") },
        Sign(.font, "woff2") { $0.says("wOF2") },

        Sign(.document, "fig", ["jam"]) { $0.says("fig-kiwi") || $0.says("fig-jam.") },
        Sign(.document, "af", ["afphoto", "afdesign", "afpub"]) { $0.has([0, 0xFF, 0x4B, 0x41]) },
        Sign(.document, "indd", ["indt"]) {
            $0.has([0x06, 0x06, 0xED, 0xF5, 0xD8, 0x1D, 0x46, 0xE5])
        },
        Sign(.document, "blend") { $0.says("BLENDER") },
        Sign(.document, nil, ["blend"]) {
            // Packed, as Blender writes them if it is told to.
            $0.has([0x28, 0xB5, 0x2F, 0xFD]) || $0.has([0x1F, 0x8B])
        },
        Sign(.document, "glb") { $0.says("glTF") },
        Sign(.document, "fbx") { $0.says("Kaydara FBX Binary") },
        Sign(.document, "aep") { $0.says("RIFX") },
        Sign(.document, "ase") { $0.says("ASEF") || $0.has([0xE0, 0xA5], at: 4) },
        Sign(.document, "xcf") { $0.says("gimp xcf") },
        Sign(.document, "clip") { $0.says("CSFCHUNK") },
        // Kept as a ZIP by the apps that write them.
        Sign(
            .document, nil,
            [
                "sketch", "fig", "jam", "xd", "idml", "procreate", "kra", "usdz", "key", "pages",
                "numbers", "pptx", "docx",
            ]
        ) { $0.has([0x50, 0x4B, 3, 4]) },

        Sign(.archive, "zip") { $0.has([0x50, 0x4B, 3, 4]) },
        Sign(.drawing, nil, ["svgz"]) { $0.has([0x1F, 0x8B]) },
        Sign(.drawing, nil, ["svg"]) { bytes in
            bytes.head.first { !beforeMarkup.contains($0) } == UInt8(ascii: "<")
        },
        Sign(.words, nil, ["txt", "md", "markdown", "csv", "json", "rtf"]) {
            !$0.head.isEmpty && !$0.head.contains(0) && !$0.tail.contains(0)
        },
    ]

    /// Byte order marks and white space.
    private static let beforeMarkup: Set<UInt8> = [
        0xEF, 0xBB, 0xBF, 0xFE, 0xFF, 0x00, 0x20, 0x09, 0x0A, 0x0D,
    ]

    /// What an ISO media file says it can be read as, its own first; none for any other file.
    private static func brands(_ bytes: FileBytes) -> [String] {
        guard bytes.says("ftyp", at: 4), bytes.head.count >= 12 else { return [] }
        let size = bytes.head[0..<4].reduce(0) { $0 << 8 | Int($1) }
        let end = min(size, bytes.head.count)
        let places = [8] + (end >= 20 ? Array(stride(from: 16, through: end - 4, by: 4)) : [])
        return places.map { String(decoding: bytes.head[$0..<($0 + 4)], as: UTF8.self) }
    }

    /// Whether an ISO media file is a picture, by the name it gives itself first.
    private static func isStill(_ bytes: FileBytes) -> Bool {
        ["heic", "heix", "heim", "heis", "mif1", "avif", "crx "].contains(brands(bytes).first ?? "")
    }

    // MARK: What is not taken from elsewhere

    /// `reason` in what `items.add` and `sync.upsert` answer for one.
    public static let programReason = "program"

    /// Whether a file is a program, a script, an installer, a disk image or the location of another
    /// file, by its ending, by the type it is said to have or by its bytes. None of them is a
    /// reference to look at, and opening one does something. A picture that is called "linear.app"
    /// is a picture, and gets a picture's ending.
    static func isProgram(ending: String, mime: String?, _ bytes: FileBytes) -> Bool {
        let shows = signs.contains {
            $0.own != nil && $0.kind != .archive && $0.isIn(bytes)
        }
        if shows { return false }
        if programs.contains(ending.lowercased()) { return true }
        if let type = mime.flatMap({ UTType(mimeType: $0.lowercased()) }) {
            if programTypes.contains(where: type.conforms) { return true }
            if let named = type.preferredFilenameExtension, programs.contains(named) { return true }
        }
        return beginsProgram(bytes)
    }

    private static let programTypes: [UTType] = [
        .executable, .script, .diskImage, .internetLocation, .application, .aliasFile,
        .symbolicLink,
    ]

    private static let programs: Set<String> = [
        // Programs, and what is loaded into them.
        "app", "bundle", "framework", "plugin", "kext", "dext", "appex", "xpc", "prefpane", "saver",
        "service", "qlgenerator", "mdimporter", "component", "osax", "dylib", "so", "o", "jar",
        "war",
        "jnlp", "class", "exe", "com", "dll", "scr", "pif", "cpl", "ipa", "apk", "safariextz",
        "crx",
        "xpi", "vsix", "gadget", "hta", "elf", "run", "appimage",
        // Scripts, and what apps run when they open it.
        "command", "tool", "terminal", "sh", "bash", "zsh", "csh", "tcsh", "ksh", "fish", "py",
        "pyw",
        "pyc", "pyz", "rb", "pl", "php", "js", "mjs", "cjs", "jse", "vbs", "vbe", "wsf", "wsh",
        "ps1",
        "psm1", "bat", "cmd", "scpt", "scptd", "applescript", "osascript", "action", "workflow",
        "shortcut", "lua", "tcl",
        // Installers and settings.
        "pkg", "mpkg", "xip", "msi", "msix", "deb", "rpm", "mobileconfig", "provisionprofile",
        "mobileprovision",
        // Disk images.
        "dmg", "iso", "img", "cdr", "sparseimage", "sparsebundle", "smi", "toast", "vhd", "vhdx",
        "vmdk",
        // Places.
        "fileloc", "inetloc", "webloc", "url", "ftploc", "afploc", "vncloc", "smbloc",
        "webbookmark",
        "savedsearch", "desktop", "lnk", "library-ms", "scf",
    ]

    private static func beginsProgram(_ bytes: FileBytes) -> Bool {
        let numbers: [[UInt8]] = [
            // Mach-O, for one kind of processor and for several, and Java's classes; ELF.
            [0xFE, 0xED, 0xFA, 0xCE], [0xFE, 0xED, 0xFA, 0xCF], [0xCE, 0xFA, 0xED, 0xFE],
            [0xCF, 0xFA, 0xED, 0xFE], [0xCA, 0xFE, 0xBA, 0xBE], [0xCA, 0xFE, 0xBA, 0xBF],
            [0x7F, 0x45, 0x4C, 0x46],
            // The archive of an installer.
            [0x78, 0x61, 0x72, 0x21],
        ]
        return numbers.contains { bytes.has($0) }
            || bytes.says("#!") && !bytes.says("#!AMR")
            // Windows programs; words can begin with these two letters.
            || bytes.says("MZ") && bytes.head.contains(0)
            // Compiled AppleScript, aliases.
            || bytes.says("Fasd") || bytes.says("book\0\0\0\0mark")
            // A disk image has its sign at its end.
            || bytes.tail.count == FileBytes.tailBytes
                && bytes.tail.starts(with: Array("koly".utf8))
            || bytes.says("sprs") || bytes.says("encrcdsa")
    }
}

/// macOS's note on a file that it came from elsewhere. While a file has it, macOS looks at a program
/// before it runs it and asks the person, and other apps are careful with a document.
public enum FromElsewhere {
    static let attribute = "com.apple.quarantine"

    /// Notes it on the file at `path`, unless it is noted already. A disk that keeps no such notes
    /// goes without. Written as an attribute: macOS's own call would also add a line to the list it
    /// keeps, for every app, of what was downloaded.
    public static func note(_ path: String, now: Date = Date()) {
        // Downloaded, and not yet looked at; when; by whom.
        let seconds = UInt32(clamping: Int64(now.timeIntervalSince1970))
        let note = Array("0081;\(String(seconds, radix: 16));Squurl;".utf8)
        setxattr(path, attribute, note, note.count, 0, XATTR_CREATE | XATTR_NOFOLLOW)
    }

    /// Takes the note of an open file over to a copy that was written byte by byte.
    public static func copy(from descriptor: Int32, to path: String) {
        var note = [UInt8](repeating: 0, count: 1024)
        let count = fgetxattr(descriptor, attribute, &note, note.count, 0, 0)
        guard count > 0 else { return }
        setxattr(path, attribute, note, count, 0, XATTR_NOFOLLOW)
    }

    public static func isNoted(_ path: String) -> Bool {
        getxattr(path, attribute, nil, 0, 0, XATTR_NOFOLLOW) > 0
    }
}
