import UIKit
import WebKit

/// Every screen is the Voice Notes web app. Recording is this app's own (VoiceRecorder), so it carries on with the phone locked.
final class WebViewController: UIViewController {
    static let home = URL(string: "https://voice-notes-beige.vercel.app/")!

    private var web: WKWebView!
    private var themeWatch: NSKeyValueObservation?
    private let offline = UIStackView()
    private let bridge = RecorderBridge()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(named: "Launch")

        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent = "VoiceNotesApp/1" // how the web app knows where it runs (src/lib/client/standalone.ts)
        config.limitsNavigationsToAppBoundDomains = true
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: RecorderBridge.name)
        config.userContentController.addScriptMessageHandler(Reminders.shared, contentWorld: .page, name: Reminders.name)
        #if SELFTEST
        SelfTest.prepare(config)
        #endif

        web = WKWebView(frame: view.bounds, configuration: config)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.contentInsetAdjustmentBehavior = .never // the page keeps clear of the notch itself
        web.allowsBackForwardNavigationGestures = true
        web.navigationDelegate = self
        web.uiDelegate = self
        view.addSubview(web)
        bridge.web = web
        buildOffline()

        // The page says which look is chosen; the clock and battery at the top follow it.
        themeWatch = web.observe(\.themeColor) { [weak self] _, _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.view.backgroundColor = self.web.themeColor ?? UIColor(named: "Launch")
                self.setNeedsStatusBarAppearanceUpdate()
            }
        }

        load()
        Reminders.shared.show = { [weak self] in self?.load($0) }
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        var white: CGFloat = 0
        view.backgroundColor?.getWhite(&white, alpha: nil)
        return white > 0.5 ? .darkContent : .lightContent
    }

    private func load(_ page: String = "") {
        offline.isHidden = true
        web.load(URLRequest(url: page.isEmpty ? Self.home : Self.home.appending(path: page)))
    }

    private func buildOffline() {
        let text = UILabel()
        text.text = "Voice Notes could not be reached."
        text.font = .preferredFont(forTextStyle: .body)
        text.textColor = .white
        let again = UIButton(configuration: .borderedProminent(), primaryAction: UIAction(title: "Try Again") { [weak self] _ in self?.load() })
        offline.axis = .vertical
        offline.alignment = .center
        offline.spacing = 16
        offline.addArrangedSubview(text)
        offline.addArrangedSubview(again)
        offline.isHidden = true
        offline.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(offline)
        NSLayoutConstraint.activate([
            offline.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            offline.centerYAnchor.constraint(equalTo: view.centerYAnchor),
        ])
    }

    /// Fetches an exported recording and offers it in the share sheet, where Save to Files is.
    private func share(_ url: URL) {
        Task {
            do {
                let (temporary, response) = try await URLSession.shared.download(from: url)
                guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
                let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let name = (response.suggestedFilename ?? "Recording.m4a").replacingOccurrences(of: "/", with: "-")
                let file = folder.appendingPathComponent(name)
                try FileManager.default.moveItem(at: temporary, to: file)
                let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
                sheet.popoverPresentationController?.sourceView = view
                sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: folder) }
                present(sheet, animated: true)
            } catch {
                tell("The audio could not be downloaded. \(error.localizedDescription)")
            }
        }
    }

    private func tell(_ message: String, then done: (() -> Void)? = nil) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done?() })
        present(alert, animated: true)
    }
}

extension WebViewController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if action.shouldPerformDownload, url.scheme == "https" {
            share(url)
            return .cancel
        }
        if url.host == Self.home.host || url.scheme == "about" || url.scheme == "blob" { return .allow }
        // Anything else opens in the app it belongs to, and only from a tap.
        if action.navigationType == .linkActivated { await UIApplication.shared.open(url) }
        return .cancel
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let code = (error as NSError).code
        // Cancelled or handed elsewhere on purpose: the page that was there still is.
        if code == NSURLErrorCancelled || (error as NSError).domain == "WebKitErrorDomain" { return }
        if webView.url == nil || webView.backForwardList.currentItem == nil { offline.isHidden = false }
    }

    /// iPhone ended the page to free memory. A recording is not part of the page, so it carries on.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { load() }
}

extension WebViewController: WKUIDelegate {
    /// iPhone asks for the microphone once for the app. Without this it would ask again for the page, every time.
    func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin, initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
        origin.host == Self.home.host && type == .microphone ? .grant : .deny
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        await withCheckedContinuation { answer in tell(message) { answer.resume() } }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await withCheckedContinuation { answer in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in answer.resume(returning: false) })
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in answer.resume(returning: true) })
            present(alert, animated: true)
        }
    }
}
