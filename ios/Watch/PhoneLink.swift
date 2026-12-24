import Observation
import WatchConnectivity

/// Apple's channel to the iPhone. What is handed over goes across by itself, also while this app is closed.
@MainActor @Observable
final class PhoneLink {
    /// The iPhone app has no sign-in, so nothing can get to the web.
    var needsSignIn = false
    @ObservationIgnored var changed: () -> Void = {}

    @ObservationIgnored private let outbox: Outbox
    @ObservationIgnored private let channel: Channel

    init(store: WatchStore) {
        channel = Channel()
        outbox = Outbox(store: store, channel: channel)
        needsSignIn = Self.signInMissing()
        // One at a time and in order.
        let events = channel.events
        Task { [weak self] in
            for await event in events { await self?.handle(event) }
        }
        channel.open()
    }

    func flush() async { await outbox.flush() }

    func askAfterEverything() async {
        await outbox.flush()
        await outbox.ask()
    }

    func discard(_ id: String) async { await outbox.discard(id) }

    /// Started out of sight: stay until everything that was waiting for this app has been dealt with.
    func settle() async {
        while WCSession.default.activationState != .activated || WCSession.default.hasContentPending || channel.waiting > 0, !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(200))
        }
    }

    private func handle(_ event: Channel.Event) async {
        switch event {
        case .opened:
            await outbox.tidy()
            await askAfterEverything()
        case .heard(let message): await outbox.hear(message)
        case .transferred(let file, let message): await outbox.transferred(file, message)
        case .stateChanged: break
        }
        needsSignIn = Self.signInMissing()
        channel.dealtWith()
        changed()
    }

    private static func signInMissing() -> Bool {
        Wire.unpack(WCSession.default.receivedApplicationContext, as: PhoneState.self)?.needsSignIn ?? false
    }
}

private final class Channel: NSObject, PhoneChannel, WCSessionDelegate, @unchecked Sendable {
    enum Event: Sendable { case opened, stateChanged, heard(PhoneMessage), transferred(URL, WatchMessage?) }

    let events: AsyncStream<Event>
    private let queue: AsyncStream<Event>.Continuation
    private let lock = NSLock()
    private var count = 0
    private var session: WCSession { .default }

    override init() {
        (events, queue) = AsyncStream.makeStream()
        super.init()
    }

    func open() {
        session.delegate = self
        session.activate()
    }

    var waiting: Int { lock.withLock { count } }
    func dealtWith() { lock.withLock { count -= 1 } }
    private func add(_ event: Event) {
        lock.withLock { count += 1 }
        queue.yield(event)
    }

    // MARK: PhoneChannel

    var isOpen: Bool { session.activationState == .activated && session.isCompanionAppInstalled }
    var underway: [WatchMessage] { session.outstandingFileTransfers.compactMap { Wire.unpack($0.file.metadata) } }
    func send(_ message: WatchMessage) { session.transferUserInfo(Wire.pack(message)) }
    func send(_ file: URL, _ message: WatchMessage) { session.transferFile(file, metadata: Wire.pack(message)) }

    // MARK: WCSessionDelegate

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) { if state == .activated { add(.opened) } }
    func sessionCompanionAppInstalledDidChange(_ session: WCSession) { add(.opened) }
    func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) { add(.stateChanged) }
    func session(_ session: WCSession, didReceiveUserInfo info: [String: Any]) { if let message: PhoneMessage = Wire.unpack(info) { add(.heard(message)) } }
    func session(_ session: WCSession, didFinish transfer: WCSessionFileTransfer, error: Error?) {
        add(.transferred(transfer.file.fileURL, Wire.unpack(transfer.file.metadata)))
    }
}
