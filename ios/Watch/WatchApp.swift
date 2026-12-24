import SwiftUI
import WatchKit

@main
struct WatchApp: App {
    @State private var model = WatchModel.start()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RecordScreen(model: model)
        }
        .onChange(of: scenePhase) { if scenePhase == .active { model.opened() } }
        // The watch starts the app out of sight when the iPhone has answered.
        .backgroundTask(.watchConnectivity) { await model.link.settle() }
    }
}

/// Ties the recorder, the way to the iPhone and the screens together.
@MainActor @Observable
final class WatchModel {
    let recorder: WatchRecorder
    let link: PhoneLink
    private(set) var waiting: [WaitingRecording] = []
    var attention: Attention { .about(waiting, needsOpening: link.needsOpening) }
    @ObservationIgnored private let store: WatchStore

    static func start() -> WatchModel {
        #if SELFTEST
        SelfTest.model()
        #else
        WatchModel()
        #endif
    }

    init(store: WatchStore = WatchStore(), quietLimit: TimeInterval = 600) {
        self.store = store
        let microphone = WatchMicrophone()
        recorder = WatchRecorder(store: store, mic: microphone, quietLimit: quietLimit) {
            (try? URL.documentsDirectory.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity) ?? .max
        }
        link = PhoneLink(store: store)
        microphone.interrupted = { [weak recorder] in recorder?.interrupted() }
        microphone.beat = { [weak recorder] in await recorder?.tick() }
        recorder.tap = { WKInterfaceDevice.current().play(.notification) }
        recorder.send = { [weak self] in
            await self?.link.flush()
            self?.look()
        }
        link.changed = { [weak self] in self?.look() }
        look()
    }

    func opened() {
        look()
        Task { await link.askAfterEverything(byOwner: true) }
    }

    /// Pressed on the watch face. The tap on the wrist says that it records, without a look at the screen.
    func pressed() async {
        // The microphone opens only for an app that is in front, and a press arrives a moment before that.
        let end = Date.now + 5
        while WKApplication.shared().applicationState != .active {
            guard Date.now < end else { return }
            try? await Task.sleep(for: .milliseconds(50))
        }
        await recorder.record()
        if recorder.phase == .recording { WKInterfaceDevice.current().play(.start) }
    }

    func delete(_ recording: WaitingRecording) {
        Task {
            await link.discard(recording.id)
            look()
        }
    }

    func look() {
        let now = WaitingRecording.all(in: store)
        if now != waiting { waiting = now }
    }
}
