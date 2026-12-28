import AVFoundation
import Foundation
import ImageIO

/// How long a video or an animated picture plays before it begins again.
public enum MediaLoop {
    /// Nil for what stands, is gone or cannot be played by the Mac.
    public static func seconds(of file: URL) async -> Double? {
        if let (source, _) = MediaProbe.imageSource(file) {
            return CGImageSourceGetCount(source) > 1 ? ends(of: source).last : nil
        }
        let asset = MediaProbe.isolatedAsset(file)
        guard let track = try? await asset.loadTracks(withMediaType: .video).first,
            let (range, isPlayable) = try? await track.load(.timeRange, .isPlayable), isPlayable,
            range.duration.seconds.isFinite, range.duration.seconds > 0
        else { return nil }
        return range.duration.seconds
    }

    /// When each frame of an animated picture ends, in seconds from the start: as a browser has it, where
    /// a frame that asks for next to no time gets a tenth of a second.
    public static func ends(of source: CGImageSource) -> [Double] {
        var end = 0.0
        return (0..<CGImageSourceGetCount(source)).map { frame in
            end += time(of: frame, in: source)
            return end
        }
    }

    private static func time(of frame: Int, in source: CGImageSource) -> Double {
        let all = CGImageSourceCopyPropertiesAtIndex(source, frame, nil) as? [CFString: Any]
        let kinds: [(CFString, CFString)] = [
            (kCGImagePropertyGIFDictionary, kCGImagePropertyGIFUnclampedDelayTime),
            (kCGImagePropertyPNGDictionary, kCGImagePropertyAPNGUnclampedDelayTime),
            (kCGImagePropertyWebPDictionary, kCGImagePropertyWebPUnclampedDelayTime),
            (kCGImagePropertyHEICSDictionary, kCGImagePropertyHEICSUnclampedDelayTime),
        ]
        for (kind, delay) in kinds {
            guard let said = (all?[kind] as? [CFString: Any])?[delay] as? Double else { continue }
            return said < 0.011 ? 0.1 : said
        }
        return 0.1
    }
}
