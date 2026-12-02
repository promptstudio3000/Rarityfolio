import AVFoundation
import AVKit
import CoreImage
import CoreImage.CIFilterBuiltins
import Metal
import MetalKit
import SwiftUI
import UIKit
import Vision

@available(iOS 17.0, *)
enum NativeLabBg: String, CaseIterable, Identifiable {
    case none, dim, white, black, grid, blur, transparent
    var id: String { rawValue }
    var label: String {
        switch self {
        case .none: return "Originál"
        case .dim: return "Ztlumit"
        case .white: return "Bílá"
        case .black: return "Černá"
        case .grid: return "3D Grid"
        case .blur: return "Rozmazat"
        case .transparent: return "Průhledné"
        }
    }
}

@available(iOS 17.0, *)
struct NativeLabOutput {
    enum Kind {
        case photo(data: Data, mime: String, filename: String)
        case video(url: URL, poster: Data?)
    }
    let kind: Kind
}

/// 60 FPS Metal + CoreImage + Apple Vision (ANE) + LiDAR Depth Gate engine.
@available(iOS 17.0, *)
final class NativeLabEngine: NSObject, ObservableObject,
                             AVCaptureVideoDataOutputSampleBufferDelegate,
                             AVCaptureDataOutputSynchronizerDelegate,
                             MTKViewDelegate {
    // Published UI state
    @Published var bgMode: NativeLabBg = .grid
    @Published var strength: Float = 0.92
    @Published var captureMode: String = "photo" // "photo" | "video"
    @Published var edgeGlow: Bool = true
    @Published var lidarAvailable: Bool = false
    @Published var depthGateEnabled: Bool = false
    @Published var depthCutoff: Float = 0.85 // meters
    @Published var lastTappedDepth: Float? = nil
    @Published var tapPoint: CGPoint? = nil // normalized 0..1 top-left
    @Published var visionMs: Int = 0
    @Published var instanceCount: Int = 0
    @Published var torchOn: Bool = false
    @Published var isRecording: Bool = false
    @Published var recordSeconds: Int = 0
    @Published var cameraError: String? = nil

    // Review state
    @Published var reviewedPhotoData: Data? = nil
    @Published var reviewedPhotoMime: String = "image/jpeg"
    @Published var reviewedPhotoFilename: String = "labmask.jpg"
    @Published var reviewedVideoURL: URL? = nil
    @Published var reviewedVideoPoster: Data? = nil

    // Metal + CoreImage (reused once)
    let metalDevice: MTLDevice? = MTLCreateSystemDefaultDevice()
    private lazy var commandQueue: MTLCommandQueue? = metalDevice?.makeCommandQueue()
    private lazy var ciContext: CIContext = {
        if let dev = metalDevice {
            return CIContext(mtlDevice: dev, options: [.workingColorSpace: CGColorSpaceCreateDeviceRGB(), .cacheIntermediates: false])
        }
        return CIContext(options: [.workingColorSpace: CGColorSpaceCreateDeviceRGB()])
    }()
    weak var mtkView: MTKView?

    // Capture pipeline
    private let session = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "rf.lab.session", qos: .userInitiated)
    private let videoQueue = DispatchQueue(label: "rf.lab.video", qos: .userInteractive)
    private let visionQueue = DispatchQueue(label: "rf.lab.vision", qos: .userInitiated)
    private var videoDevice: AVCaptureDevice?
    private var synchronizer: AVCaptureDataOutputSynchronizer?

    // Thread-safe shared frame state
    private let stateLock = NSLock()
    private var latestVideoCI: CIImage?
    private var latestMaskCI: CIImage?
    private var latestDepthBuffer: CVPixelBuffer?
    private var isVisionBusy = false
    private var pendingPhotoCapture = false

    // Synchronized snapshot of settings read on render/vision queues
    private var cfgBg: NativeLabBg = .grid
    private var cfgStrength: Float = 0.92
    private var cfgEdgeGlow: Bool = true
    private var cfgDepthGate: Bool = false
    private var cfgDepthCutoff: Float = 0.85
    private var cfgTapPoint: CGPoint? = nil
    private var cfgNeedsDepthCalibration: Bool = false

    // Recording (hardware AVAssetWriter H.264)
    private var writer: AVAssetWriter?
    private var writerInput: AVAssetWriterInput?
    private var writerAdaptor: AVAssetWriterInputPixelBufferAdaptor?
    private var recordingURL: URL?
    private var recordStartedAt: CMTime?
    private var recordTimer: Timer?
    private var videoPosterCaptured = false
    private var pendingVideoPoster: Data?

    // Cached procedural backdrops keyed by size
    private var cachedGridSize: CGSize = .zero
    private var cachedGridCI: CIImage?
    private var cachedCheckerSize: CGSize = .zero
    private var cachedCheckerCI: CIImage?

    let workDir: URL

    init(workDir: URL, initialMode: String, initialBg: String, initialStrength: Float) {
        self.workDir = workDir
        super.init()
        self.captureMode = (initialMode == "video") ? "video" : "photo"
        self.bgMode = NativeLabBg(rawValue: initialBg) ?? .grid
        self.strength = max(0, min(1, initialStrength))
        if self.bgMode == .none || self.strength < 0.02 {
            self.edgeGlow = false
        }
        syncConfigToLock()
    }

    func syncConfigToLock() {
        stateLock.lock()
        cfgBg = bgMode
        cfgStrength = strength
        cfgEdgeGlow = edgeGlow
        cfgDepthGate = depthGateEnabled
        cfgDepthCutoff = depthCutoff
        cfgTapPoint = tapPoint
        stateLock.unlock()
    }

    func handleTap(normalized point: CGPoint) {
        tapPoint = point
        stateLock.lock()
        cfgTapPoint = point
        cfgNeedsDepthCalibration = true
        stateLock.unlock()
    }

    func resetFocus() {
        tapPoint = nil
        lastTappedDepth = nil
        stateLock.lock()
        cfgTapPoint = nil
        cfgNeedsDepthCalibration = false
        stateLock.unlock()
    }

    func start() {
        AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
            guard let self else { return }
            if !granted {
                DispatchQueue.main.async {
                    self.cameraError = "Přístup ke kameře byl zamítnut. Povol kameru v Nastavení iPhonu."
                }
                return
            }
            self.sessionQueue.async { self.configureSession() }
        }
    }

    func stop() {
        stopRecordingIfNeeded(discard: true)
        sessionQueue.async { [weak self] in
            guard let self else { return }
            if self.session.isRunning { self.session.stopRunning() }
        }
    }

    func toggleTorch() {
        sessionQueue.async { [weak self] in
            guard let self, let dev = self.videoDevice, dev.hasTorch else { return }
            do {
                try dev.lockForConfiguration()
                let next = dev.torchMode != .on
                dev.torchMode = next ? .on : .off
                dev.unlockForConfiguration()
                DispatchQueue.main.async { self.torchOn = next }
            } catch {}
        }
    }

    private func configureSession() {
        session.beginConfiguration()
        session.sessionPreset = .hd1280x720

        // Prefer LiDAR depth camera on Pro iPhones (iPhone 12 Pro – 17 Pro!)
        let lidarDev = AVCaptureDevice.default(.builtInLiDARDepthCamera, for: .video, position: .back)
        let chosenDev = lidarDev ?? AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
        guard let device = chosenDev else {
            session.commitConfiguration()
            DispatchQueue.main.async { self.cameraError = "Zadní kamera není dostupná." }
            return
        }
        self.videoDevice = device

        do {
            let input = try AVCaptureDeviceInput(device: device)
            if session.canAddInput(input) { session.addInput(input) }
        } catch {
            session.commitConfiguration()
            DispatchQueue.main.async { self.cameraError = "Nepodařilo se otevřít kameru." }
            return
        }

        let videoOut = AVCaptureVideoDataOutput()
        videoOut.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
        videoOut.alwaysDiscardsLateVideoFrames = true
        if session.canAddOutput(videoOut) { session.addOutput(videoOut) }

        if let vConn = videoOut.connection(with: .video), vConn.isVideoRotationAngleSupported(90) {
            vConn.videoRotationAngle = 90
        }

        var hasLidar = false
        if lidarDev != nil {
            let depthOut = AVCaptureDepthDataOutput()
            depthOut.isFilteringEnabled = true
            depthOut.alwaysDiscardsLateDepthData = true
            if session.canAddOutput(depthOut) {
                session.addOutput(depthOut)
                if let dConn = depthOut.connection(with: .depthData) {
                    dConn.isEnabled = true
                    if dConn.isVideoRotationAngleSupported(90) { dConn.videoRotationAngle = 90 }
                }
                // Pick a float32 depth format if supported
                try? device.lockForConfiguration()
                if let depthFmt = device.activeFormat.supportedDepthDataFormats.first(where: {
                    CMFormatDescriptionGetMediaSubType($0.formatDescription) == kCVPixelFormatType_DepthFloat32
                }) {
                    device.activeDepthDataFormat = depthFmt
                }
                device.unlockForConfiguration()

                let sync = AVCaptureDataOutputSynchronizer(dataOutputs: [videoOut, depthOut])
                sync.setDelegate(self, queue: videoQueue)
                self.synchronizer = sync
                hasLidar = true
            }
        }

        if !hasLidar {
            videoOut.setSampleBufferDelegate(self, queue: videoQueue)
        }

        session.commitConfiguration()
        session.startRunning()

        DispatchQueue.main.async {
            self.lidarAvailable = hasLidar
            if hasLidar {
                self.depthGateEnabled = true
                self.syncConfigToLock()
            }
        }
    }

    // MARK: - Non-LiDAR video frame callback
    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let pb = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let ts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        processIncomingFrame(pixelBuffer: pb, depthData: nil, pts: ts)
    }

    // MARK: - Synchronized RGB + LiDAR Depth callback (iPhone Pro)
    func dataOutputSynchronizer(_ synchronizer: AVCaptureDataOutputSynchronizer, didOutput synchronizedDataCollection: AVCaptureSynchronizedDataCollection) {
        guard let syncedVideo = synchronizedDataCollection.synchronizedData(for: synchronizer.dataOutputs[0]) as? AVCaptureSynchronizedSampleBufferData,
              !syncedVideo.sampleBufferWasDropped,
              let pb = CMSampleBufferGetImageBuffer(syncedVideo.sampleBuffer) else { return }
        let ts = CMSampleBufferGetPresentationTimeStamp(syncedVideo.sampleBuffer)

        var depth: AVDepthData? = nil
        if synchronizer.dataOutputs.count > 1,
           let syncedDepth = synchronizedDataCollection.synchronizedData(for: synchronizer.dataOutputs[1]) as? AVCaptureSynchronizedDepthData,
           !syncedDepth.depthDataWasDropped {
            depth = syncedDepth.depthData
        }
        processIncomingFrame(pixelBuffer: pb, depthData: depth, pts: ts)
    }

    private func processIncomingFrame(pixelBuffer: CVPixelBuffer, depthData: AVDepthData?, pts: CMTime) {
        let videoCI = CIImage(cvPixelBuffer: pixelBuffer)

        var depthPB: CVPixelBuffer? = nil
        if let d = depthData {
            let converted = d.depthDataType == kCVPixelFormatType_DepthFloat32 ? d : d.converting(toDepthDataType: kCVPixelFormatType_DepthFloat32)
            depthPB = converted.depthDataMap
        }

        stateLock.lock()
        latestVideoCI = videoCI
        if let dpb = depthPB { latestDepthBuffer = dpb }
        let needCalib = cfgNeedsDepthCalibration
        let tap = cfgTapPoint
        let busy = isVisionBusy
        let bg = cfgBg
        let str = cfgStrength
        let takePhoto = pendingPhotoCapture
        if takePhoto { pendingPhotoCapture = false }
        if needCalib { cfgNeedsDepthCalibration = false }
        stateLock.unlock()

        // Auto-calibrate LiDAR cutoff depth when user taps an object
        if needCalib, let tap, let dpb = depthPB {
            if let meters = sampleDepthMeters(dpb, normPoint: tap), meters > 0.12 && meters < 4.0 {
                let cutoff = min(2.0, max(0.25, meters + 0.22))
                DispatchQueue.main.async {
                    self.lastTappedDepth = meters
                    self.depthCutoff = cutoff
                    self.depthGateEnabled = true
                    self.syncConfigToLock()
                }
            }
        }

        // Dispatch Apple Vision ANE mask asynchronously (skip if ANE is still busy on previous frame)
        if !busy && bg != .none && str > 0.01 {
            stateLock.lock()
            isVisionBusy = true
            stateLock.unlock()
            runVisionMask(pixelBuffer: pixelBuffer)
        }

        // Handle hardware video recording frame write
        if isRecording {
            appendVideoFrame(videoCI: videoCI, pts: pts)
        }

        // Handle photo shutter capture
        if takePhoto {
            capturePhotoFromFrame(videoCI: videoCI)
        }

        // Trigger 60 FPS Metal preview draw
        DispatchQueue.main.async { [weak self] in
            self?.mtkView?.draw()
        }
    }

    private func sampleDepthMeters(_ depthBuffer: CVPixelBuffer, normPoint: CGPoint) -> Float? {
        CVPixelBufferLockBaseAddress(depthBuffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(depthBuffer, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(depthBuffer) else { return nil }
        let w = CVPixelBufferGetWidth(depthBuffer)
        let h = CVPixelBufferGetHeight(depthBuffer)
        let rowStride = CVPixelBufferGetBytesPerRow(depthBuffer) / MemoryLayout<Float32>.stride
        let ptr = base.assumingMemoryBound(to: Float32.self)
        let cx = max(1, min(w - 2, Int(normPoint.x * CGFloat(w))))
        let cy = max(1, min(h - 2, Int(normPoint.y * CGFloat(h))))
        var vals = [Float]()
        for dy in -1...1 {
            for dx in -1...1 {
                let v = ptr[(cy + dy) * rowStride + (cx + dx)]
                if v.isFinite && v > 0.08 && v < 5.0 { vals.append(v) }
            }
        }
        guard !vals.isEmpty else { return nil }
        vals.sort()
        return vals[vals.count / 2]
    }

    private func runVisionMask(pixelBuffer: CVPixelBuffer) {
        visionQueue.async { [weak self] in
            guard let self else { return }
            let t0 = CACurrentMediaTime()
            defer {
                self.stateLock.lock()
                self.isVisionBusy = false
                self.stateLock.unlock()
            }

            let req = VNGenerateForegroundInstanceMaskRequest()
            let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: .up, options: [:])
            do {
                try handler.perform([req])
                guard let obs = req.results?.first else {
                    self.stateLock.lock()
                    self.latestMaskCI = nil
                    self.stateLock.unlock()
                    DispatchQueue.main.async { self.instanceCount = 0 }
                    return
                }

                self.stateLock.lock()
                let tap = self.cfgTapPoint
                self.stateLock.unlock()

                var instances = obs.allInstances
                if let tap, !instances.isEmpty {
                    if let picked = self.instanceAtTap(obs.instanceMask, normPoint: tap), instances.contains(picked) {
                        instances = IndexSet(integer: picked)
                    }
                }

                guard !instances.isEmpty else {
                    self.stateLock.lock()
                    self.latestMaskCI = nil
                    self.stateLock.unlock()
                    DispatchQueue.main.async { self.instanceCount = 0 }
                    return
                }

                let maskPB = try obs.generateScaledMaskForImage(forInstances: instances, from: handler)
                let maskCI = CIImage(cvPixelBuffer: maskPB)
                let ms = Int(((CACurrentMediaTime() - t0) * 1000.0).rounded())

                self.stateLock.lock()
                self.latestMaskCI = maskCI
                self.stateLock.unlock()

                DispatchQueue.main.async {
                    self.visionMs = ms
                    self.instanceCount = obs.allInstances.count
                }
            } catch {
                // Keep last good mask on transient error
            }
        }
    }

    private func instanceAtTap(_ instanceMask: CVPixelBuffer, normPoint: CGPoint) -> Int? {
        CVPixelBufferLockBaseAddress(instanceMask, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(instanceMask, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(instanceMask) else { return nil }
        let w = CVPixelBufferGetWidth(instanceMask)
        let h = CVPixelBufferGetHeight(instanceMask)
        let stride = CVPixelBufferGetBytesPerRow(instanceMask)
        let ptr = base.assumingMemoryBound(to: UInt8.self)
        let tx = max(0, min(w - 1, Int(normPoint.x * CGFloat(w))))
        let ty = max(0, min(h - 1, Int(normPoint.y * CGFloat(h))))

        let direct = Int(ptr[ty * stride + tx])
        if direct > 0 { return direct }
        // Spiral out up to 24px to catch the closest object instance
        for r in 1...24 {
            for dy in -r...r {
                for dx in -r...r where abs(dx) == r || abs(dy) == r {
                    let nx = tx + dx, ny = ty + dy
                    if nx >= 0, ny >= 0, nx < w, ny < h {
                        let v = Int(ptr[ny * stride + nx])
                        if v > 0 { return v }
                    }
                }
            }
        }
        return nil
    }

    // MARK: - GPU Compositing (60 FPS preview + clean photo/video export)
    private func buildComposite(videoCI: CIImage, exportMode: Bool) -> CIImage {
        stateLock.lock()
        let bg = cfgBg
        let str = cfgStrength
        let glow = cfgEdgeGlow && !exportMode
        let useDepth = cfgDepthGate
        let cutoff = cfgDepthCutoff
        let visionMask = latestMaskCI
        let depthPB = latestDepthBuffer
        stateLock.unlock()

        let extent = videoCI.extent
        if bg == .none || str < 0.01 { return videoCI }

        // Combine Vision ANE instance mask + optional LiDAR 3D depth cutoff matte
        var maskCI: CIImage? = visionMask
        if useDepth, let dpb = depthPB {
            let depthCI = CIImage(cvPixelBuffer: dpb)
            let sx = extent.width / max(1, depthCI.extent.width)
            let sy = extent.height / max(1, depthCI.extent.height)
            let scaledDepth = depthCI.transformed(by: CGAffineTransform(scaleX: sx, y: sy))
            let feather: CGFloat = 0.10 // 10 cm smooth depth transition
            let slope = -1.0 / feather
            let bias = (CGFloat(cutoff) + feather * 0.5) / feather
            let depthMatte = scaledDepth
                .applyingFilter("CIColorMatrix", parameters: [
                    "inputRVector": CIVector(x: slope, y: 0, z: 0, w: 0),
                    "inputGVector": CIVector(x: slope, y: 0, z: 0, w: 0),
                    "inputBVector": CIVector(x: slope, y: 0, z: 0, w: 0),
                    "inputAVector": CIVector(x: 0, y: 0, z: 0, w: 0),
                    "inputBiasVector": CIVector(x: bias, y: bias, z: bias, w: 1),
                ])
                .applyingFilter("CIColorClamp", parameters: [
                    "inputMinComponents": CIVector(x: 0, y: 0, z: 0, w: 1),
                    "inputMaxComponents": CIVector(x: 1, y: 1, z: 1, w: 1),
                ])
                .cropped(to: extent)

            if let vm = maskCI {
                // Fuse: Vision ANE crisp edges × LiDAR 3D depth plane
                let vmScaled = vm.extent == extent ? vm : vm.transformed(by: CGAffineTransform(scaleX: extent.width / max(1, vm.extent.width), y: extent.height / max(1, vm.extent.height)))
                maskCI = vmScaled.applyingFilter("CIMultiplyCompositing", parameters: [kCIInputBackgroundImageKey: depthMatte]).cropped(to: extent)
            } else {
                maskCI = depthMatte
            }
        }

        guard var finalMask = maskCI else { return videoCI }
        if finalMask.extent != extent {
            finalMask = finalMask.transformed(by: CGAffineTransform(scaleX: extent.width / max(1, finalMask.extent.width), y: extent.height / max(1, finalMask.extent.height))).cropped(to: extent)
        }

        // Transparent export: true RGBA alpha PNG!
        if bg == .transparent && exportMode {
            let clearBg = CIImage(color: .clear).cropped(to: extent)
            return videoCI.applyingFilter("CIBlendWithMask", parameters: [
                kCIInputBackgroundImageKey: clearBg,
                kCIInputMaskImageKey: finalMask,
            ]).cropped(to: extent)
        }

        // Compute studio background
        let studioBg: CIImage
        switch bg {
        case .none:
            studioBg = videoCI
        case .dim:
            studioBg = videoCI
                .applyingFilter("CIColorControls", parameters: [kCIInputSaturationKey: 0.35, kCIInputBrightnessKey: -0.35, kCIInputContrastKey: 0.92])
                .cropped(to: extent)
        case .white:
            studioBg = CIImage(color: CIColor(red: 0.97, green: 0.975, blue: 0.99, alpha: 1)).cropped(to: extent)
        case .black:
            studioBg = CIImage(color: CIColor(red: 0.03, green: 0.03, blue: 0.045, alpha: 1)).cropped(to: extent)
        case .grid:
            studioBg = gridBackdrop(for: extent)
        case .blur:
            studioBg = videoCI.clampedToExtent()
                .applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: 22])
                .applyingFilter("CIColorControls", parameters: [kCIInputBrightnessKey: -0.06])
                .cropped(to: extent)
        case .transparent:
            studioBg = checkerBackdrop(for: extent)
        }

        // Blend studio background with original according to strength slider
        let blendedBg: CIImage
        if str >= 0.99 {
            blendedBg = studioBg
        } else {
            let strMask = CIImage(color: CIColor(red: CGFloat(str), green: CGFloat(str), blue: CGFloat(str), alpha: 1)).cropped(to: extent)
            blendedBg = studioBg.applyingFilter("CIBlendWithMask", parameters: [
                kCIInputBackgroundImageKey: videoCI,
                kCIInputMaskImageKey: strMask,
            ]).cropped(to: extent)
        }

        var result = videoCI.applyingFilter("CIBlendWithMask", parameters: [
            kCIInputBackgroundImageKey: blendedBg,
            kCIInputMaskImageKey: finalMask,
        ]).cropped(to: extent)

        // Razor-thin reactive emerald/cyan edge contour in live preview only
        if glow {
            let rim = finalMask
                .applyingFilter("CIMorphologyGradient", parameters: [kCIInputRadiusKey: 2.0])
                .applyingFilter("CIColorMatrix", parameters: [
                    "inputRVector": CIVector(x: 0.16, y: 0, z: 0, w: 0),
                    "inputGVector": CIVector(x: 0.92, y: 0, z: 0, w: 0),
                    "inputBVector": CIVector(x: 0.68, y: 0, z: 0, w: 0),
                    "inputAVector": CIVector(x: 0.95, y: 0, z: 0, w: 0),
                ])
                .cropped(to: extent)
            result = rim.composited(over: result).cropped(to: extent)
        }

        return result
    }

    private func gridBackdrop(for extent: CGRect) -> CIImage {
        if cachedGridSize == extent.size, let cached = cachedGridCI { return cached }
        let w = max(2, Int(extent.width))
        let h = max(2, Int(extent.height))
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: w, height: h))
        let img = renderer.image { ctx in
            let cg = ctx.cgContext
            let colors = [UIColor(red: 0.05, green: 0.04, blue: 0.12, alpha: 1).cgColor,
                          UIColor(red: 0.12, green: 0.06, blue: 0.24, alpha: 1).cgColor,
                          UIColor(red: 0.03, green: 0.03, blue: 0.08, alpha: 1).cgColor] as CFArray
            if let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 0.48, 1]) {
                cg.drawLinearGradient(grad, start: CGPoint(x: 0, y: 0), end: CGPoint(x: 0, y: CGFloat(h)), options: [])
            }
            let hy = CGFloat(h) * 0.48
            cg.setStrokeColor(UIColor(red: 0.28, green: 0.75, blue: 0.99, alpha: 0.32).cgColor)
            cg.setLineWidth(1.5)
            // Perspective floor horizontal lines
            for i in 1...14 {
                let t = pow(CGFloat(i) / 14.0, 2.0)
                let y = hy + t * (CGFloat(h) - hy)
                cg.move(to: CGPoint(x: 0, y: y))
                cg.addLine(to: CGPoint(x: CGFloat(w), y: y))
            }
            // Perspective rays from horizon center
            let cx = CGFloat(w) * 0.5
            for i in -8...8 {
                cg.move(to: CGPoint(x: cx + CGFloat(i) * 18, y: hy))
                cg.addLine(to: CGPoint(x: cx + CGFloat(i) * CGFloat(w) * 0.28, y: CGFloat(h)))
            }
            cg.strokePath()
            // Subtle horizon glow
            cg.setStrokeColor(UIColor(red: 0.65, green: 0.35, blue: 0.98, alpha: 0.65).cgColor)
            cg.setLineWidth(2.5)
            cg.move(to: CGPoint(x: 0, y: hy))
            cg.addLine(to: CGPoint(x: CGFloat(w), y: hy))
            cg.strokePath()
        }
        let ci = (CIImage(image: img) ?? CIImage(color: .black)).cropped(to: extent)
        cachedGridSize = extent.size
        cachedGridCI = ci
        return ci
    }

    private func checkerBackdrop(for extent: CGRect) -> CIImage {
        if cachedCheckerSize == extent.size, let cached = cachedCheckerCI { return cached }
        let f = CIFilter.checkerboardGenerator()
        f.color0 = CIColor(red: 0.14, green: 0.14, blue: 0.18, alpha: 1)
        f.color1 = CIColor(red: 0.22, green: 0.22, blue: 0.27, alpha: 1)
        f.width = 18
        let ci = (f.outputImage ?? CIImage(color: .gray)).cropped(to: extent)
        cachedCheckerSize = extent.size
        cachedCheckerCI = ci
        return ci
    }

    // MARK: - MTKViewDelegate (60 FPS preview)
    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

    func draw(in view: MTKView) {
        stateLock.lock()
        let src = latestVideoCI
        stateLock.unlock()
        guard let videoCI = src,
              let drawable = view.currentDrawable,
              let queue = commandQueue,
              let cmdBuf = queue.makeCommandBuffer() else { return }

        let comp = buildComposite(videoCI: videoCI, exportMode: false)
        let dSize = view.drawableSize
        guard dSize.width > 0, dSize.height > 0 else { return }

        // Aspect-fill (cover) full-bleed onto MTKView drawable
        let scale = max(dSize.width / max(1, comp.extent.width), dSize.height / max(1, comp.extent.height))
        let sw = comp.extent.width * scale
        let sh = comp.extent.height * scale
        let tx = (dSize.width - sw) * 0.5
        let ty = (dSize.height - sh) * 0.5
        let fitted = comp.transformed(by: CGAffineTransform(scaleX: scale, y: scale).concatenating(CGAffineTransform(translationX: tx, y: ty)))

        let bounds = CGRect(origin: .zero, size: dSize)
        ciContext.render(fitted, to: drawable.texture, commandBuffer: cmdBuf, bounds: bounds, colorSpace: CGColorSpaceCreateDeviceRGB())
        cmdBuf.present(drawable)
        cmdBuf.commit()
    }

    // MARK: - Photo & Hardware H.264 Video Capture
    func triggerPhoto() {
        stateLock.lock()
        pendingPhotoCapture = true
        stateLock.unlock()
    }

    private func capturePhotoFromFrame(videoCI: CIImage) {
        let comp = buildComposite(videoCI: videoCI, exportMode: true)
        guard let cg = ciContext.createCGImage(comp, from: comp.extent) else { return }
        let uiImg = UIImage(cgImage: cg)
        stateLock.lock()
        let isAlpha = (cfgBg == .transparent)
        let bgName = cfgBg.rawValue
        stateLock.unlock()

        let data: Data?
        let mime: String
        let ext: String
        if isAlpha {
            data = uiImg.pngData()
            mime = "image/png"
            ext = "png"
        } else {
            data = uiImg.jpegData(compressionQuality: 0.92)
            mime = "image/jpeg"
            ext = "jpg"
        }
        guard let finalData = data else { return }
        DispatchQueue.main.async {
            self.reviewedPhotoData = finalData
            self.reviewedPhotoMime = mime
            self.reviewedPhotoFilename = "labmask-\(bgName)-\(Int(Date().timeIntervalSince1970)).\(ext)"
        }
    }

    func toggleRecording() {
        if isRecording {
            stopRecordingIfNeeded(discard: false)
        } else {
            startRecording()
        }
    }

    private func startRecording() {
        stateLock.lock()
        let extent = latestVideoCI?.extent ?? CGRect(x: 0, y: 0, width: 720, height: 1280)
        stateLock.unlock()

        let w = max(2, Int(extent.width) / 2 * 2)
        let h = max(2, Int(extent.height) / 2 * 2)
        let outURL = workDir.appendingPathComponent("labmask-\(UUID().uuidString).mp4")
        try? FileManager.default.createDirectory(at: workDir, withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: outURL)

        do {
            let aw = try AVAssetWriter(outputURL: outURL, fileType: .mp4)
            let settings: [String: Any] = [
                AVVideoCodecKey: AVVideoCodecType.h264,
                AVVideoWidthKey: w,
                AVVideoHeightKey: h,
                AVVideoCompressionPropertiesKey: [
                    AVVideoAverageBitRateKey: 5_000_000,
                    AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                ],
            ]
            let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
            input.expectsMediaDataInRealTime = true
            let attrs: [String: Any] = [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
                kCVPixelBufferWidthKey as String: w,
                kCVPixelBufferHeightKey as String: h,
                kCVPixelBufferMetalCompatibilityKey as String: true,
            ]
            let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: attrs)
            guard aw.canAdd(input) else { return }
            aw.add(input)
            aw.startWriting()

            videoQueue.async {
                self.writer = aw
                self.writerInput = input
                self.writerAdaptor = adaptor
                self.recordingURL = outURL
                self.recordStartedAt = nil
                self.videoPosterCaptured = false
                self.pendingVideoPoster = nil
            }

            DispatchQueue.main.async {
                self.isRecording = true
                self.recordSeconds = 0
                self.recordTimer?.invalidate()
                self.recordTimer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
                    guard let self else { return }
                    self.recordSeconds += 1
                    if self.recordSeconds >= 30 {
                        self.stopRecordingIfNeeded(discard: false)
                    }
                }
            }
        } catch {
            DispatchQueue.main.async { self.cameraError = "Nepodařilo se spustit nahrávání videa." }
        }
    }

    private func appendVideoFrame(videoCI: CIImage, pts: CMTime) {
        guard let aw = writer, let input = writerInput, let adaptor = writerAdaptor,
              aw.status == .writing, input.isReadyForMoreMediaData else { return }

        if recordStartedAt == nil {
            aw.startSession(atSourceTime: pts)
            recordStartedAt = pts
        }
        guard let pool = adaptor.pixelBufferPool else { return }
        var pbOut: CVPixelBuffer?
        guard CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pbOut) == kCVReturnSuccess, let pb = pbOut else { return }

        let comp = buildComposite(videoCI: videoCI, exportMode: true)
        ciContext.render(comp, to: pb, bounds: comp.extent, colorSpace: CGColorSpaceCreateDeviceRGB())
        adaptor.append(pb, withPresentationTime: pts)

        if !videoPosterCaptured {
            videoPosterCaptured = true
            if let cg = ciContext.createCGImage(comp, from: comp.extent) {
                let img = UIImage(cgImage: cg)
                let scale = min(1.0, 640.0 / max(img.size.width, img.size.height, 1))
                let sz = CGSize(width: max(2, img.size.width * scale), height: max(2, img.size.height * scale))
                let r = UIGraphicsImageRenderer(size: sz)
                pendingVideoPoster = r.image { _ in img.draw(in: CGRect(origin: .zero, size: sz)) }.jpegData(compressionQuality: 0.8)
            }
        }
    }

    private func stopRecordingIfNeeded(discard: Bool) {
        DispatchQueue.main.async {
            self.recordTimer?.invalidate()
            self.recordTimer = nil
            self.isRecording = false
        }
        videoQueue.async { [weak self] in
            guard let self, let aw = self.writer, let input = self.writerInput else { return }
            let url = self.recordingURL
            let poster = self.pendingVideoPoster
            self.writer = nil
            self.writerInput = nil
            self.writerAdaptor = nil
            self.recordingURL = nil
            self.recordStartedAt = nil

            input.markAsFinished()
            aw.finishWriting {
                if discard {
                    if let url { try? FileManager.default.removeItem(at: url) }
                    return
                }
                if aw.status == .completed, let url {
                    DispatchQueue.main.async {
                        self.reviewedVideoURL = url
                        self.reviewedVideoPoster = poster
                    }
                }
            }
        }
    }

    func discardReview() {
        reviewedPhotoData = nil
        if let u = reviewedVideoURL { try? FileManager.default.removeItem(at: u) }
        reviewedVideoURL = nil
        reviewedVideoPoster = nil
    }
}

@available(iOS 17.0, *)
private struct MetalPreviewView: UIViewRepresentable {
    @ObservedObject var engine: NativeLabEngine

    func makeUIView(context: Context) -> MTKView {
        let v = MTKView(frame: .zero, device: engine.metalDevice)
        v.framebufferOnly = false
        v.isPaused = true
        v.enableSetNeedsDisplay = false
        v.delegate = engine
        v.backgroundColor = .black
        engine.mtkView = v
        return v
    }

    func updateUIView(_ uiView: MTKView, context: Context) {}
}

@available(iOS 17.0, *)
struct NativeLabMaskingView: View {
    let title: String
    let completion: (Result<NativeLabOutput, Error>) -> Void

    @StateObject private var engine: NativeLabEngine
    @State private var showBgSheet = false
    @State private var showMenu = false
    @State private var shareItem: Any? = nil
    @State private var showShareSheet = false

    init(title: String, workDir: URL, initialMode: String, initialBg: String, initialStrength: Float,
         completion: @escaping (Result<NativeLabOutput, Error>) -> Void) {
        self.title = title
        self.completion = completion
        _engine = StateObject(wrappedValue: NativeLabEngine(workDir: workDir, initialMode: initialMode, initialBg: initialBg, initialStrength: initialStrength))
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            // 100% Full-bleed 60 FPS Metal Camera Canvas
            GeometryReader { geo in
                MetalPreviewView(engine: engine)
                    .ignoresSafeArea()
                    .contentShape(Rectangle())
                    .onTapGesture { loc in
                        if showBgSheet || showMenu {
                            showBgSheet = false
                            showMenu = false
                            return
                        }
                        let nx = max(0.02, min(0.98, loc.x / max(1, geo.size.width)))
                        let ny = max(0.02, min(0.98, loc.y / max(1, geo.size.height)))
                        engine.handleTap(normalized: CGPoint(x: nx, y: ny))
                    }

                if let pt = engine.tapPoint {
                    Circle()
                        .stroke(Color.cyan, lineWidth: 2)
                        .frame(width: 44, height: 44)
                        .position(x: pt.x * geo.size.width, y: pt.y * geo.size.height)
                        .allowsHitTesting(false)
                }
            }
            .ignoresSafeArea()

            // Floating Liquid Glass HUD (unified 4-corner 12pt rail grid)
            VStack(spacing: 8) {
                // Top floating bar: ✕ left, centered status badge, ⋯ right
                HStack(spacing: 8) {
                    Button {
                        engine.stop()
                        completion(.failure(CancellationError()))
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundColor(.white)
                            .frame(width: 44, height: 44)
                            .background(.ultraThinMaterial, in: Circle())
                            .overlay(Circle().stroke(Color.white.opacity(0.18), lineWidth: 1))
                    }

                    Spacer(minLength: 4)

                    // Live ANE + LiDAR status badge (dead-center)
                    HStack(spacing: 6) {
                        Circle()
                            .fill(engine.instanceCount > 0 ? Color.green : Color.orange)
                            .frame(width: 8, height: 8)
                        Text(statusBadgeText)
                            .font(.system(size: 12, weight: .bold))
                            .foregroundColor(.white)
                            .lineLimit(1)
                    }
                    .padding(.horizontal, 12)
                    .frame(height: 36)
                    .background(Color.black.opacity(0.62), in: Capsule())
                    .overlay(Capsule().stroke(Color.white.opacity(0.2), lineWidth: 1))

                    Spacer(minLength: 4)

                    Button {
                        showBgSheet = false
                        showMenu.toggle()
                    } label: {
                        Image(systemName: "ellipsis")
                            .font(.system(size: 18, weight: .bold))
                            .foregroundColor(.white)
                            .frame(width: 44, height: 44)
                            .background(showMenu ? AnyShapeStyle(Color.purple.opacity(0.7)) : AnyShapeStyle(.ultraThinMaterial), in: Circle())
                            .overlay(Circle().stroke(Color.white.opacity(0.18), lineWidth: 1))
                    }
                }
                .padding(.horizontal, 12)
                .padding(.top, 10)

                // Second row: centered REC pill (when recording) + 1-tap circular Torch tucked plumb under ⋯
                HStack(alignment: .top) {
                    Color.clear.frame(width: 44, height: 1)

                    Spacer()

                    if engine.isRecording {
                        HStack(spacing: 6) {
                            Circle().fill(Color.white).frame(width: 7, height: 7)
                            Text(String(format: "%02d:%02d", engine.recordSeconds / 60, engine.recordSeconds % 60))
                                .font(.system(size: 13, weight: .bold).monospacedDigit())
                                .foregroundColor(.white)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Color.red.opacity(0.92), in: Capsule())
                    }

                    Spacer()

                    Button {
                        engine.toggleTorch()
                    } label: {
                        Image(systemName: engine.torchOn ? "flashlight.on.fill" : "flashlight.off.fill")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundColor(engine.torchOn ? Color(red: 0.1, green: 0.06, blue: 0.19) : .white)
                            .frame(width: 44, height: 44)
                            .background(engine.torchOn ? AnyShapeStyle(Color.yellow.opacity(0.92)) : AnyShapeStyle(.ultraThinMaterial), in: Circle())
                            .overlay(Circle().stroke(engine.torchOn ? Color.yellow : Color.white.opacity(0.18), lineWidth: 1))
                    }
                    .accessibilityLabel("Svítilna")
                }
                .padding(.horizontal, 12)

                // Floating ⋯ Glass Settings Popover
                if showMenu {
                    VStack(spacing: 8) {
                        Toggle(isOn: Binding(get: { engine.edgeGlow }, set: { engine.edgeGlow = $0; engine.syncConfigToLock() })) {
                            Label("Reaktivní obrys", systemImage: "eye")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundColor(.white)
                        }
                        .tint(.purple)

                        if engine.lidarAvailable {
                            Toggle(isOn: Binding(get: { engine.depthGateEnabled }, set: { engine.depthGateEnabled = $0; engine.syncConfigToLock() })) {
                                Label("LiDAR hloubkový řez", systemImage: "cube.transparent")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundColor(.white)
                            }
                            .tint(.cyan)
                        }

                        if engine.tapPoint != nil {
                            Button {
                                engine.resetFocus()
                                showMenu = false
                            } label: {
                                Label("Odemknout zamčenou instanci", systemImage: "sparkles")
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundColor(.white)
                                    .frame(maxWidth: .infinity, minHeight: 42)
                                    .background(Color.white.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
                            }
                        }
                    }
                    .padding(14)
                    .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 20))
                    .overlay(RoundedRectangle(cornerRadius: 20).stroke(Color.white.opacity(0.2), lineWidth: 1))
                    .padding(.horizontal, 12)
                    .transition(.opacity.combined(with: .move(edge: .top)))
                }

                Spacer()

                if let err = engine.cameraError {
                    Text(err)
                        .font(.footnote.weight(.semibold))
                        .foregroundColor(.white)
                        .multilineTextAlignment(.center)
                        .padding(12)
                        .background(Color.red.opacity(0.8), in: RoundedRectangle(cornerRadius: 14))
                        .padding(.horizontal, 12)
                }

                // Floating Glass Studio Backdrop + LiDAR Depth Sheet
                if showBgSheet {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Studio pozadí (Neural Engine)")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundColor(.white)

                        LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                            ForEach(NativeLabBg.allCases) { mode in
                                Button {
                                    engine.bgMode = mode
                                    if mode != .none && engine.strength < 0.05 { engine.strength = 0.92 }
                                    engine.syncConfigToLock()
                                } label: {
                                    Text(mode.label)
                                        .font(.system(size: 12.5, weight: .semibold))
                                        .foregroundColor(.white)
                                        .frame(maxWidth: .infinity, minHeight: 44)
                                        .background(engine.bgMode == mode ? Color.cyan.opacity(0.35) : Color.white.opacity(0.10), in: RoundedRectangle(cornerRadius: 12))
                                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(engine.bgMode == mode ? Color.cyan : Color.white.opacity(0.14), lineWidth: 1.5))
                                }
                            }
                        }

                        if engine.bgMode != .none {
                            HStack {
                                Text("Síla")
                                    .font(.caption.weight(.semibold))
                                    .foregroundColor(.white.opacity(0.8))
                                    .frame(width: 54, alignment: .leading)
                                Slider(value: Binding(get: { engine.strength }, set: { engine.strength = $0; engine.syncConfigToLock() }), in: 0...1)
                                    .tint(.cyan)
                                Text("\(Int(engine.strength * 100)) %")
                                    .font(.caption.monospacedDigit())
                                    .foregroundColor(.white)
                                    .frame(width: 42, alignment: .trailing)
                            }
                        }

                        if engine.lidarAvailable && engine.depthGateEnabled {
                            HStack {
                                Text("Hloubka")
                                    .font(.caption.weight(.semibold))
                                    .foregroundColor(.cyan)
                                    .frame(width: 54, alignment: .leading)
                                Slider(value: Binding(get: { engine.depthCutoff }, set: { engine.depthCutoff = $0; engine.syncConfigToLock() }), in: 0.25...2.0)
                                    .tint(.cyan)
                                Text(String(format: "%.2fm", engine.depthCutoff))
                                    .font(.caption.monospacedDigit())
                                    .foregroundColor(.cyan)
                                    .frame(width: 46, alignment: .trailing)
                            }
                        }
                    }
                    .padding(14)
                    .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 22))
                    .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.white.opacity(0.22), lineWidth: 1))
                    .padding(.horizontal, 12)
                }

                // Bottom Liquid Glass dock (unified 12pt side rails + dead-center shutter)
                VStack(spacing: 10) {
                    Text(engine.tapPoint == nil ? "Ťukni na předmět pro zamčení instance" : "Instance zamčena ✓ · Ťukni jinam nebo Odemknout v ⋯")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundColor(.white.opacity(0.92))
                        .lineLimit(1)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 5)
                        .background(Color.black.opacity(0.58), in: Capsule())

                    // Foto | Video switcher
                    HStack(spacing: 4) {
                        modeTab(id: "photo", label: "Foto", icon: "camera.fill")
                        modeTab(id: "video", label: "Video", icon: "video.fill")
                    }
                    .padding(3)
                    .background(.ultraThinMaterial, in: Capsule())
                    .overlay(Capsule().stroke(Color.white.opacity(0.18), lineWidth: 1))
                    .disabled(engine.isRecording)

                    // Shutter row: balanced 3-slot layout so shutter stays dead-center (0pt offset)
                    HStack(spacing: 8) {
                        // Left: quick LiDAR toggle (on Pro) or spacer
                        Group {
                            if engine.lidarAvailable {
                                Button {
                                    engine.depthGateEnabled.toggle()
                                    engine.syncConfigToLock()
                                } label: {
                                    Label(engine.depthGateEnabled ? String(format: "%.2fm", engine.depthCutoff) : "LiDAR", systemImage: "cube.transparent")
                                        .font(.system(size: 13, weight: .bold))
                                        .foregroundColor(.white)
                                        .lineLimit(1)
                                        .padding(.horizontal, 12)
                                        .frame(minHeight: 46)
                                        .background(engine.depthGateEnabled ? Color.cyan.opacity(0.38) : Color.black.opacity(0.5), in: Capsule())
                                        .overlay(Capsule().stroke(engine.depthGateEnabled ? Color.cyan : Color.white.opacity(0.2), lineWidth: 1))
                                }
                            } else {
                                Color.clear.frame(height: 46)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)

                        // Center shutter
                        Button {
                            showBgSheet = false
                            showMenu = false
                            if engine.captureMode == "video" {
                                engine.toggleRecording()
                            } else {
                                engine.triggerPhoto()
                            }
                        } label: {
                            ZStack {
                                Circle()
                                    .stroke(engine.captureMode == "video" ? Color.red.opacity(0.9) : Color.white, lineWidth: 3.5)
                                    .frame(width: 72, height: 72)
                                if engine.isRecording {
                                    RoundedRectangle(cornerRadius: 8)
                                        .fill(Color.red)
                                        .frame(width: 30, height: 30)
                                } else {
                                    Circle()
                                        .fill(engine.captureMode == "video" ? Color.red : Color.white)
                                        .frame(width: 58, height: 58)
                                }
                            }
                        }

                        // Right: Pozadí ▾ trigger
                        Button {
                            showMenu = false
                            showBgSheet.toggle()
                        } label: {
                            HStack(spacing: 5) {
                                Text(engine.bgMode.label)
                                    .font(.system(size: 13, weight: .bold))
                                    .lineLimit(1)
                                Image(systemName: "chevron.down")
                                    .font(.system(size: 11, weight: .bold))
                            }
                            .foregroundColor(.white)
                            .padding(.horizontal, 14)
                            .frame(minHeight: 46)
                            .background(showBgSheet ? Color.cyan.opacity(0.38) : Color.black.opacity(0.5), in: Capsule())
                            .overlay(Capsule().stroke(showBgSheet ? Color.cyan : Color.white.opacity(0.22), lineWidth: 1))
                        }
                        .disabled(engine.isRecording)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                    }
                    .padding(.horizontal, 12)
                }
                .padding(.bottom, 14)
            }

            // FULL-SCREEN REVIEW SHEET (always on top zIndex 50 — NEVER overlapped by bottom dock!)
            if let photoData = engine.reviewedPhotoData, let img = UIImage(data: photoData) {
                reviewOverlay(
                    media: AnyView(
                        Image(uiImage: img)
                            .resizable()
                            .scaledToFit()
                            .clipShape(RoundedRectangle(cornerRadius: 18))
                    ),
                    onDiscard: { engine.discardReview() },
                    onShare: {
                        shareItem = photoData
                        showShareSheet = true
                    },
                    onSave: {
                        let d = photoData
                        let mime = engine.reviewedPhotoMime
                        let name = engine.reviewedPhotoFilename
                        engine.stop()
                        completion(.success(NativeLabOutput(kind: .photo(data: d, mime: mime, filename: name))))
                    }
                )
                .zIndex(50)
            } else if let vidURL = engine.reviewedVideoURL {
                reviewOverlay(
                    media: AnyView(
                        VideoPlayer(player: AVPlayer(url: vidURL))
                            .clipShape(RoundedRectangle(cornerRadius: 18))
                    ),
                    onDiscard: { engine.discardReview() },
                    onShare: {
                        shareItem = vidURL
                        showShareSheet = true
                    },
                    onSave: {
                        let u = vidURL
                        let p = engine.reviewedVideoPoster
                        engine.stop()
                        completion(.success(NativeLabOutput(kind: .video(url: u, poster: p))))
                    }
                )
                .zIndex(50)
            }
        }
        .onAppear { engine.start() }
        .onDisappear { engine.stop() }
        .sheet(isPresented: $showShareSheet) {
            if let item = shareItem {
                ActivitySheet(items: [item])
            }
        }
    }

    private var statusBadgeText: String {
        if engine.bgMode == .none { return "60 FPS Kamera" }
        let ms = engine.visionMs > 0 ? " · \(engine.visionMs) ms" : ""
        let lid = (engine.lidarAvailable && engine.depthGateEnabled) ? String(format: " · LiDAR %.2fm", engine.depthCutoff) : ""
        return "ANE\(ms)\(lid)"
    }

    private func modeTab(id: String, label: String, icon: String) -> some View {
        Button {
            engine.captureMode = id
        } label: {
            Label(label, systemImage: icon)
                .font(.system(size: 12.5, weight: .bold))
                .foregroundColor(.white)
                .padding(.horizontal, 14)
                .frame(minHeight: 38)
                .background(
                    Group {
                        if engine.captureMode == id {
                            LinearGradient(colors: [Color(red: 0.49, green: 0.23, blue: 0.93), Color(red: 0.88, green: 0.20, blue: 0.56)], startPoint: .leading, endPoint: .trailing)
                        } else {
                            Color.clear
                        }
                    }
                )
                .clipShape(Capsule())
        }
    }

    private func reviewOverlay(media: AnyView, onDiscard: @escaping () -> Void, onShare: @escaping () -> Void, onSave: @escaping () -> Void) -> some View {
        VStack(spacing: 14) {
            media
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            HStack(spacing: 10) {
                Button("Zahodit", action: onDiscard)
                    .buttonStyle(GlassPillButtonStyle(primary: false))
                Button {
                    onShare()
                } label: {
                    Image(systemName: "square.and.arrow.up")
                }
                .buttonStyle(GlassPillButtonStyle(primary: false))
                Button("Uložit do sbírky", action: onSave)
                    .buttonStyle(GlassPillButtonStyle(primary: true))
            }
        }
        .padding(16)
        .background(Color(red: 0.04, green: 0.035, blue: 0.09).opacity(0.97).ignoresSafeArea())
    }
}

private struct ActivitySheet: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}
