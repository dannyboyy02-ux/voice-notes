#if SELFTEST
import UIKit
import UserNotifications
import WebKit

/// Built only by .github/workflows/ios.yml, never into the app on a phone.
/// Starts recording by itself and writes down every second what the recorder is doing, while LockScreenTest locks the
/// phone and uses the buttons there. Then the web app's page collects the recording and measures it.
/// Started for ReminderTest instead, the page switches reminders on and hands over two: one is taken back, one is due.
@MainActor
enum SelfTest {
    private static let reminders = ProcessInfo.processInfo.arguments.contains("reminders")
    private static let log = URL.documentsDirectory.appending(path: reminders ? "reminders.log" : "selftest.log")

    final class Listener: NSObject, WKScriptMessageHandler {
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) { SelfTest.write("\(message.body)") }
    }

    static func write(_ line: String) {
        let old = (try? String(contentsOf: log, encoding: .utf8)) ?? ""
        try? (old + line + "\n").write(to: log, atomically: true, encoding: .utf8)
    }

    static func prepare(_ config: WKWebViewConfiguration) {
        config.userContentController.add(Listener(), name: "selftest")
        config.userContentController.addUserScript(WKUserScript(source: reminders ? reminderScript : script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        if !reminders { Task { await run() } }
        if reminders { UNUserNotificationCenter.current().getNotificationSettings { let status = $0.authorizationStatus.rawValue; Task { @MainActor in write("asked directly: \(status)") } } }
    }

    private static func run() async {
        let recorder = VoiceRecorder.shared
        do { try await recorder.start(quietMs: 0) } catch { return write("start failed: \(error)") }
        // Watched for as long as the test runs. The buttons on the lock screen do the rest.
        for second in 1...240 {
            try? await Task.sleep(for: .seconds(1))
            let s = recorder.status
            let hidden = UIApplication.shared.applicationState != .active
            write("\(Date().formatted(.iso8601.time(includingFractionalSeconds: false))) \(second) s \(hidden ? "hidden" : "in front") \(s.phase)\(s.held ? " held" : "") recorded \(Int(s.activeMs / 1000)) level \(s.level.map { String(format: "%.2f", $0) } ?? "none") bands \(VoiceRecorder.bands)")
        }
    }

    private static let reminderScript = """
    (async () => {
      const say = (s) => webkit.messageHandlers.selftest.postMessage('page: ' + s);
      const ask = (m) => webkit.messageHandlers.reminders.postMessage(m);
      const began = Date.now();
      try {
        say('asking at ' + location.pathname);
        say('at ' + location.pathname + ', reminders ' + await ask({ ask: 'state' }) + ' after ' + (Date.now() - began) + ' ms');
        if (location.pathname !== '/') return;
        say('switched ' + await ask({ ask: 'on' }));
        const one = (id, body, wait) => ({ id, title: 'Reminder', body, at: Date.now() + wait });
        await ask({ ask: 'set', reminders: JSON.stringify([one('a', 'Taken back', 40000)]) });
        await ask({ ask: 'set', reminders: JSON.stringify([one('b', 'Call the county', 45000)]) });
        say('handed over');
      } catch (e) { say('error ' + e); }
    })();
    """

    private static let script = """
    (async () => {
      const say = (s) => webkit.messageHandlers.selftest.postMessage('page: ' + s);
      const ask = (m) => webkit.messageHandlers.recorder.postMessage(m);
      try {
        let done = [];
        while (!done.length) { await new Promise((r) => setTimeout(r, 1000)); done = JSON.parse(await ask({ ask: 'finished' })); }
        for (const r of done) for (const [part, p] of r.parts.entries()) {
          const pieces = [];
          for (let offset = 0; offset < p.bytes;) {
            const piece = Uint8Array.from(atob(await ask({ ask: 'read', id: r.id, part, offset })), (c) => c.charCodeAt(0));
            pieces.push(piece); offset += piece.length;
          }
          const blob = new Blob(pieces, { type: p.mimeType });
          const sound = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await blob.arrayBuffer());
          say(`${document.hidden ? 'out of sight' : 'in front'}, collected ${blob.size} of ${p.bytes} bytes, ${p.mimeType}, says ${p.durationMs} ms, plays ${Math.round(sound.duration * 1000)} ms, ends ${r.reason}`);
          await ask({ ask: 'taken', id: r.id });
        }
        say('left on the phone: ' + JSON.parse(await ask({ ask: 'finished' })).length);
      } catch (e) { say('error ' + e); }
    })();
    """
}
#endif
