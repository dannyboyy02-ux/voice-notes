import SwiftUI

extension Color {
    /// From src/app/globals.css. Red is for recording only.
    static let recording = Color(red: 0.886, green: 0.408, blue: 0.361)
    static let stop = Color(red: 0.722, green: 0.227, blue: 0.204)
    static let warning = Color(red: 0.937, green: 0.627, blue: 0.361)
    static let action = Color(red: 0.647, green: 0.749, blue: 0.839)
    static let panel = Color(red: 0.133, green: 0.173, blue: 0.216)
    static let ink = Color(red: 0.094, green: 0.129, blue: 0.169)
}

/// The first screen, and the only one needed to record.
struct RecordScreen: View {
    let model: WatchModel
    private var recorder: WatchRecorder { model.recorder }
    @State private var path: [Screen] = []

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                switch recorder.phase {
                case .ready: Ready(model: model)
                case .recording: if let stop = recorder.quietStop { GoingQuiet(stop: stop, keep: recorder.keepRecording) } else { Recording(recorder: recorder) }
                case .paused(let byWatch): Paused(recorder: recorder, byWatch: byWatch)
                }
            }
            .navigationTitle("Voice Notes")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: Screen.self) { _ in WaitingScreen(model: model) }
        }
        .onOpenURL { url in
            guard url == RecordLink.url else { return }
            path = []
            Task { await model.pressed() }
        }
    }
}

private enum Screen { case waiting }

private struct Ready: View {
    let model: WatchModel

    var body: some View {
        if let problem = model.recorder.problem {
            switch problem {
            case .notAllowed: Message(title: "The microphone is off for Voice Notes", detail: "Settings > Privacy > Microphone") { tryAgain }
            case .noSpace: Message(title: "Not enough space on this watch", detail: "Recordings leave once the web has them") { tryAgain }
            case .noSound: Message(title: "The microphone did not start", detail: "Another app may be using it") { tryAgain }
            }
        } else if model.attention != .none {
            let count = model.waiting.count
            Message(title: model.attention == .openPhone ? "Open Voice Notes on your iPhone" : "Waiting more than a day",
                    detail: count == 1 ? "1 recording is safe on this watch" : "\(count) recordings are safe on this watch") {
                record("Record")
                WaitingLink(model: model)
            }
        } else {
            VStack(spacing: 6) {
                Button { Task { await model.recorder.start() } } label: {
                    Circle().fill(Color.recording).overlay { Circle().fill(.white).frame(width: 22, height: 22) }.frame(width: 84, height: 84)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Record")
                Text("Record").accessibilityHidden(true)
                Spacer(minLength: 0)
                WaitingLink(model: model)
            }
            .padding(.top, 4)
        }
    }

    /// With the way to the list, where a recording can be deleted to make space.
    @ViewBuilder private var tryAgain: some View {
        record("Try Again")
        WaitingLink(model: model)
    }

    private func record(_ name: String) -> some View {
        Wide(name, color: .action, ink: .ink) { Task { await model.recorder.start() } }
    }
}

private struct WaitingLink: View {
    let model: WatchModel

    var body: some View {
        if model.waiting.isEmpty {
            Text("Nothing waiting").font(.footnote).foregroundStyle(.secondary)
        } else {
            NavigationLink("\(model.waiting.count) waiting", value: Screen.waiting)
                .buttonStyle(.plain).font(.footnote).foregroundStyle(Color.action)
        }
    }
}

private struct Recording: View {
    let recorder: WatchRecorder

    var body: some View {
        VStack {
            Text(recorder.clockStart, style: .timer).modifier(ClockFace()).foregroundStyle(Color.recording)
            Spacer(minLength: 0)
            Bars(levels: recorder.levels, color: .recording)
            Spacer(minLength: 0)
            HStack {
                Wide("Pause", color: .panel, ink: .white) { recorder.pause() }
                Wide("Stop", color: .stop, ink: .white) { Task { await recorder.stop() } }
            }
        }
    }
}

private struct Paused: View {
    let recorder: WatchRecorder
    let byWatch: Bool

    var body: some View {
        VStack {
            Text(Duration.seconds(recorder.elapsed), format: .time(pattern: recorder.elapsed < 3600 ? .minuteSecond : .hourMinuteSecond)).modifier(ClockFace())
            Spacer(minLength: 0)
            if recorder.problem == .noSound {
                Text("The microphone did not start").font(.footnote).foregroundStyle(Color.warning).multilineTextAlignment(.center)
            } else if byWatch {
                Text("Paused by a call or another app").font(.footnote).foregroundStyle(Color.warning).multilineTextAlignment(.center)
            } else {
                Bars(levels: [], color: .secondary).accessibilityLabel("Paused")
            }
            Spacer(minLength: 0)
            HStack {
                Wide("Resume", color: .action, ink: .ink) { recorder.resume() }
                Wide("Stop", color: .stop, ink: .white) { Task { await recorder.stop() } }
            }
        }
    }
}

private struct GoingQuiet: View {
    let stop: Date
    let keep: () -> Void

    var body: some View {
        VStack(spacing: 6) {
            Spacer(minLength: 0)
            Text("Quiet for 9 minutes").font(.headline).foregroundStyle(Color.warning)
            Text("Stops in \(Text(stop, style: .timer))")
            Spacer(minLength: 0)
            Wide("Keep Recording", color: .action, ink: .ink, action: keep)
        }
    }
}

/// Something the owner has to know, with one way forward.
private struct Message<Way: View>: View {
    let title: String
    let detail: String
    @ViewBuilder let way: Way

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                Text(title).font(.headline).foregroundStyle(Color.warning)
                Text(detail).font(.footnote).foregroundStyle(.secondary)
                way
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
        }
    }
}

private struct Wide: View {
    let name: String, color: Color, ink: Color, action: () -> Void
    init(_ name: String, color: Color, ink: Color, action: @escaping () -> Void) { (self.name, self.color, self.ink, self.action) = (name, color, ink, action) }

    var body: some View {
        Button(action: action) {
            Text(name).font(.system(.body, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.7).foregroundStyle(ink)
                .padding(.horizontal, 4).frame(maxWidth: .infinity, minHeight: 44).background(color, in: .capsule)
        }
        .buttonStyle(.plain)
    }
}

private struct ClockFace: ViewModifier {
    func body(content: Content) -> some View {
        content.font(.system(size: 40, weight: .bold, design: .rounded)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6)
            .multilineTextAlignment(.center).frame(maxWidth: .infinity)
    }
}

private struct Bars: View {
    let levels: [Double]
    let color: Color

    var body: some View {
        HStack(spacing: 5) {
            ForEach(0..<WatchRecorder.bars, id: \.self) { n in
                let at = n - (WatchRecorder.bars - levels.count)
                Capsule().fill(color).frame(width: 5, height: 5 + 40 * (at >= 0 ? levels[at] : 0))
            }
        }
        .frame(height: 46)
        .accessibilityHidden(true)
    }
}
