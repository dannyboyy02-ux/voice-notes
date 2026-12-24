import UIKit
import UserNotifications
import WebKit

/// Reminders, shown by this app itself. The page hands over what is coming (src/lib/client/reminders.ts) and iPhone
/// shows each at its time, with the app closed and without a connection. Only the app's own site may use it.
@MainActor
final class Reminders: NSObject, WKScriptMessageHandlerWithReply {
    static let shared = Reminders()
    static let name = "reminders"
    /// iPhone keeps at most 64 waiting for an app.
    private static let most = 60
    private static let switchKey = "reminders"

    /// Shows a page of the web app. Set once there is a window to show it in.
    var show: ((String) -> Void)? { didSet { if let tapped, let show { self.tapped = nil; show(tapped) } } }
    private var tapped: String?
    private let center = UNUserNotificationCenter.current()
    /// Which hand-over is the latest. An earlier one still trying stops, so nothing taken back is added again.
    private var turn = 0

    private struct Reminder: Decodable { let id: String, title: String, body: String, at: Double }

    /// Called as the app starts, so that a tap on a reminder that started it is heard.
    func wake() { center.delegate = self }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == WebViewController.home.host,
              let body = message.body as? [String: Any], let ask = body["ask"] as? String else { return (nil, "Not available.") }
        do {
            switch ask {
            case "state": break
            case "on":
                UserDefaults.standard.set(true, forKey: Self.switchKey)
                // Refused before, iPhone does not ask again: its own switch is the only way, so that is opened.
                if try await !center.requestAuthorization(options: [.alert, .sound]), body["open"] as? Bool == true,
                   let settings = URL(string: UIApplication.openNotificationSettingsURLString) {
                    await UIApplication.shared.open(settings)
                }
            case "off":
                UserDefaults.standard.set(false, forKey: Self.switchKey)
                turn += 1
                center.removeAllPendingNotificationRequests()
            case "set":
                guard let text = body["reminders"] as? String else { return (nil, "Not available.") }
                try await set(JSONDecoder().decode([Reminder].self, from: Data(text.utf8)))
            case "test":
                try await add(Reminder(id: "test", title: "Voice Notes", body: "Notifications work", at: (Date().timeIntervalSince1970 + 1) * 1000), turn: turn)
            default: return (nil, "Not available.")
            }
            return (await state(), nil)
        } catch {
            return (nil, error.localizedDescription)
        }
    }

    private func state() async -> String {
        switch await center.notificationSettings().authorizationStatus {
        case .authorized, .provisional, .ephemeral: UserDefaults.standard.bool(forKey: Self.switchKey) ? "on" : "off"
        case .denied: "denied"
        default: "off"
        }
    }

    /// Replaces everything that was waiting, so what was changed, completed or removed is never announced.
    private func set(_ reminders: [Reminder]) async throws {
        turn += 1
        let mine = turn
        let isOn = await state() == "on"
        guard mine == turn else { return }
        center.removeAllPendingNotificationRequests()
        guard isOn else { return }
        for reminder in reminders.prefix(Self.most) where reminder.at / 1000 > Date().timeIntervalSince1970 {
            try await add(reminder, turn: mine)
        }
    }

    /// Just after notifications are allowed, iPhone can still refuse one for a few seconds as "not authorized". So it is tried again.
    private func add(_ reminder: Reminder, turn mine: Int) async throws {
        let content = UNMutableNotificationContent()
        content.title = reminder.title
        content.body = reminder.body
        content.sound = .default
        for attempt in 1... {
            guard mine == turn else { return }
            let wait = max(0.1, reminder.at / 1000 - Date().timeIntervalSince1970)
            do {
                return try await center.add(UNNotificationRequest(identifier: reminder.id, content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: wait, repeats: false)))
            } catch {
                if attempt == 20 { throw error }
                try await Task.sleep(for: .seconds(1))
            }
        }
    }

    private func open(_ page: String) {
        if let show { show(page) } else { tapped = page }
    }
}

extension Reminders: UNUserNotificationCenterDelegate {
    /// Shown also while the app is in front.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        await open("todos")
    }
}
