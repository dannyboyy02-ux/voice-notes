import XCTest

/// Opens the box that signs the iPhone app in for watch recordings, and types an account that does not exist.
@MainActor
final class ConnectTest: XCTestCase {
    func testAWrongPasswordIsSaidAndNothingIsKept() {
        let app = XCUIApplication()
        app.launchArguments = ["connect-watch"]
        app.launch()
        let password = app.secureTextFields.firstMatch
        XCTAssertTrue(password.waitForExistence(timeout: 90), "the box did not open")
        picture("connect 1")
        password.tap()
        password.typeText("not-the-password")
        app.buttons["Connect"].firstMatch.tap()
        let said = app.staticTexts["That email or password is not right."].waitForExistence(timeout: 60)
        picture("connect 2 wrong password")
        XCTAssertTrue(said, app.debugDescription)
        app.buttons["Cancel"].firstMatch.tap()
        XCTAssertTrue(password.waitForNonExistence(timeout: 10))
    }

    private func picture(_ name: String) {
        try? FileManager.default.createDirectory(atPath: "/tmp/pictures", withIntermediateDirectories: true)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: "/tmp/pictures/\(name).png"))
    }
}
