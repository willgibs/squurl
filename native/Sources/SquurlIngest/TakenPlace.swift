import AVFoundation
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Where a picture or a video says that it was taken, which is mostly somebody's home. It is looked for
/// before a file is sent to somebody, and taken out of a copy without touching a pixel.
public enum TakenPlace {
    /// How long a file is looked at, and a copy of it is made, before it counts as one that cannot be.
    static let lookLimit: Duration = .seconds(20)
    static let copyLimit: Duration = .seconds(300)
    /// Pictures in one file that are looked at; an animation has no place for each of its frames.
    private static let mostImages = 32

    /// The endings of what macOS can write again as it is, but for its descriptions. A TIFF is none: macOS
    /// writes the new ones behind the old, and leaves the coordinates and the town in the file.
    private static let writable: Set<String> = [
        "jpg", "jpeg", "heic", "heif", "mov", "qt", "mp4", "m4v",
    ]
    /// The same pictures by what ImageIO calls them, whatever the file is called.
    private static let writableTypes: Set<String> = [
        UTType.jpeg.identifier, UTType.heic.identifier, UTType.heif.identifier,
    ]

    /// Whether it can be tried at all with a file of this ending. Whether it worked, `remove` says.
    public static func canBeRemoved(from ext: String) -> Bool {
        writable.contains(ext.lowercased())
    }

    /// What a look for the place came to.
    public enum Look: Sendable {
        case said, notSaid
        /// It may be there in a way that is not read here.
        case unread
    }

    /// The videos whose place is looked for in every way it is written. A camcorder writes it into the
    /// pictures' own stream (MTS), others into tags that AVFoundation does not hand on (MKV, AVI).
    private static let readable: Set<String> = [
        "mov", "qt", "mp4", "m4v", "3gp", "3g2", "f4v",
    ]

    /// Whether the file says where it was taken.
    public static func look(in url: URL) async -> Look {
        // What takes too long to look at is not sent as if it said nothing.
        do {
            // Nil when it is no picture.
            let inPicture = try await IngestExecutor.run(limit: lookLimit, qos: .userInitiated) {
                () -> Bool? in
                guard let found = Self.names(inImage: url) else { return nil }
                return !found.isEmpty || Self.isSaidBehind(url)
            }
            if let inPicture { return inPicture ? .said : .notSaid }
            let isSaid = try await IngestExecutor.deadline(limit: lookLimit) {
                await isSaidInVideo(url)
            }
            if isSaid == true { return .said }
            let isRead = isSaid != nil && readable.contains(url.pathExtension.lowercased())
            return isRead ? .notSaid : .unread
        } catch {
            return .said
        }
    }

    /// Writes a copy of the file to `copy`, which is not there yet, without the place. False when it
    /// cannot be taken out, or when the copy still says it, or is not the same picture: macOS reports
    /// success for a PNG that keeps all of it.
    public static func remove(from url: URL, to copy: URL) async -> Bool {
        let removed: Bool
        let isImage = MediaProbe.imageSource(url) != nil
        if isImage {
            removed =
                (try? await IngestExecutor.run(limit: copyLimit, qos: .userInitiated) {
                    removeFromImage(url, copy)
                }) ?? false
        } else {
            removed =
                (try? await IngestExecutor.deadline(limit: copyLimit) {
                    await removeFromVideo(url, copy)
                }) ?? false
        }
        guard removed, await look(in: copy) == .notSaid, await isSame(url, copy, isImage: isImage)
        else {
            try? FileManager.default.removeItem(at: copy)
            return false
        }
        return true
    }

    /// Whether both show the same to whoever opens them: kind, size, and how many or how long.
    private static func isSame(_ one: URL, _ other: URL, isImage: Bool) async -> Bool {
        guard let before = try? await MediaProbe.probe(one, limit: lookLimit),
            let after = try? await MediaProbe.probe(other, limit: lookLimit)
        else { return false }
        return before.mediaClass == after.mediaClass && before.mime == after.mime
            && (before.width, before.height) == (after.width, after.height)
            && before.frameCount == after.frameCount
            && abs((before.duration ?? 0) - (after.duration ?? 0)) < 0.1
    }

    // MARK: Pictures

    /// The fields of a picture's descriptions that say it, as ImageIO names them; nil for a file that is
    /// no picture.
    private static func names(inImage url: URL) -> [[String]]? {
        guard let (source, _) = MediaProbe.imageSource(url) else { return nil }
        let count = min(max(CGImageSourceGetCount(source), 1), mostImages)
        let all = (0..<count).map { names(source, $0) }
        return all.allSatisfy(\.isEmpty) ? [] : all
    }

    private static func names(_ source: CGImageSource, _ index: Int) -> [String] {
        var found: [String] = []
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        let properties =
            CGImageSourceCopyPropertiesAtIndex(source, index, options) as? [CFString: Any] ?? [:]
        let gps = properties[kCGImagePropertyGPSDictionary] as? [CFString: Any] ?? [:]
        // A camera that knows no place may write a table that says only which version it is.
        found += gps.keys.map { $0 as String }.filter(isPlace)
        let press = properties[kCGImagePropertyIPTCDictionary] as? [CFString: Any] ?? [:]
        found += press.keys.map { $0 as String }.filter(isPlace)
        if let metadata = CGImageSourceCopyMetadataAtIndex(source, index, nil) {
            found += paths(metadata)
        }
        return found
    }

    private static func paths(_ metadata: CGImageMetadata) -> [String] {
        var found: [String] = []
        let options = [kCGImageMetadataEnumerateRecursively: true] as CFDictionary
        CGImageMetadataEnumerateTagsUsingBlock(metadata, nil, options) { path, tag in
            if let name = CGImageMetadataTagCopyName(tag) as String?, isPlace(name) {
                found.append(path as String)
            }
            return true
        }
        return found
    }

    /// Whether a field of this name says a place: coordinates of any maker's, and the words of the
    /// press for a town or a country.
    private static func isPlace(_ name: String) -> Bool {
        let name = name.lowercased()
        // Where in the picture its subject is.
        if name == "subjectlocation" { return false }
        // One maker of drones writes "GpsLongtitude".
        return ["latitude", "longitude", "longtitude", "location"].contains { name.contains($0) }
            || [
                "city", "state", "country", "countrycode", "countryname", "province/state",
                "provincestate", "areainformation", "gpsareainformation", "worldregion",
            ].contains(name)
    }

    /// Whether a part of the file that ImageIO does not read says it: a second table of descriptions, or
    /// what a camera wrote behind the picture, as a smaller copy of it, which is a JPEG with descriptions
    /// of its own, or the seconds around it, which are a video.
    private static func isSaidBehind(_ url: URL) -> Bool {
        guard let data = try? Data(contentsOf: url, options: .mappedIfSafe) else { return true }
        return data.withUnsafeBytes { bytes -> Bool in
            // Nobody looks at more of one kind, and nobody says that they are clean.
            func one(of sign: [UInt8], from start: Int, says: (Int) -> Bool) -> Bool {
                var (next, count) = (start, 0)
                while let at = place(of: sign, in: bytes, from: next) {
                    count += 1
                    if count > mostImages || says(at) { return true }
                    next = at + sign.count
                }
                return false
            }
            let isInPictures = one(of: [0xFF, 0xD8, 0xFF], from: 3) { at in
                // Not copied: a file can hold many, and each goes on to its end.
                let one = Data(
                    bytesNoCopy: UnsafeMutableRawPointer(mutating: bytes.baseAddress! + at),
                    count: bytes.count - at, deallocator: .none)
                return MediaProbe.imageSource(one).map { !names($0.source, 0).isEmpty } ?? false
            }
            // The first of each is what ImageIO has read, and says the same again.
            if isInPictures
                || one(of: Array("Exif\0\0".utf8), from: 0, says: { isInEXIF(bytes, at: $0 + 6) })
                || one(of: Array("<rdf:RDF".utf8), from: 0, says: { isInXMP(bytes, at: $0) })
            {
                return true
            }
            // A picture of the HEIC kind begins with this word itself.
            guard let video = place(of: Array("ftyp".utf8), in: bytes, from: 12) else {
                return false
            }
            return [
                [0xA9] + Array("xyz".utf8), Array("loci".utf8),
                Array("com.apple.quicktime.location".utf8),
            ].contains { place(of: $0, in: bytes, from: video) != nil }
        }
    }

    private static func place(of sign: [UInt8], in bytes: UnsafeRawBufferPointer, from start: Int)
        -> Int?
    {
        guard start < bytes.count, let base = bytes.baseAddress,
            let found = memmem(base + start, bytes.count - start, sign, sign.count)
        else { return nil }
        return base.distance(to: UnsafeRawPointer(found))
    }

    /// Whether the EXIF that begins at `start` has a table of places with a latitude or a longitude in it.
    private static func isInEXIF(_ bytes: UnsafeRawBufferPointer, at start: Int) -> Bool {
        let exif = UnsafeRawBufferPointer(rebasing: bytes[min(start, bytes.count)...])
        guard exif.count >= 8 else { return false }
        let isLittle = exif[0] == UInt8(ascii: "I")
        func number(_ at: Int, _ size: Int) -> Int {
            (0..<size).reduce(0) { $0 << 8 | Int(exif[at + (isLittle ? size - 1 - $1 : $1)]) }
        }
        guard exif[0] == exif[1], isLittle || exif[0] == UInt8(ascii: "M"), number(2, 2) == 42
        else { return false }
        /// The entries of the table at `table`, by what each is.
        func entries(_ table: Int) -> [Int: Int] {
            guard table + 2 <= exif.count else { return [:] }
            var found: [Int: Int] = [:]
            for entry in 0..<number(table, 2) {
                let at = table + 2 + 12 * entry
                guard at + 12 <= exif.count else { break }
                found[number(at, 2)] = number(at + 8, 4)
            }
            return found
        }
        guard let places = entries(number(4, 4))[0x8825] else { return false }
        // The first says only which version the table has.
        return !Set(entries(places).keys).isDisjoint(with: [2, 4])
    }

    /// Whether the XMP that begins at `start` says it. One that is not whole says it by its words.
    private static func isInXMP(_ bytes: UnsafeRawBufferPointer, at start: Int) -> Bool {
        let ending = Array("</rdf:RDF>".utf8)
        let end = place(of: ending, in: bytes, from: start).map { $0 + ending.count }
        let whole = Data(bytes[start..<min(end ?? bytes.count, start + 4 << 20)])
        let packet =
            Data("<x:xmpmeta xmlns:x=\"adobe:ns:meta/\">".utf8) + whole + Data("</x:xmpmeta>".utf8)
        if let metadata = CGImageMetadataCreateFromXMPData(packet as CFData) {
            return !paths(metadata).isEmpty
        }
        return ["GPSLatitude", "GPSLongitude"].contains { whole.range(of: Data($0.utf8)) != nil }
    }

    private static func removeFromImage(_ url: URL, _ copy: URL) -> Bool {
        guard let (source, type) = MediaProbe.imageSource(url), writableTypes.contains(type)
        else { return false }
        let count = CGImageSourceGetCount(source)
        guard
            let destination = CGImageDestinationCreateWithURL(
                copy as CFURL, type as CFString, count, nil)
        else { return false }
        var options: [CFString: Any] = [
            kCGImageMetadataShouldExcludeGPS: true, kCGImageDestinationMergeMetadata: false,
        ]
        if let metadata = CGImageSourceCopyMetadataAtIndex(source, 0, nil),
            let kept = CGImageMetadataCreateMutableCopy(metadata)
        {
            for path in paths(kept) {
                CGImageMetadataRemoveTagWithPath(kept, nil, path as CFString)
            }
            options[kCGImageDestinationMetadata] = kept
        }
        return CGImageDestinationCopyImageSource(
            destination, source, options as CFDictionary, nil)
    }

    // MARK: Videos

    /// Nil for a file that AVFoundation cannot read.
    private static func isSaidInVideo(_ url: URL) async -> Bool? {
        let asset = MediaProbe.isolatedAsset(url)
        guard let tracks = try? await asset.load(.tracks) else { return nil }
        if (try? await asset.load(.metadata))?.contains(where: isPlace) == true { return true }
        for track in tracks {
            if (try? await track.load(.metadata))?.contains(where: isPlace) == true { return true }
            guard track.mediaType == .metadata else { continue }
            for format in (try? await track.load(.formatDescriptions)) ?? [] {
                // What Apple's cameras write along the way has names. What others write has none that
                // could be read, and is mostly the way itself.
                guard CMFormatDescriptionGetMediaSubType(format) == kCMMetadataFormatType_Boxed,
                    let names = CMMetadataFormatDescriptionGetIdentifiers(format) as? [String]
                else { return true }
                if names.contains(where: isPlaceIdentifier) { return true }
            }
        }
        return false
    }

    private static func isPlace(_ item: AVMetadataItem) -> Bool {
        item.commonKey == .commonKeyLocation
            || (item.identifier?.rawValue).map(isPlaceIdentifier) == true
    }

    /// "mdta/com.apple.quicktime.location.ISO6709", "udta/%A9xyz", "uiso/loci".
    private static func isPlaceIdentifier(_ name: String) -> Bool {
        let name = name.lowercased()
        return ["location", "loci", "a9xyz", "\u{A9}xyz", "gps"].contains { name.contains($0) }
    }

    private static func removeFromVideo(_ url: URL, _ copy: URL) async -> Bool {
        guard
            let session = AVAssetExportSession(
                asset: MediaProbe.isolatedAsset(url), presetName: AVAssetExportPresetPassthrough),
            let type = [
                "mov": AVFileType.mov, "qt": .mov, "mp4": .mp4, "m4v": .m4v,
            ][url.pathExtension.lowercased()], session.supportedFileTypes.contains(type)
        else { return false }
        session.metadataItemFilter = .forSharing()
        do { try await session.export(to: copy, as: type) } catch { return false }
        return true
    }
}
