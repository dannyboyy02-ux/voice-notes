#if SELFTEST
import UIKit
import WebKit

/// Built only by .github/workflows/ios.yml, never into the app on a phone.
/// Records while ios/selftest.sh sends the app out of sight, pauses, resumes and finishes there, and writes down
/// every second what the recorder is doing. Then the web app's page collects the recording and measures it.
@MainActor
enum SelfTest {
    private static let log = URL.documentsDirectory.appending(path: "selftest.log")

    final class Listener: NSObject, WKScriptMessageHandler {
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) { SelfTest.write("\(message.body)") }
    }

    static func write(_ line: String) {
        let old = (try? String(contentsOf: log, encoding: .utf8)) ?? ""
        try? (old + line + "\n").write(to: log, atomically: true, encoding: .utf8)
    }

    static func prepare(_ config: WKWebViewConfiguration) {
        config.userContentController.add(Listener(), name: "selftest")
        config.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        Task { await run() }
    }

    private static func run() async {
        let recorder = VoiceRecorder.shared
        do { try await recorder.start(quietMs: 0) } catch { return write("start failed: \(error)") }
        for second in 1...45 {
            try? await Task.sleep(for: .seconds(1))
            let s = recorder.status
            let hidden = UIApplication.shared.applicationState != .active
            write("\(second) s \(hidden ? "hidden" : "in front") \(s.phase)\(s.held ? " held" : "") recorded \(Int(s.activeMs / 1000)) level \(s.level.map { String(format: "%.2f", $0) } ?? "none") bands \(VoiceRecorder.bands)")
            if second == 25 { await recorder.pause() }
            if second == 30 { await RecordingControls.resume() }
        }
        await recorder.finish(.stopped)
        write("finished: \(RecordingStore.all().map { "\($0.pieces) pieces, \($0.elapsed) s, \($0.parts)" })")
    }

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
          say(`collected ${blob.size} of ${p.bytes} bytes, ${p.mimeType}, says ${p.durationMs} ms, plays ${Math.round(sound.duration * 1000)} ms, ends ${r.reason}`);
          await ask({ ask: 'taken', id: r.id });
        }
        say('left on the phone: ' + JSON.parse(await ask({ ask: 'finished' })).length);
      } catch (e) { say('error ' + e); }
    })();
    """
}
#endif
