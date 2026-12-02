import UIKit
import Capacitor
import AVKit

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = CollectorViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
        // Launched by Spacesnaiper's answer: the web app is not loaded yet, so hand it over a moment later.
        for context in connectionOptions.urlContexts where isCaptureAnswer(context.url) {
            deliverCaptureAnswer(context.url, attempt: 0, delay: 1.5)
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for context in URLContexts where isCaptureAnswer(context.url) {
            deliverCaptureAnswer(context.url, attempt: 0, delay: 0)
        }
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    /// rarityfolio://capture?state=…&status=… from Spacesnaiper (server/collections-captures.mjs checks it).
    private func isCaptureAnswer(_ url: URL) -> Bool {
        url.scheme == "rarityfolio" && url.host == "capture" && url.absoluteString.count <= 4096
    }

    /// Opens #c-capture?url=… in the web app, which saves the answer and shows the item.
    private func deliverCaptureAnswer(_ url: URL, attempt: Int, delay: TimeInterval) {
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let webView = (self?.window?.rootViewController as? CAPBridgeViewController)?.webView,
                  !webView.isLoading,
                  let data = try? JSONSerialization.data(withJSONObject: [url.absoluteString]),
                  let array = String(data: data, encoding: .utf8)
            else {
                if attempt < 10 { self?.deliverCaptureAnswer(url, attempt: attempt + 1, delay: 0.5) }
                return
            }
            webView.evaluateJavaScript("location.hash = '#c-capture?url=' + encodeURIComponent(\(array)[0]);")
        }
    }
}

final class CollectorViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(CollectorFiles())
        bridge?.registerPluginInstance(NativeCapture())
    }
}

// Use the same cookie jar as CapacitorHttp. Download to disk so a large ZIP or movie never
// needs to fit inside the JavaScript heap. Only paths for the server baked into this build work.
@objc(CollectorFiles)
final class CollectorFiles: CAPPlugin, CAPBridgedPlugin, URLSessionTaskDelegate {
    let identifier = "CollectorFiles"
    let jsName = "CollectorFiles"
    let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise)].compactMap { $0 }
    private let paths = Set(["/api/v2/collection/export", "/api/v2/collection/export-zip",
                             "/api/v2/items/capture-file", "/api/v2/grade-video", "/api/export"])
    private let folder = FileManager.default.temporaryDirectory.appendingPathComponent("rarityfolio-shared")
    private lazy var downloads: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = HTTPCookieStorage.shared
        config.httpShouldSetCookies = true
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }()

    override func load() {
        super.load()
        let fm = FileManager.default
        if let old = try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey]) {
            for file in old {
                if let date = try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
                   date < Date().addingTimeInterval(-86400) { try? fm.removeItem(at: file) }
            }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    @objc func open(_ call: CAPPluginCall) {
        guard let path = call.getString("path"), path.hasPrefix("/api/"),
              let file = Bundle.main.url(forResource: "native-server", withExtension: "json", subdirectory: "public"),
              let data = try? Data(contentsOf: file),
              let config = try? JSONDecoder().decode([String: String].self, from: data),
              let base = config["origin"], let remote = URL(string: base + path), paths.contains(remote.path)
        else { call.reject("invalid_file"); return }
        let video = call.getBool("video") == true
        downloads.downloadTask(with: remote) { [weak self] temporary, response, error in
            guard let self, let temporary, error == nil, let http = response as? HTTPURLResponse,
                  (200...299).contains(http.statusCode) else { call.reject("download_failed"); return }
            let mime = (http.mimeType ?? "").lowercased()
            if video && !mime.hasPrefix("video/") { call.reject("invalid_video"); return }
            let store = self.folder.appendingPathComponent(UUID().uuidString, isDirectory: true)
            let filename = (response?.suggestedFilename ?? "export") as NSString
            let name = filename.lastPathComponent
            let saved = store.appendingPathComponent(name.isEmpty || name == "." || name == ".." ? "export" : name)
            do {
                try FileManager.default.createDirectory(at: store, withIntermediateDirectories: true)
                try FileManager.default.moveItem(at: temporary, to: saved)
            } catch { try? FileManager.default.removeItem(at: store); call.reject("save_failed"); return }
            DispatchQueue.main.async {
                guard let host = self.bridge?.viewController, host.presentedViewController == nil else {
                    try? FileManager.default.removeItem(at: store); call.reject("unavailable"); return
                }
                if video {
                    let controller = CollectorMovie()
                    controller.temporaryFolder = store
                    controller.player = AVPlayer(url: saved)
                    host.present(controller, animated: true) { controller.player?.play(); call.resolve() }
                } else {
                    let sheet = UIActivityViewController(activityItems: [saved], applicationActivities: nil)
                    sheet.popoverPresentationController?.sourceView = host.view
                    sheet.popoverPresentationController?.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 1, height: 1)
                    sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: store) }
                    host.present(sheet, animated: true) { call.resolve() }
                }
            }
        }.resume()
    }
}

private final class CollectorMovie: AVPlayerViewController {
    var temporaryFolder: URL?
    deinit {
        if let folder = temporaryFolder { try? FileManager.default.removeItem(at: folder) }
    }
}
