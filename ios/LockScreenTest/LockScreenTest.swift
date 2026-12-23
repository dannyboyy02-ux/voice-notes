import XCTest

/// Locks a simulated iPhone while the app records, and uses the buttons on its lock screen. Run by .github/workflows/ios.yml.
@MainActor
final class LockScreenTest: XCTestCase {
    private var notes = ""
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    func testRecordingFromTheLockScreen() throws {
        continueAfterFailure = true
        let app = XCUIApplication()
        app.launch() // built for the test, it starts recording by itself
        allow("microphone") // unless it has been granted beforehand
        sleep(5)

        XCUIDevice.shared.press(.home)
        lock()
        allow("band") // the first time, iPhone asks beneath the band whether the app may show it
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

    /// The side button, and once more to light the screen up. The test tools have it, without a public name.
    private func lock() {
        for _ in 0..<2 {
            XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton"))
            sleep(2)
        }
    }

    private func allow(_ what: String) {
        let button = springboard.buttons["Allow"].firstMatch
        guard button.waitForExistence(timeout: 3) else { return }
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
        guard button.waitForExistence(timeout: 8) else {
            XCTFail("no \(name) button on the lock screen")
            note("no \(name)")
            describe("no \(name)")
            return picture("no \(name)")
        }
        note("press \(name)")
        button.tap()
        let pressed = Date()
        let done = next.firstMatch.waitForExistence(timeout: 40)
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
