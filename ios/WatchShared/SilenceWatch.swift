import Foundation

/// Decides when a room has gone quiet. The same rules as src/lib/recorder/quiet.ts: a background level learned as it
/// goes, falling at once and rising slowly, so a steady fan is quiet and speech stands clearly above it.
struct SilenceWatch {
    /// Anything below this, in decibels under full scale, is quiet whatever the background is.
    private let quietest: Double
    private let now: () -> Date
    private var floor: Double?
    private var lastSound: Date

    init(quietest: Double = -50, now: @escaping () -> Date = Date.init) {
        self.quietest = quietest
        self.now = now
        lastSound = now()
    }

    /// Loudness in decibels below full scale. Nil when nothing real was measured, which never counts as quiet.
    mutating func hear(_ level: Double?, after seconds: TimeInterval) {
        guard let level else { return lastSound = now() }
        let background = min(level, (floor ?? level) + 0.05 * seconds)
        floor = background
        if level > max(background + 10, quietest) { lastSound = now() }
    }

    mutating func reset() { lastSound = now() }

    var quietFor: TimeInterval { now().timeIntervalSince(lastSound) }
}
