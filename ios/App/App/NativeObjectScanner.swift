import Foundation
import ImageIO
import SwiftUI
import QuickLook
import UIKit
#if canImport(RealityKit)
import RealityKit
#endif

/// In-app iOS 17+ LiDAR small-object 3D scanner powered by Apple RealityKit ObjectCaptureSession
/// + on-device PhotogrammetrySession (with automatic object masking & USDZ -> GLB conversion).
/// Runs 100% inside Rarityfolio without ever leaving the app or launching Spacesnaiper.
@available(iOS 17.0, *)
struct NativeObjectScanOutput {
    enum Kind {
        case glb(url: URL, poster: Data?)
        case usdz(url: URL, poster: Data?)
        case frames(jpegs: [Data])
    }
    let kind: Kind
}

@available(iOS 17.0, *)
@MainActor
struct NativeObjectScannerView: View {
    static var isSupported: Bool {
        #if targetEnvironment(simulator)
        return false
        #else
        return ObjectCaptureSession.isSupported
        #endif
    }

    let title: String
    let workDir: URL
    let completion: (Result<NativeObjectScanOutput, Error>) -> Void

    @StateObject private var st = ObjectScanVM()
    @State private var scanID = UUID()
    @State private var dragStartIdx = 0

    private var scanFolder: URL { workDir.appendingPathComponent(scanID.uuidString, isDirectory: true) }
    private var imagesDir: URL { scanFolder.appendingPathComponent("images", isDirectory: true) }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            #if !targetEnvironment(simulator)
            if let session = st.session, !st.savedPhotos {
                ObjectCaptureView(session: session)
                    .ignoresSafeArea()
            }
            #endif

            VStack(spacing: 12) {
                // Liquid Glass top bar (unified 12pt corner grid)
                HStack {
                    Button {
                        finish(.failure(CancellationError()))
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundColor(.white)
                            .frame(width: 44, height: 44)
                            .background(.ultraThinMaterial, in: Circle())
                            .overlay(Circle().stroke(Color.white.opacity(0.18), lineWidth: 1))
                    }
                    Spacer()
                    Text(title)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundColor(.white)
                        .lineLimit(1)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .background(.ultraThinMaterial, in: Capsule())
                        .overlay(Capsule().stroke(Color.white.opacity(0.18), lineWidth: 1))
                    Spacer()
                    Color.clear.frame(width: 44, height: 44)
                }
                .padding(.horizontal, 12)
                .padding(.top, 10)

                // Interactive preview of captured angles / rendered 3D model so the screen is never black
                if st.savedPhotos {
                    capturedPreviewStage
                        .padding(.horizontal, 12)
                }

                Spacer(minLength: 4)

                if let err = st.error {
                    Text(err)
                        .font(.footnote.weight(.semibold))
                        .foregroundColor(.white)
                        .multilineTextAlignment(.center)
                        .padding(12)
                        .background(Color.red.opacity(0.75), in: RoundedRectangle(cornerRadius: 14))
                        .padding(.horizontal, 12)
                }

                // Bottom Liquid Glass controls
                VStack(spacing: 10) {
                    if let progress = st.progress {
                        VStack(spacing: 8) {
                            ProgressView(value: progress)
                                .tint(Color(red: 0.66, green: 0.33, blue: 0.97))
                            Text(st.statusLabel.isEmpty ? "Vytvářím 3D model v zařízení (\(Int(progress * 100)) %)…" : st.statusLabel)
                                .font(.footnote.weight(.semibold))
                                .foregroundColor(.white)
                        }
                        .padding(16)
                        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 20))
                    } else if let usdz = st.usdzURL {
                        VStack(spacing: 10) {
                            Text("3D model je hotový!")
                                .font(.headline)
                                .foregroundColor(.white)
                            HStack(spacing: 10) {
                                Button("Prohlédnout 3D") {
                                    st.previewURL = usdz
                                }
                                .buttonStyle(GlassPillButtonStyle(primary: false))

                                Button("Uložit do sbírky") {
                                    if let glb = st.glbURL {
                                        finish(.success(NativeObjectScanOutput(kind: .glb(url: glb, poster: st.posterData))))
                                    } else {
                                        finish(.success(NativeObjectScanOutput(kind: .usdz(url: usdz, poster: st.posterData))))
                                    }
                                }
                                .buttonStyle(GlassPillButtonStyle(primary: true))
                            }
                        }
                        .padding(14)
                        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 22))
                    } else if st.savedPhotos {
                        VStack(spacing: 10) {
                            if PhotogrammetrySession.isSupported {
                                Button("Vypočítat 3D model v telefonu") {
                                    reconstructOnDevice()
                                }
                                .buttonStyle(GlassPillButtonStyle(primary: true))
                                .frame(maxWidth: .infinity)
                            }
                            Button("Uložit jen jako 360° otáčení") {
                                exportSpinFrames()
                            }
                            .buttonStyle(GlassPillButtonStyle(primary: false))
                            .frame(maxWidth: .infinity)
                        }
                        .padding(14)
                        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 22))
                    } else {
                        #if !targetEnvironment(simulator)
                        if let session = st.session {
                            capturePhaseControls(session: session)
                        }
                        #endif
                    }
                }
                .padding(.horizontal, 12)
                .padding(.bottom, 14)
            }
        }
        .interactiveDismissDisabled()
        .quickLookPreview($st.previewURL)
        .task {
            #if !targetEnvironment(simulator)
            guard !st.didFinish, st.session == nil else { return }
            guard Self.isSupported else {
                finish(.failure(NSError(domain: "NativeObjectScanner", code: 1, userInfo: [NSLocalizedDescriptionKey: "LiDAR 3D skener není na tomto zařízení dostupný."])))
                return
            }
            do {
                try FileManager.default.createDirectory(at: imagesDir, withIntermediateDirectories: true)
            } catch {
                finish(.failure(error))
                return
            }
            let session = ObjectCaptureSession()
            st.session = session
            session.start(imagesDirectory: imagesDir)
            st.phase = session.state

            for await state in session.stateUpdates {
                guard !Task.isCancelled, !st.didFinish else { break }
                st.phase = state
                switch state {
                case .completed:
                    st.photoCount = listCapturedImages().count
                    // Free ARKit / LiDAR buffers immediately before PhotogrammetrySession runs
                    st.session = nil
                    if st.photoCount == 0 {
                        st.error = "Žádné snímky nebyly zachyceny. Zkus to znovu."
                        finish(.failure(CancellationError()))
                        return
                    }
                    st.savedPhotos = true
                    loadPreviewThumbs()
                    return
                case .failed(let err):
                    finish(.failure(err))
                    return
                default:
                    break
                }
            }
            #endif
        }
        #if !targetEnvironment(simulator)
        .task(id: st.session?.id) {
            guard let session = st.session else { return }
            for await done in session.userCompletedScanPassUpdates { st.passComplete = done }
        }
        .task(id: st.session?.id) {
            guard let session = st.session else { return }
            st.feedback = session.feedback
            for await fb in session.feedbackUpdates { st.feedback = fb }
        }
        .task(id: st.session?.id) {
            guard let session = st.session else { return }
            st.canTakeDetail = session.canRequestImageCapture
            for await ok in session.canRequestImageCaptureUpdates { st.canTakeDetail = ok }
        }
        #endif
        .onDisappear {
            if !st.didFinish && st.previewURL == nil {
                finish(.failure(CancellationError()))
            }
        }
    }

    #if !targetEnvironment(simulator)
    @ViewBuilder
    private func capturePhaseControls(session: ObjectCaptureSession) -> some View {
        switch st.phase {
        case .ready:
            VStack(spacing: 8) {
                Text("Namiř střed na předmět na stole")
                    .font(.footnote.weight(.semibold))
                    .foregroundColor(.white)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 7)
                    .background(.ultraThinMaterial, in: Capsule())
                Button("Označit předmět") {
                    st.error = session.startDetecting() ? nil : "Namiř kameru na celý předmět a zkus to znovu."
                }
                .buttonStyle(GlassPillButtonStyle(primary: true))
            }
        case .detecting:
            VStack(spacing: 8) {
                Text("Uprav rámeček kolem předmětu")
                    .font(.footnote.weight(.semibold))
                    .foregroundColor(.white)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 7)
                    .background(.ultraThinMaterial, in: Capsule())
                Button("Začít obcházet předmět") {
                    st.error = nil
                    session.startCapturing()
                }
                .buttonStyle(GlassPillButtonStyle(primary: true))
            }
        case .capturing:
            if st.preparingFlip {
                VStack(spacing: 10) {
                    Text("Otoč předmět na bok tak, aby byl vidět spodek i část už naskenované strany.")
                        .font(.footnote.weight(.semibold))
                        .foregroundColor(.white)
                        .multilineTextAlignment(.center)
                    HStack(spacing: 10) {
                        Button("Zrušit") {
                            st.preparingFlip = false
                            session.resume()
                        }
                        .buttonStyle(GlassPillButtonStyle(primary: false))
                        Button("Předmět je otočený") {
                            st.preparingFlip = false
                            st.passComplete = false
                            session.beginNewScanPassAfterFlip()
                            if session.isPaused { session.resume() }
                        }
                        .buttonStyle(GlassPillButtonStyle(primary: true))
                    }
                }
                .padding(14)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 20))
            } else {
                VStack(spacing: 8) {
                    Text(captureHint)
                        .font(.footnote.weight(.semibold))
                        .foregroundColor(.white)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 7)
                        .background(.ultraThinMaterial, in: Capsule())

                    HStack(spacing: 8) {
                        Button("Detail") {
                            if session.canRequestImageCapture { session.requestImageCapture() }
                        }
                        .disabled(!st.canTakeDetail)
                        .buttonStyle(GlassPillButtonStyle(primary: false))

                        if st.passComplete {
                            Button("Další oběh") {
                                session.beginNewScanPass()
                            }
                            .buttonStyle(GlassPillButtonStyle(primary: false))

                            if !st.feedback.contains(.objectNotFlippable) {
                                Button("Spodek") {
                                    session.pause()
                                    st.preparingFlip = true
                                }
                                .buttonStyle(GlassPillButtonStyle(primary: false))
                            }
                        }

                        Button("Dokončit") {
                            session.finish()
                        }
                        .buttonStyle(GlassPillButtonStyle(primary: true))
                    }
                }
            }
        default:
            ProgressView().tint(.white)
        }
    }

    private var captureHint: String {
        let fb = st.feedback
        if fb.contains(.outOfFieldOfView) { return "Vrať celý předmět doprostřed záběru" }
        if fb.contains(.environmentTooDark) || fb.contains(.environmentLowLight) { return "Přisviť předmět rovnoměrným světlem" }
        if fb.contains(.objectTooClose) { return "Poodstup — předmět je moc blízko" }
        if fb.contains(.objectTooFar) { return "Přistup o krok blíž" }
        if fb.contains(.movingTooFast) { return "Zpomal při obcházení" }
        if st.passComplete { return "Oběh hotový! Přidej jinou výšku nebo Dokončit ✓" }
        return "Pomalu obcházej předmět dokola"
    }
    #endif

    private func listCapturedImages() -> [URL] {
        let fm = FileManager.default
        guard let list = try? fm.contentsOfDirectory(at: imagesDir, includingPropertiesForKeys: [.fileSizeKey], options: [.skipsHiddenFiles]) else { return [] }
        return list.filter { ["heic", "heif", "jpg", "jpeg", "png"].contains($0.pathExtension.lowercased()) }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
    }

    /// Interactive captured-angle preview + filmstrip so the collector immediately sees their scanned
    /// object (and can drag to rotate through all captured angles) before running 3D reconstruction.
    @ViewBuilder
    private var capturedPreviewStage: some View {
        VStack(spacing: 10) {
            ZStack(alignment: .topLeading) {
                RoundedRectangle(cornerRadius: 22)
                    .fill(Color.white.opacity(0.06))
                    .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.white.opacity(0.18), lineWidth: 1))

                if let poster = st.posterData, st.usdzURL != nil, let img = UIImage(data: poster) {
                    Image(uiImage: img)
                        .resizable()
                        .scaledToFit()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .clipShape(RoundedRectangle(cornerRadius: 20))
                        .padding(6)
                } else if !st.previewThumbs.isEmpty {
                    let idx = max(0, min(st.previewThumbs.count - 1, st.previewIdx))
                    Image(uiImage: st.previewThumbs[idx])
                        .resizable()
                        .scaledToFit()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .clipShape(RoundedRectangle(cornerRadius: 20))
                        .padding(6)
                        .contentShape(Rectangle())
                        .gesture(
                            DragGesture(minimumDistance: 4)
                                .onChanged { val in
                                    let count = max(1, st.previewThumbs.count)
                                    let delta = Int((val.translation.width / 18.0).rounded())
                                    let next = ((dragStartIdx + delta) % count + count) % count
                                    if next != st.previewIdx { st.previewIdx = next }
                                }
                                .onEnded { _ in
                                    dragStartIdx = st.previewIdx
                                }
                        )
                } else {
                    VStack(spacing: 8) {
                        ProgressView().tint(.white)
                        Text("Načítám náhled \(st.photoCount) snímků…")
                            .font(.footnote.weight(.semibold))
                            .foregroundColor(.white.opacity(0.75))
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }

                // Corner status pill
                HStack(spacing: 6) {
                    Image(systemName: st.usdzURL != nil ? "cube.fill" : "view.3d")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundColor(st.usdzURL != nil ? .green : .cyan)
                    Text(
                        st.usdzURL != nil
                            ? "3D model hotový ✓"
                            : "✓ \(st.photoCount) snímků · táhni pro otočení"
                    )
                    .font(.system(size: 12, weight: .bold))
                    .foregroundColor(.white)
                }
                .padding(.horizontal, 11)
                .padding(.vertical, 6)
                .background(Color.black.opacity(0.62), in: Capsule())
                .overlay(Capsule().stroke(Color.white.opacity(0.2), lineWidth: 1))
                .padding(12)
            }
            .frame(maxWidth: .infinity)
            .frame(maxHeight: 360)

            // Horizontal filmstrip of captured angles
            if !st.previewThumbs.isEmpty && st.usdzURL == nil {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(Array(st.previewThumbs.enumerated()), id: \.offset) { idx, thumb in
                            Button {
                                st.previewIdx = idx
                                dragStartIdx = idx
                            } label: {
                                Image(uiImage: thumb)
                                    .resizable()
                                    .scaledToFill()
                                    .frame(width: 56, height: 56)
                                    .clipShape(RoundedRectangle(cornerRadius: 12))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 12)
                                            .stroke(st.previewIdx == idx ? Color.purple : Color.white.opacity(0.2), lineWidth: st.previewIdx == idx ? 2.5 : 1)
                                    )
                            }
                        }
                    }
                    .padding(.horizontal, 2)
                }
                .frame(height: 60)
            }
        }
    }

    private func loadPreviewThumbs() {
        let all = listCapturedImages()
        guard !all.isEmpty else { return }
        let maxThumbs = min(16, all.count)
        let pickedURLs: [URL] = (0..<maxThumbs).map { i in
            let idx = min(all.count - 1, Int(Double(i) / Double(maxThumbs) * Double(all.count)))
            return all[idx]
        }
        Task.detached(priority: .userInitiated) {
            var imgs = [UIImage]()
            imgs.reserveCapacity(pickedURLs.count)
            let opts: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceShouldCacheImmediately: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 640,
            ]
            for url in pickedURLs {
                autoreleasepool {
                    if let src = CGImageSourceCreateWithURL(url as CFURL, nil),
                       let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) {
                        imgs.append(UIImage(cgImage: cg))
                    }
                }
            }
            await MainActor.run {
                st.previewThumbs = imgs
                st.previewIdx = 0
                dragStartIdx = 0
            }
        }
    }

    private func reconstructOnDevice() {
        guard st.working == nil else { return }
        st.session = nil
        st.progress = 0.02
        st.statusLabel = "Počítám 3D model z LiDARu…"
        st.error = nil

        let srcImages = imagesDir
        let outFolder = scanFolder
        let usdzOut = outFolder.appendingPathComponent("model.usdz")
        let glbOut = outFolder.appendingPathComponent("model.glb")
        try? FileManager.default.removeItem(at: usdzOut)
        try? FileManager.default.removeItem(at: glbOut)

        st.working = Task {
            do {
                var cfg = PhotogrammetrySession.Configuration()
                cfg.isObjectMaskingEnabled = true
                let session = try PhotogrammetrySession(input: srcImages, configuration: cfg)
                try session.process(requests: [.modelFile(url: usdzOut, detail: .reduced)])

                var completedFile = false
                for try await event in session.outputs {
                    try Task.checkCancellation()
                    switch event {
                    case .requestProgress(_, let p):
                        await MainActor.run {
                            st.progress = max(0.02, min(0.92, p * 0.92))
                            st.statusLabel = "Vytvářím 3D model (\(Int(p * 100)) %)…"
                        }
                    case .requestError(_, let err):
                        throw err
                    case .requestComplete(_, .modelFile(let url)):
                        completedFile = (url == usdzOut)
                    case .processingComplete:
                        guard completedFile else {
                            throw NSError(domain: "NativeObjectScanner", code: 2, userInfo: [NSLocalizedDescriptionKey: "Výpočet modelu nebyl dokončen."])
                        }
                        await MainActor.run {
                            st.progress = 0.95
                            st.statusLabel = "Připravuji univerzální 3D formát (GLB)…"
                        }
                        let exported = await Task.detached(priority: .userInitiated) {
                            GLBExporter.exportUSDZToGLB(usdzURL: usdzOut, outputURL: glbOut)
                        }.value
                        let fallbackPoster: Data? = exported?.posterData ?? firstImagePoster(in: srcImages)
                        await MainActor.run {
                            st.usdzURL = usdzOut
                            st.glbURL = exported?.glbURL
                            st.posterData = fallbackPoster
                            st.progress = nil
                            st.statusLabel = ""
                            st.working = nil
                        }
                        return
                    case .processingCancelled:
                        throw CancellationError()
                    default:
                        break
                    }
                }
            } catch {
                await MainActor.run {
                    if !st.didFinish {
                        st.error = error.localizedDescription
                        st.progress = nil
                        st.statusLabel = ""
                        st.working = nil
                    }
                }
            }
        }
    }

    private func firstImagePoster(in dir: URL) -> Data? {
        guard let first = listCapturedImages().first,
              let img = UIImage(contentsOfFile: first.path) else { return nil }
        let scale = min(1.0, 640.0 / max(img.size.width, img.size.height, 1))
        let sz = CGSize(width: max(2, img.size.width * scale), height: max(2, img.size.height * scale))
        let r = UIGraphicsImageRenderer(size: sz)
        return r.image { _ in img.draw(in: CGRect(origin: .zero, size: sz)) }.jpegData(compressionQuality: 0.8)
    }

    private func exportSpinFrames() {
        let all = listCapturedImages()
        let maxN = min(16, all.count)
        guard maxN >= 4 else {
            st.error = "Je potřeba alespoň 4 snímky."
            return
        }
        var picked = [Data]()
        for i in 0..<maxN {
            let idx = min(all.count - 1, Int(Double(i) / Double(maxN) * Double(all.count)))
            if let img = UIImage(contentsOfFile: all[idx].path) {
                let scale = min(1.0, 960.0 / max(img.size.width, img.size.height, 1))
                let sz = CGSize(width: max(2, img.size.width * scale), height: max(2, img.size.height * scale))
                let r = UIGraphicsImageRenderer(size: sz)
                if let d = r.image(actions: { _ in img.draw(in: CGRect(origin: .zero, size: sz)) }).jpegData(compressionQuality: 0.82) {
                    picked.append(d)
                }
            }
        }
        finish(.success(NativeObjectScanOutput(kind: .frames(jpegs: picked))))
    }

    private func finish(_ res: Result<NativeObjectScanOutput, Error>) {
        guard !st.didFinish else { return }
        st.didFinish = true
        #if !targetEnvironment(simulator)
        if !st.savedPhotos { st.session?.cancel() }
        #endif
        st.working?.cancel()
        completion(res)
    }
}

@available(iOS 17.0, *)
@MainActor
private final class ObjectScanVM: ObservableObject {
    #if !targetEnvironment(simulator)
    @Published var session: ObjectCaptureSession?
    @Published var phase: ObjectCaptureSession.CaptureState = .initializing
    @Published var feedback: Set<ObjectCaptureSession.Feedback> = []
    #endif
    @Published var passComplete = false
    @Published var preparingFlip = false
    @Published var canTakeDetail = false
    @Published var savedPhotos = false
    @Published var photoCount = 0
    @Published var previewThumbs: [UIImage] = []
    @Published var previewIdx = 0
    @Published var progress: Double?
    @Published var statusLabel = ""
    @Published var error: String?
    @Published var usdzURL: URL?
    @Published var glbURL: URL?
    @Published var posterData: Data?
    @Published var previewURL: URL?
    var didFinish = false
    var working: Task<Void, Never>?
}

struct GlassPillButtonStyle: ButtonStyle {
    let primary: Bool
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 14, weight: .bold))
            .foregroundColor(.white)
            .padding(.horizontal, 16)
            .frame(minHeight: 46)
            .background(
                Group {
                    if primary {
                        LinearGradient(colors: [Color(red: 0.49, green: 0.23, blue: 0.93), Color(red: 0.88, green: 0.20, blue: 0.56)], startPoint: .leading, endPoint: .trailing)
                    } else {
                        Color.white.opacity(0.14)
                    }
                }
            )
            .clipShape(Capsule())
            .overlay(Capsule().stroke(Color.white.opacity(0.22), lineWidth: 1))
            .scaleEffect(configuration.isPressed ? 0.96 : 1.0)
    }
}
