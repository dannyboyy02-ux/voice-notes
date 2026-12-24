import XCTest

/// Locks a simulated iPhone while the app records, and uses the buttons on its lock screen. Run by .github/workflows/ios.yml.
@MainActor
final class LockScreenTest: XCTestCase {
    private var notes = ""
    /// The simulated iPhone shares a small, overloaded Mac: what a real one shows at once has taken it a minute and a half.
    private let patience: TimeInterval = 180
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    func testRecordingFromTheLockScreen() throws {
        continueAfterFailure = true
        let app = XCUIApplication()
        app.launch() // built for the test, it starts recording by itself
        allow("microphone", within: 3) // unless it has been granted beforehand
        sleep(90) // iPhone first has to register the buttons of an app just installed: until then it drops every tap on them

        XCUIDevice.shared.press(.home)
        lock()
        allow("band", within: patience) // the first time, iPhone asks beneath the band whether the app may show it
        sleep(2)
        picture("1 recording")
        press("Pause", until: springboard.buttons["Resume"])
        picture("2 paused")
        XCUIDevice.shared.appearance = .light
        sleep(3)
        picture("3 paused, light")
        XCUIDevice.shared.appearance = .dark
        press("Resume", until: springboard.buttons["Pause"])
        sleep(8)
        picture("4 recording again")

        XCUIDevice.shared.press(.home)
        sleep(5)
        picture("5 island")
        describe("island")
        lock()

        press("Pause", until: springboard.buttons["Resume"])
        press("Finish", until: springboard.staticTexts["Saved"])
        picture("6 saved")
        sleep(10)
        picture("7 cleared")

        XCUIDevice.shared.press(.home)
        note("open the app")
        app.activate()
        sleep(12) // the page collects the recording, if it has not already
        picture("8 app")
    }

    /// A reminder handed over by the page must come up with the app out of sight, once, and open To-Dos when tapped.
    func testReminder() throws {
        let app = XCUIApplication()
        app.launchArguments = ["reminders"]
        app.launch()
        let allow = springboard.buttons["Allow"].firstMatch
        guard allow.waitForExistence(timeout: 2 * patience) else {
            picture("reminders not asked")
            return XCTFail("iPhone did not ask whether reminders may be shown")
        }
        picture("reminder 1 asked")
        allow.tap()
        sleep(30) // the page hands the reminders over
        XCUIDevice.shared.press(.home)
        let due = springboard.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Call the county' OR label CONTAINS 'Taken back'")).firstMatch
        guard due.waitForExistence(timeout: patience) else {
            picture("no reminder")
            describe("no reminder")
            return XCTFail("the reminder did not come up")
        }
        let words = due.label
        due.tap() // at once: iPhone takes the banner away again after a few seconds
        XCTAssertTrue(words.contains("Call the county"), "a reminder that was taken back came up")
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: patience), "tapping the reminder did not open the app")
        sleep(30)
        picture("reminder 2 opened")
    }

    /// The side button, and once more to light the screen up. The test tools have it, without a public name.
    private func lock() {
        for _ in 0..<2 {
            XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton"))
            sleep(2)
        }
    }

    private func allow(_ what: String, within wait: TimeInterval) {
        let button = springboard.buttons["Allow"].firstMatch
        guard button.waitForExistence(timeout: wait) else { return note("\(what) not asked") }
        picture("allow \(what)")
        button.tap()
        sleep(1)
    }

    /// Everything on the screen by name, for finding out why a button was missed.
    private func describe(_ name: String) {
        try? springboard.debugDescription.write(toFile: "/tmp/pictures/\(name).txt", atomically: true, encoding: .utf8)
    }

    private func press(_ name: String, until next: XCUIElement) {
        let button = springboard.buttons[name].firstMatch
        guard button.waitForExistence(timeout: patience) else {
            XCTFail("no \(name) button on the lock screen")
            note("no \(name)")
            describe("no \(name)")
            return picture("no \(name)")
        }
        note("press \(name)")
        button.tap()
        let pressed = Date()
        let done = next.firstMatch.waitForExistence(timeout: patience)
        note("\(name) \(done ? "shown" : "not shown") after \(String(format: "%.1f", Date().timeIntervalSince(pressed))) s")
        if !done {
            XCTFail("\(name) did nothing on the lock screen")
            describe("after \(name)")
        }
        sleep(1)
    }

    /// Clock times, to lay beside what the app wrote down.
    private func note(_ what: String) {
        notes += "\(Date().formatted(.iso8601.time(includingFractionalSeconds: false))) \(what)\n"
        try? notes.write(toFile: "/tmp/pictures/steps.log", atomically: true, encoding: .utf8)
    }

    private func picture(_ name: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "/tmp/pictures/\(name).png"))
    }
}
