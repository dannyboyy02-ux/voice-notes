import ActivityKit
import AppIntents

/// What the lock screen and the Dynamic Island show about a recording.
struct RecordingAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        enum Phase: String, Codable { case recording, paused, saved }
        var phase: Phase
        /// Recorded so far, pauses left out, as of `at`.
        var elapsed: TimeInterval
        var at = Date()

        /// Where a running clock counts from.
        var clockStart: Date { at.addingTimeInterval(-elapsed) }
    }
}

/// The buttons on the lock screen run inside the app, which fills these in when it starts.
@MainActor
enum RecordingControls {
    static var pause: () async -> Void = {}
    static var resume: () async -> Void = {}
    static var finish: () async -> Void = {}
}

struct PauseRecording: LiveActivityIntent {
    static let title: LocalizedStringResource = "Pause"
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    func perform() async throws -> some IntentResult {
        await RecordingControls.pause()
        return .result()
    }
}

/// Starts the microphone again, which iPhone allows with the app out of sight only to a recording intent.
struct ResumeRecording: AudioRecordingIntent, LiveActivityIntent {
    static let title: LocalizedStringResource = "Resume"
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    func perform() async throws -> some IntentResult {
        await RecordingControls.resume()
        return .result()
    }
}

struct FinishRecording: LiveActivityIntent {
    static let title: LocalizedStringResource = "Finish"
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    func perform() async throws -> some IntentResult {
        await RecordingControls.finish()
        return .result()
    }
}
