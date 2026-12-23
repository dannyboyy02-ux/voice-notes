import Foundation

/// Decides when a room has gone quiet. The same rules as src/lib/recorder/quiet.ts: a background level learned as it
/// goes, falling at once and rising slowly, so a steady fan is quiet and speech stands clearly above it.
struct SilenceWatch {
    private var floor: Double?
    private var lastSound = Date()

    /// Loudness in decibels below full scale. Nil when nothing real was measured, which never counts as quiet.
    mutating func hear(_ level: Double?, after seconds: TimeInterval) {
        guard let level else { return lastSound = Date() }
        let background = min(level, (floor ?? level) + 0.05 * seconds)
        floor = background
        if level > max(background + 10, -50) { lastSound = Date() }
    }

    mutating func reset() { lastSound = Date() }

    var quietFor: TimeInterval { Date().timeIntervalSince(lastSound) }
}
