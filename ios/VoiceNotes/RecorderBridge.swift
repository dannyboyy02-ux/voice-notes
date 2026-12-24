import UIKit
import WebKit

/// Lets the web app start and steer the recorder, and collect what it recorded. Only the app's own site may use it.
@MainActor
final class RecorderBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "recorder"
    private static let pieceBytes = 1024 * 1024

    weak var web: WKWebView? {
        didSet {
            recorder.onStatus = { [weak self] in self?.tell($0) }
            recorder.onFinished = { [weak self] in await self?.handOver() }
        }
    }
    private let recorder = VoiceRecorder.shared

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == WebViewController.home.host,
              let body = message.body as? [String: Any], let ask = body["ask"] as? String else { return (nil, "Not available.") }
        do {
            switch ask {
            case "status": break
            case "start": try await recorder.start(quietMs: body["quietMs"] as? Double ?? 0)
            case "pause": await recorder.pause()
            case "resume": await recorder.resume()
            case "keepGoing": recorder.keepGoing()
            case "finish": Task { await recorder.finish(.stopped) }
            case "finished": return (try json(RecordingStore.all().filter { $0.end != nil }.map(Finished.init)), nil)
            case "read":
                guard let id = body["id"] as? String, let part = body["part"] as? Int, let offset = body["offset"] as? Int else { return (nil, "Not available.") }
                return (try RecordingStore.read(id, part: part, from: offset, count: Self.pieceBytes).base64EncodedString(), nil)
            case "taken":
                if let id = body["id"] as? String { RecordingStore.remove(id) }
                return (true, nil)
            case "watchStatus": return (try json(await WatchLink.shared.status()), nil)
            case "watchConnect":
                guard let code = body["code"] as? String else { return (nil, "Not available.") }
                try await WatchLink.shared.connect(code: code)
                return (try json(await WatchLink.shared.status()), nil)
            case "watchRetry":
                await WatchLink.shared.hurry()
                return (try json(await WatchLink.shared.status()), nil)
            case "watchForget":
                try await WatchLink.shared.forget()
                return (true, nil)
            default: return (nil, "Not available.")
            }
            return (try json(recorder.status), nil)
        } catch {
            return (nil, error.localizedDescription)
        }
    }

    private struct Finished: Encodable {
        let id: String, startedAt: Double, timeZone: String, reason: String, parts: [Recording.Part]
        init(_ r: Recording) {
            (id, startedAt, timeZone, reason, parts) = (r.id, r.startedAt.timeIntervalSince1970 * 1000, r.timeZone, (r.end ?? .stopped).rawValue, r.parts)
        }
    }

    private func json(_ value: some Encodable) throws -> String { String(decoding: try JSONEncoder().encode(value), as: UTF8.self) }

    /// Out of sight the page is asleep, and there is nobody to show it to.
    private func tell(_ status: VoiceRecorder.Status) {
        guard UIApplication.shared.applicationState == .active, let text = try? json(status) else { return }
        web?.evaluateJavaScript("window.voiceNotes?.heard(\(text))")
    }

    /// Has the page collect the recording and send it, also when it was finished on the lock screen. If iPhone does
    /// not leave enough time for that, the page collects it when the app is next opened.
    private func handOver() async {
        _ = try? await web?.callAsyncJavaScript("await window.voiceNotes?.collect(); return true", contentWorld: .page)
    }
}
