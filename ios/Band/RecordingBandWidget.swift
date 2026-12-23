import ActivityKit
import SwiftUI
import WidgetKit

@main
struct RecordingBandWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RecordingAttributes.self) { context in
            Band(state: context.state).padding(.vertical, 14).padding(.leading, 20).padding(.trailing, 16)
                .activityBackgroundTint(.clear) // left out, iPhone paints it solid black or white
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) { Band(state: context.state).padding(.horizontal, 8) }
            } compactLeading: {
                Mark(phase: context.state.phase)
            } compactTrailing: {
                Clock(state: context.state).font(.subheadline.weight(.semibold)).multilineTextAlignment(.trailing).frame(maxWidth: 58)
            } minimal: {
                Mark(phase: context.state.phase)
            }
        }
    }
}

private struct Band: View {
    let state: RecordingAttributes.ContentState

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 7) {
                    if state.phase == .recording { Dot() }
                    Text(state.phase.name)
                }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)
                Clock(state: state).font(.system(size: 32, weight: .semibold))
            }
            Spacer(minLength: 0)
            switch state.phase {
            case .recording:
                Button(intent: PauseRecording()) { Round(symbol: "pause.fill") }.accessibilityLabel("Pause")
            case .paused:
                Button(intent: ResumeRecording()) { Round(symbol: "mic.fill", fill: AnyShapeStyle(Color.mist), ink: .night) }.accessibilityLabel("Resume")
                Button(intent: FinishRecording()) { Round(symbol: "stop.fill", fill: AnyShapeStyle(.white), ink: .stopRed) }.accessibilityLabel("Finish")
            case .saved:
                Image(systemName: "checkmark").font(.title.weight(.semibold)).frame(width: 52, height: 52)
            }
        }
        .buttonStyle(.plain)
    }
}

private struct Round: View {
    let symbol: String
    var fill = AnyShapeStyle(.primary.opacity(0.16))
    var ink = Color.primary

    var body: some View {
        Image(systemName: symbol).font(.system(size: 22, weight: .semibold)).foregroundStyle(ink)
            .frame(width: 52, height: 52).background(fill, in: Circle())
    }
}

/// Counts by itself while recording, so the app need not wake up to move it.
private struct Clock: View {
    let state: RecordingAttributes.ContentState

    var body: some View {
        Group {
            if state.phase == .recording {
                Text(timerInterval: state.clockStart...Date.distantFuture, countsDown: false)
            } else {
                Text(Duration.seconds(state.elapsed.rounded(.down)), format: .time(pattern: state.elapsed < 3600 ? .minuteSecond : .hourMinuteSecond))
            }
        }
        .monospacedDigit()
    }
}

private struct Mark: View {
    let phase: RecordingAttributes.ContentState.Phase

    var body: some View {
        switch phase {
        case .recording: Dot()
        case .paused: Image(systemName: "pause.fill")
        case .saved: Image(systemName: "checkmark")
        }
    }
}

private struct Dot: View {
    var body: some View { Circle().fill(Color.recordRed).frame(width: 9, height: 9).accessibilityHidden(true) }
}

private extension RecordingAttributes.ContentState.Phase {
    var name: String {
        switch self {
        case .recording: "Recording"
        case .paused: "Paused"
        case .saved: "Saved"
        }
    }
}

private extension Color {
    // As in the web app (src/app/globals.css): --action and --on-action, --stop, --rec.
    static let mist = Color(red: 0.639, green: 0.741, blue: 0.824)
    static let night = Color(red: 0.055, green: 0.078, blue: 0.106)
    static let stopRed = Color(red: 0.722, green: 0.227, blue: 0.204)
    static let recordRed = Color(red: 0.886, green: 0.408, blue: 0.361)
}
