import UIKit
import WatchConnectivity

/// The iPhone's end of the watch app: hands on what arrives, one thing at a time, and carries the answers back.
/// iPhone starts the app out of sight for this, so it has to be ready as soon as the app is.
@MainActor
final class WatchLink {
    static let shared = WatchLink()

    let account: Account
    private let inbox: WatchInbox
    private let wires = Wires()
    private let uploads: BackgroundUploads
    private var shown: PhoneState?

    private init() {
        let web = PlainWeb(), home = WebViewController.home
        account = Account(vault: Keychain(), web: web, home: home)
        uploads = BackgroundUploads(events: wires.queue)
        inbox = WatchInbox(store: InboxStore(), server: Server(account: account, web: web, home: home), carrier: uploads,
                           join: { try await AudioFile.join($0, in: $1) }, tell: { WCSession.default.transferUserInfo(Wire.pack($0)) })
    }

    func wake() {
        guard WCSession.isSupported() else { return }
        let events = wires.events
        wires.open()
        Task {
            // An answer given before the channel is open is lost. It opens within moments, or not at all.
            for _ in 0..<50 where WCSession.default.activationState != .activated { try? await Task.sleep(for: .milliseconds(100)) }
            for await event in events { await handle(event) }
        }
        uploads.wake()
        look()
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in
                await WatchLink.shared.uploads.hurry()
                WatchLink.shared.look()
            }
        }
    }

    /// Goes on with whatever is unfinished.
    func look() { wires.queue.yield(.inbox(.look)) }

    /// iPhone started the app because uploads ended, and wants to be told when that has been dealt with.
    func uploadsEnded(_ done: @escaping @Sendable () -> Void) { uploads.whenTold(done) }

    struct Status: Encodable {
        var connected: Bool, needsSignIn: Bool
        var email: String?
        var waiting: [WatchInbox.Waiting]
    }

    func status() async -> Status {
        let signIn = try? await account.current()
        return Status(connected: signIn.map { !$0.refused } ?? false, needsSignIn: signIn?.refused ?? false, email: signIn?.email, waiting: await inbox.waiting())
    }

    func connect(email: String, password: String) async throws {
        try await account.connect(email: email, password: password)
        await showState()
        look()
    }

    func forget() async throws {
        try await account.forget()
        await showState()
    }

    private func handle(_ event: Wires.Event) async {
        let app = UIApplication.shared
        var extra = UIBackgroundTaskIdentifier.invalid
        extra = app.beginBackgroundTask { app.endBackgroundTask(extra); extra = .invalid }
        switch event {
        case .inbox(let event): await inbox.handle(event)
        case .done(let done): done()
        case .opened: break
        }
        await showState()
        if extra != .invalid { app.endBackgroundTask(extra) }
    }

    /// The watch says when a sign-in is needed.
    private func showState() async {
        // The sign-in cannot be read before the iPhone has been unlocked once. That says nothing about it.
        guard WCSession.default.activationState == .activated, let signIn = try? await account.current() as SignIn?? else { return }
        let state = PhoneState(needsSignIn: signIn?.refused ?? true)
        guard state != shown else { return }
        if (try? WCSession.default.updateApplicationContext(Wire.pack(state))) != nil { shown = state }
    }
}

private final class Wires: NSObject, WCSessionDelegate, @unchecked Sendable {
    enum Event: Sendable { case inbox(WatchInbox.Event), opened, done(@Sendable () -> Void) }

    let events: AsyncStream<Event>
    let queue: AsyncStream<Event>.Continuation

    override init() {
        (events, queue) = AsyncStream.makeStream()
        super.init()
    }

    func open() {
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) { queue.yield(.opened) }
    func sessionDidBecomeInactive(_ session: WCSession) {}
    /// Another watch was paired: be ready for that one.
    func sessionDidDeactivate(_ session: WCSession) { session.activate() }

    func session(_ session: WCSession, didReceiveUserInfo info: [String: Any]) {
        if let message: WatchMessage = Wire.unpack(info) { queue.yield(.inbox(.message(message))) }
    }

    func session(_ session: WCSession, didReceive file: WCSessionFile) {
        guard case .chunk(let id, let stretch) = Wire.unpack(file.metadata, as: WatchMessage.self) else { return }
        // Apple deletes the file as soon as this returns.
        let kept = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        guard (try? FileManager.default.moveItem(at: file.fileURL, to: kept)) != nil else { return }
        queue.yield(.inbox(.chunk(kept, id: id, stretch)))
    }
}

/// Uploads that iPhone carries out by itself, with the app closed and the phone locked.
private final class BackgroundUploads: NSObject, Carrier, URLSessionDataDelegate, @unchecked Sendable {
    static let name = "com.dannyboyy02-ux.voicenotes.watch-uploads"
    private let queue: AsyncStream<Wires.Event>.Continuation
    private let lock = NSLock()
    private var done: (@Sendable () -> Void)?

    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.background(withIdentifier: Self.name)
        config.sessionSendsLaunchEvents = true
        config.isDiscretionary = false
        config.urlCache = nil
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }()

    init(events: AsyncStream<Wires.Event>.Continuation) { queue = events }

    /// Takes up the uploads of an earlier run, whose endings are told to the delegate.
    func wake() { _ = session }
    func whenTold(_ done: @escaping @Sendable () -> Void) { lock.withLock { self.done = done } }

    func running() async -> Set<String> { Set(await session.allTasks.compactMap(\.taskDescription)) }

    func start(_ request: URLRequest, _ file: URL, name: String, notBefore: Date?) {
        let task = session.uploadTask(with: request, fromFile: file)
        task.taskDescription = name
        task.earliestBeginDate = notBefore
        task.countOfBytesClientExpectsToSend = Int64((try? AudioFile.size(file)) ?? 0)
        task.resume()
    }

    func stop(_ recording: String) async {
        for task in await session.allTasks where task.taskDescription?.hasPrefix(recording) == true { task.cancel() }
    }

    /// Uploads started out of sight wait for a moment that suits iPhone. With the app open there is no need to wait.
    func hurry() async {
        for task in await session.allTasks where task.countOfBytesSent == 0 { task.cancel() }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        // Cancelled by this app, or by the owner closing it: it is started again where that is still wanted.
        guard let name = task.taskDescription, (error as? URLError)?.code != .cancelled else { return }
        queue.yield(.inbox(.uploaded(name: name, status: error == nil ? (task.response as? HTTPURLResponse)?.statusCode : nil)))
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        guard let done = lock.withLock({ let d = self.done; self.done = nil; return d }) else { return }
        queue.yield(.done { DispatchQueue.main.async { done() } })
    }
}

/// Small requests, with nothing kept on the phone: no cookies, no cache.
private struct PlainWeb: Web {
    private let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 20
        return URLSession(configuration: config)
    }()

    func send(_ request: URLRequest) async throws -> (Data, Int) {
        // Out of sight a connection often needs a moment, and the next chance may be a while away.
        for wait in [1.0, 3.0] {
            if let answer = try? await once(request) { return answer }
            try await Task.sleep(for: .seconds(wait))
        }
        return try await once(request)
    }

    private func once(_ request: URLRequest) async throws -> (Data, Int) {
        let (data, response) = try await session.data(for: request)
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }
}

/// The iPhone's locked store. Readable once the phone has been unlocked after starting, and never leaves this phone.
private struct Keychain: Vault {
    private var item: [CFString: Any] { [kSecClass: kSecClassGenericPassword, kSecAttrService: "watch-uploads", kSecAttrAccount: "sign-in"] }

    func read() throws -> Data? {
        var found: CFTypeRef?
        let status = SecItemCopyMatching(item.merging([kSecReturnData: true]) { $1 } as CFDictionary, &found)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
        return found as? Data
    }

    func write(_ data: Data?) throws {
        guard let data else {
            let status = SecItemDelete(item as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
            return
        }
        var status = SecItemUpdate(item as CFDictionary, [kSecValueData: data] as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(item.merging([kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 } as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    }
}
