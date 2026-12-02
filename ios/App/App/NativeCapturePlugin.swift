import AVFoundation
import Capacitor
import SwiftUI
import UIKit

/// Native iOS Capacitor 8 plugin powering in-app 3D LiDAR Object Capture (RealityKit + ModelIO GLB)
/// and 60 FPS Apple Neural Engine + LiDAR Depth LabMasking right inside Rarityfolio.
@objc(NativeCapture)
final class NativeCapture: CAPPlugin, CAPBridgedPlugin {
    let identifier = "NativeCapture"
    let jsName = "NativeCapture"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "capabilities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scanObject3D", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openLabMasking", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readChunk", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "releaseFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareBase64", returnType: CAPPluginReturnPromise),
    ].compactMap { $0 }

    private let workDir = FileManager.default.temporaryDirectory.appendingPathComponent("rf-native-capture", isDirectory: true)
    private var stagedFiles: [String: URL] = [:]
    private let filesLock = NSLock()

    override func load() {
        super.load()
        try? FileManager.default.createDirectory(at: workDir, withIntermediateDirectories: true)
    }

    private func stageFile(_ url: URL) -> (id: String, bytes: Int) {
        let id = UUID().uuidString
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        filesLock.lock()
        stagedFiles[id] = url
        filesLock.unlock()
        return (id, size)
    }

    @objc func capabilities(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var objectCapture = false
            var labMask = false
            var lidar = false
            if #available(iOS 17.0, *) {
                lidar = AVCaptureDevice.default(.builtInLiDARDepthCamera, for: .video, position: .back) != nil
                objectCapture = NativeObjectScannerView.isSupported
                labMask = true
            }
            call.resolve([
                "iosVersion": UIDevice.current.systemVersion,
                "objectCapture": objectCapture,
                "lidar": lidar,
                "labMask": labMask,
            ])
        }
    }

    @objc func scanObject3D(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? "3D sken předmětu"
        DispatchQueue.main.async { [weak self] in
            guard #available(iOS 17.0, *), NativeObjectScannerView.isSupported else {
                call.reject("object_capture_unavailable")
                return
            }
            guard let self, let host = self.bridge?.viewController, host.presentedViewController == nil else {
                call.reject("presenter_busy")
                return
            }
            var vcRef: UIViewController?
            let view = NativeObjectScannerView(title: title, workDir: self.workDir) { [weak self] result in
                DispatchQueue.main.async {
                    vcRef?.dismiss(animated: true) {
                        guard let self else { return }
                        switch result {
                        case .success(let out):
                            switch out.kind {
                            case .glb(let url, let poster):
                                let staged = self.stageFile(url)
                                call.resolve([
                                    "kind": "glb",
                                    "fileId": staged.id,
                                    "bytes": staged.bytes,
                                    "filename": "scan.glb",
                                    "posterBase64": poster?.base64EncodedString() ?? "",
                                ])
                            case .usdz(let url, let poster):
                                let staged = self.stageFile(url)
                                call.resolve([
                                    "kind": "usdz",
                                    "fileId": staged.id,
                                    "bytes": staged.bytes,
                                    "filename": "scan.usdz",
                                    "posterBase64": poster?.base64EncodedString() ?? "",
                                ])
                            case .frames(let jpegs):
                                call.resolve([
                                    "kind": "frames",
                                    "frames": jpegs.map { $0.base64EncodedString() },
                                ])
                            }
                        case .failure(let err):
                            if err is CancellationError {
                                call.resolve(["cancelled": true])
                            } else {
                                call.reject(err.localizedDescription)
                            }
                        }
                    }
                }
            }
            let hc = UIHostingController(rootView: view)
            hc.modalPresentationStyle = .fullScreen
            vcRef = hc
            host.present(hc, animated: true)
        }
    }

    @objc func openLabMasking(_ call: CAPPluginCall) {
        guard #available(iOS 17.0, *) else {
            call.reject("ios17_required")
            return
        }
        let title = call.getString("title") ?? "LabMasking"
        let mode = call.getString("mode") ?? "photo"
        let bgMode = call.getString("bgMode") ?? "grid"
        let strength = Float(call.getDouble("strength") ?? 0.92)

        DispatchQueue.main.async { [weak self] in
            guard let self, let host = self.bridge?.viewController, host.presentedViewController == nil else {
                call.reject("presenter_busy")
                return
            }
            var vcRef: UIViewController?
            let view = NativeLabMaskingView(title: title, workDir: self.workDir, initialMode: mode, initialBg: bgMode, initialStrength: strength) { [weak self] result in
                DispatchQueue.main.async {
                    vcRef?.dismiss(animated: true) {
                        guard let self else { return }
                        switch result {
                        case .success(let out):
                            switch out.kind {
                            case .photo(let data, let mime, let filename):
                                call.resolve([
                                    "kind": "photo",
                                    "data": data.base64EncodedString(),
                                    "mime": mime,
                                    "filename": filename,
                                ])
                            case .video(let url, let poster):
                                let staged = self.stageFile(url)
                                call.resolve([
                                    "kind": "video",
                                    "fileId": staged.id,
                                    "bytes": staged.bytes,
                                    "mime": "video/mp4",
                                    "filename": url.lastPathComponent,
                                    "posterBase64": poster?.base64EncodedString() ?? "",
                                ])
                            }
                        case .failure(let err):
                            if err is CancellationError {
                                call.resolve(["cancelled": true])
                            } else {
                                call.reject(err.localizedDescription)
                            }
                        }
                    }
                }
            }
            let hc = UIHostingController(rootView: view)
            hc.modalPresentationStyle = .fullScreen
            vcRef = hc
            host.present(hc, animated: true)
        }
    }

    @objc func readChunk(_ call: CAPPluginCall) {
        guard let id = call.getString("fileId"),
              let offset = call.getInt("offset"),
              let length = call.getInt("length"),
              offset >= 0, length > 0 else {
            call.reject("invalid_chunk_args")
            return
        }
        filesLock.lock()
        let url = stagedFiles[id]
        filesLock.unlock()
        guard let url else {
            call.reject("file_not_found")
            return
        }
        do {
            let fh = try FileHandle(forReadingFrom: url)
            defer { try? fh.close() }
            try fh.seek(toOffset: UInt64(offset))
            let chunk = try fh.read(upToCount: length) ?? Data()
            call.resolve(["data": chunk.base64EncodedString(), "bytes": chunk.count])
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func releaseFile(_ call: CAPPluginCall) {
        if let id = call.getString("fileId") {
            filesLock.lock()
            let url = stagedFiles.removeValue(forKey: id)
            filesLock.unlock()
            if let url { try? FileManager.default.removeItem(at: url) }
        }
        call.resolve(["ok": true])
    }

    @objc func shareBase64(_ call: CAPPluginCall) {
        guard let b64 = call.getString("data"),
              let data = Data(base64Encoded: b64) else {
            call.reject("invalid_data")
            return
        }
        let rawName = (call.getString("filename") ?? "rarityfolio-export.mp4") as NSString
        let cleanName = rawName.lastPathComponent.isEmpty ? "rarityfolio-export.mp4" : rawName.lastPathComponent
        let url = workDir.appendingPathComponent(UUID().uuidString + "-" + cleanName)
        do {
            try FileManager.default.createDirectory(at: workDir, withIntermediateDirectories: true)
            try data.write(to: url, options: .atomic)
        } catch {
            call.reject(error.localizedDescription)
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let host = self?.bridge?.viewController else {
                try? FileManager.default.removeItem(at: url)
                call.reject("unavailable")
                return
            }
            let top = host.presentedViewController ?? host
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = top.view
            sheet.popoverPresentationController?.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 1, height: 1)
            sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: url) }
            top.present(sheet, animated: true) { call.resolve(["ok": true]) }
        }
    }
}
