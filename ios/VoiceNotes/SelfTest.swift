#if SELFTEST
import WebKit

/// Built only by .github/workflows/ios.yml, never into the app on a phone.
/// Records from WebKit's stand-in microphone inside the real web app's page and writes down, every second,
/// whether the page is out of sight, whether WebKit has muted the microphone, and how much audio has arrived.
@MainActor
enum SelfTest {
    private static let log = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("selftest.log")

    final class Listener: NSObject, WKScriptMessageHandler {
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) { SelfTest.write("\(message.body)") }
    }

    static func write(_ line: String) {
        let old = (try? String(contentsOf: log, encoding: .utf8)) ?? ""
        try? (old + line + "\n").write(to: log, atomically: true, encoding: .utf8)
    }

    static func prepare(_ config: WKWebViewConfiguration) {
        config.preferences.setValue(true, forKey: "mockCaptureDevicesEnabled")
        if ProcessInfo.processInfo.environment["NO_CAPTURE_MARKER"] != nil { turnOffCaptureMarker(config.preferences) }
        config.userContentController.add(Listener(), name: "selftest")
        config.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    }

    /// WebKit ends a capture when the system refuses its status bar marker. Without the marker, does the recording carry on?
    private static func turnOffCaptureMarker(_ preferences: WKPreferences) {
        let all = (WKPreferences.self as AnyObject).perform(Selector(("_features")))?.takeUnretainedValue() as? [NSObject] ?? []
        let set = Selector(("_setEnabled:forFeature:"))
        guard let feature = all.first(where: { $0.value(forKey: "key") as? String == "ManageCaptureStatusBarInGPUProcessEnabled" }),
              preferences.responds(to: set) else { return write("no such setting among \(all.count)") }
        typealias Call = @convention(c) (AnyObject, Selector, Bool, AnyObject) -> Void
        unsafeBitCast(preferences.method(for: set), to: Call.self)(preferences, set, false, feature)
        write("capture marker switched off")
    }

    private static let script = """
    (async () => {
      const say = (o) => webkit.messageHandlers.selftest.postMessage(JSON.stringify(o));
      try {
        say({ url: location.href, agent: navigator.userAgent, serviceWorker: 'serviceWorker' in navigator, share: 'share' in navigator,
          locks: 'locks' in navigator, wakeLock: 'wakeLock' in navigator, mediaSession: 'mediaSession' in navigator, standalone: navigator.standalone ?? null });
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const track = stream.getAudioTracks()[0];
        let bytes = 0;
        const rec = new MediaRecorder(stream);
        rec.ondataavailable = (e) => { bytes += e.data.size; };
        rec.start(1000);
        const t0 = Date.now();
        track.onmute = () => say({ at: Math.round((Date.now() - t0) / 1000), event: 'mute' });
        track.onended = () => say({ at: Math.round((Date.now() - t0) / 1000), event: 'ended' });
        rec.onerror = (e) => say({ at: Math.round((Date.now() - t0) / 1000), event: 'recorder ' + (e.error?.message ?? e.error?.name) });
        track.onunmute = () => say({ at: Math.round((Date.now() - t0) / 1000), event: 'unmute' });
        setInterval(() => say({ at: Math.round((Date.now() - t0) / 1000), hidden: document.hidden, muted: track.muted, state: rec.state, bytes }), 1000);
      } catch (e) { say({ error: String(e) }); }
    })();
    """
}
#endif
