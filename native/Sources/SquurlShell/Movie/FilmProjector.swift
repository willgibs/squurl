import CoreImage
import CoreVideo
import Metal

/// Puts the frames of a movie together on the graphics chip: the pieces of the board where the camera
/// sees them, what plays between them, and the mat over that. Colors are mixed as the page mixes them,
/// in sRGB as it is written.
final class FilmProjector {
    enum Trouble: Error { case noDevice, noTexture, noPicture }

    let device: any MTLDevice
    private let queue: any MTLCommandQueue
    private let pipeline: any MTLRenderPipelineState
    private let sampler: any MTLSamplerState
    private let cache: CVMetalTextureCache
    private let width: Int
    private let height: Int
    /// What the mat lies on, while it closes.
    private let sheet: any MTLTexture
    let context: CIContext

    /// One four-sided picture: where it goes, which part of it, and the corners it is cut to.
    private struct Quad {
        var place: SIMD4<Float>
        var part: SIMD4<Float>
        var cut: SIMD4<Float>
        var corners: SIMD4<Float>
        var frame: SIMD2<Float>
        var opacity: Float
    }

    init(width: Int, height: Int) throws {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue()
        else { throw Trouble.noDevice }
        self.device = device
        self.queue = queue
        self.width = width
        self.height = height
        let library = try device.makeLibrary(source: Self.program, options: nil)
        let look = MTLRenderPipelineDescriptor()
        look.vertexFunction = library.makeFunction(name: "corner")
        look.fragmentFunction = library.makeFunction(name: "color")
        let target: MTLRenderPipelineColorAttachmentDescriptor = look.colorAttachments[0]
        target.pixelFormat = .bgra8Unorm
        target.isBlendingEnabled = true
        target.sourceRGBBlendFactor = .one
        target.sourceAlphaBlendFactor = .one
        target.destinationRGBBlendFactor = .oneMinusSourceAlpha
        target.destinationAlphaBlendFactor = .oneMinusSourceAlpha
        pipeline = try device.makeRenderPipelineState(descriptor: look)
        let sampling = MTLSamplerDescriptor()
        sampling.minFilter = .linear
        sampling.magFilter = .linear
        sampling.mipFilter = .linear
        sampling.sAddressMode = .clampToEdge
        sampling.tAddressMode = .clampToEdge
        guard let sampler = device.makeSamplerState(descriptor: sampling) else {
            throw Trouble.noDevice
        }
        self.sampler = sampler
        var cache: CVMetalTextureCache?
        CVMetalTextureCacheCreate(nil, nil, device, nil, &cache)
        guard let cache else { throw Trouble.noTexture }
        self.cache = cache
        let plain = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: .bgra8Unorm, width: width, height: height, mipmapped: false)
        plain.usage = [.renderTarget, .shaderRead]
        plain.storageMode = .private
        guard let sheet = device.makeTexture(descriptor: plain) else { throw Trouble.noTexture }
        self.sheet = sheet
        context = CIContext(
            mtlCommandQueue: queue,
            options: [.cacheIntermediates: false, .workingFormat: CIFormat.RGBAh])
    }

    // MARK: Pictures

    private func texture(_ width: Int, _ height: Int) throws -> any MTLTexture {
        let of = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: .bgra8Unorm, width: width, height: height, mipmapped: true)
        of.usage = [.shaderRead, .shaderWrite, .renderTarget]
        of.storageMode = .shared
        guard let made = device.makeTexture(descriptor: of) else { throw Trouble.noTexture }
        return made
    }

    /// The top left `width` by `height` of an image.
    func texture(of image: CGImage, width: Int, height: Int) throws -> any MTLTexture {
        let row = width * 4
        let info =
            CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        guard
            let space = CGColorSpace(name: CGColorSpace.sRGB),
            let drawn = CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: row,
                space: space, bitmapInfo: info), let bytes = drawn.data
        else { throw Trouble.noPicture }
        drawn.interpolationQuality = .none
        drawn.setBlendMode(.copy)
        drawn.draw(
            image,
            in: CGRect(x: 0, y: height - image.height, width: image.width, height: image.height))
        let made = try texture(width, height)
        made.replace(
            region: MTLRegionMake2D(0, 0, width, height), mipmapLevel: 0, withBytes: bytes,
            bytesPerRow: row)
        try shrink(made)
        return made
    }

    /// A frame of what plays, no wider than `across`.
    func texture(of frame: CIImage, across: Double, reusing old: (any MTLTexture)?) throws
        -> any MTLTexture
    {
        let less = across / frame.extent.width
        let image =
            less < 0.9
            ? frame.transformed(
                by: CGAffineTransform(scaleX: less, y: less), highQualityDownsample: true) : frame
        let (w, h) = (max(1, Int(image.extent.width)), max(1, Int(image.extent.height)))
        let made: any MTLTexture
        if let old, old.width == w, old.height == h { made = old } else { made = try texture(w, h) }
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
            let work = queue.makeCommandBuffer()
        else { throw Trouble.noPicture }
        // Core Image counts from the bottom, a texture from the top.
        let turned = image.transformed(
            by: CGAffineTransform(
                a: 1, b: 0, c: 0, d: -1, tx: -image.extent.minX, ty: image.extent.maxY))
        context.render(
            turned, to: made, commandBuffer: work, bounds: CGRect(x: 0, y: 0, width: w, height: h),
            colorSpace: space)
        if made.mipmapLevelCount > 1, let shrinks = work.makeBlitCommandEncoder() {
            shrinks.generateMipmaps(for: made)
            shrinks.endEncoding()
        }
        work.commit()
        return made
    }

    private func shrink(_ texture: any MTLTexture) throws {
        guard texture.mipmapLevelCount > 1 else { return }
        guard let work = queue.makeCommandBuffer(), let shrinks = work.makeBlitCommandEncoder()
        else { throw Trouble.noDevice }
        shrinks.generateMipmaps(for: texture)
        shrinks.endEncoding()
        work.commit()
    }

    // MARK: Frames

    struct Still {
        var texture: any MTLTexture
        var box: CGRect
    }
    struct Playing {
        var texture: any MTLTexture
        var box: CGRect
        /// Of the texture, in shares of it.
        var part: CGRect
        /// The top left, then clockwise.
        var corners: [Double]
        var over: Still?
    }
    struct Layer {
        /// Red, green and blue, up to 255.
        var ground: [Double]
        var stills: [Still]
        var playing: [Playing]
    }

    /// Draws one frame into `buffer`.
    nonisolated(nonsending) func draw(
        _ look: FilmLook, under: Layer?, over: Layer?, into buffer: CVPixelBuffer
    ) async throws {
        var wrapped: CVMetalTexture?
        CVMetalTextureCacheCreateTextureFromImage(
            nil, cache, buffer, nil, .bgra8Unorm, width, height, 0, &wrapped)
        guard let wrapped, let target = CVMetalTextureGetTexture(wrapped),
            let work = queue.makeCommandBuffer()
        else { throw Trouble.noTexture }
        if let over, look.closed < 1 {
            try draw(over, look, into: sheet, work)
        }
        let first = look.closed < 1 ? under : over
        try draw(first, look, into: target, work) { [self] encoder in
            guard over != nil, look.closed < 1 else { return }
            let all = CGRect(x: 0, y: 0, width: width, height: height)
            quad(
                encoder, sheet, all, part: CGRect(x: 0, y: 0, width: 1, height: 1),
                opacity: look.closed)
        }
        await withCheckedContinuation { done in
            work.addCompletedHandler { _ in done.resume() }
            work.commit()
        }
        withExtendedLifetime(wrapped) {}
    }

    private func draw(
        _ layer: Layer?, _ look: FilmLook, into target: any MTLTexture,
        _ work: any MTLCommandBuffer, then: (any MTLRenderCommandEncoder) -> Void = { _ in }
    ) throws {
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = target
        pass.colorAttachments[0].loadAction = .clear
        pass.colorAttachments[0].storeAction = .store
        if let ground = layer?.ground, ground.count >= 3 {
            pass.colorAttachments[0].clearColor = MTLClearColor(
                red: ground[0] / 255, green: ground[1] / 255, blue: ground[2] / 255, alpha: 1)
        }
        guard let encoder = work.makeRenderCommandEncoder(descriptor: pass) else {
            throw Trouble.noDevice
        }
        encoder.setRenderPipelineState(pipeline)
        encoder.setFragmentSamplerState(sampler, index: 0)
        let whole = CGRect(x: 0, y: 0, width: 1, height: 1)
        for still in layer?.stills ?? [] {
            quad(encoder, still.texture, look.seen(still.box), part: whole)
        }
        for one in layer?.playing ?? [] {
            let place = look.seen(one.box)
            let cut = (place, one.corners.map { $0 * look.zoom })
            quad(encoder, one.texture, place, part: one.part, cut: cut)
            if let over = one.over {
                quad(encoder, over.texture, look.seen(over.box), part: whole, cut: cut)
            }
        }
        then(encoder)
        encoder.endEncoding()
    }

    private func quad(
        _ encoder: any MTLRenderCommandEncoder, _ texture: any MTLTexture, _ place: CGRect,
        part: CGRect, cut: (box: CGRect, corners: [Double])? = nil, opacity: Double = 1
    ) {
        let frame = CGRect(x: 0, y: 0, width: width, height: height)
        guard place.intersects(frame) else { return }
        // What is cut has soft edges, half a pixel of which lie outside.
        var quad = Quad(
            place: place.four, part: part.four,
            cut: (cut?.box ?? frame.insetBy(dx: -9, dy: -9)).four,
            corners: SIMD4(cut?.corners.map(Float.init) ?? [0, 0, 0, 0]),
            frame: SIMD2(Float(width), Float(height)),
            opacity: Float(opacity))
        encoder.setVertexBytes(&quad, length: MemoryLayout<Quad>.stride, index: 0)
        encoder.setFragmentBytes(&quad, length: MemoryLayout<Quad>.stride, index: 0)
        encoder.setFragmentTexture(texture, index: 0)
        encoder.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4)
    }

    /// Made as the app runs: a package built without Xcode has no compiler for it.
    private static let program = """
        #include <metal_stdlib>
        using namespace metal;
        struct Quad { float4 place; float4 part; float4 cut; float4 corners; float2 frame; float opacity; };
        struct Spot { float4 at [[position]]; float2 of; };
        vertex Spot corner(uint i [[vertex_id]], constant Quad &q [[buffer(0)]]) {
            float2 k = float2(i & 1, i >> 1);
            float2 p = (q.place.xy + k * q.place.zw) / q.frame;
            return { float4(p.x * 2 - 1, 1 - p.y * 2, 0, 1), q.part.xy + k * q.part.zw };
        }
        fragment float4 color(Spot s [[stage_in]], constant Quad &q [[buffer(0)]],
                              texture2d<float> picture [[texture(0)]], sampler near [[sampler(0)]]) {
            float2 half_ = q.cut.zw / 2;
            float2 from = s.at.xy - q.cut.xy - half_;
            float2 side = from.x < 0 ? q.corners.xw : q.corners.yz;
            float r = min(from.y < 0 ? side.x : side.y, min(half_.x, half_.y));
            float2 d = abs(from) - half_ + r;
            float out = length(max(d, 0)) + min(max(d.x, d.y), 0.0) - r;
            return picture.sample(near, s.of) * saturate(0.5 - out) * q.opacity;
        }
        """
}

extension CGRect {
    fileprivate var four: SIMD4<Float> {
        SIMD4(Float(minX), Float(minY), Float(width), Float(height))
    }
}
