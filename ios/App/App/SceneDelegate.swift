import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = CAPBridgeViewController()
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
