#if SELFTEST
import Foundation

/// Built only by .github/workflows/watch.yml, never into the app on a watch.
/// Starts the app with a state that is hard to reach by tapping, for WatchTest to look at.
@MainActor
enum SelfTest {
    static func model() -> WatchModel {
        let wanted = ProcessInfo.processInfo.arguments
        let store = WatchStore(root: URL.documentsDirectory.appending(path: "Recordings"))
        if wanted.contains("empty") { try? FileManager.default.removeItem(at: store.root) }
        if wanted.contains("two") || wanted.contains("late") {
            keep(store, started: today(9), minutes: 58, onPhone: false)
            keep(store, started: today(16.5) - 86_400, minutes: 72, onPhone: true, finished: wanted.contains("late") ? .now - 90_000 : .now)
        }
        // A quiet room is reached in seconds rather than minutes.
        let model = WatchModel(store: store, quietLimit: wanted.contains("quiet") ? 64 : 600)
        if wanted.contains("openphone") { model.link.needsOpening = true }
        return model
    }

    static var microphoneOff: Bool { ProcessInfo.processInfo.arguments.contains("nomicrophone") }
    /// The simulated microphone hears nothing, so a voice or a quiet room is made up here. The recording itself is real.
    static var level: Double? {
        let wanted = ProcessInfo.processInfo.arguments
        return wanted.contains("voice") ? .random(in: -45 ... -12) : wanted.contains("quiet") ? -58 : nil
    }

    private static func today(_ hour: Double) -> Date { Calendar.current.startOfDay(for: .now) + hour * 3600 }

    private static func keep(_ store: WatchStore, started: Date, minutes: Double, onPhone: Bool, finished: Date = .now) {
        let r = WatchRecording(startedAt: started, elapsed: minutes * 60, pieces: 1, finishedAt: finished)
        try? store.save(r)
        try? Data(count: 1000).write(to: store.piece(r.id, 0))
        try? store.save(Sending(queued: [1000], pieces: [Piece(bytes: 1000, sha256: "")], announced: true, onPhone: onPhone), for: r.id)
    }
}
#endif
