import XCTest

final class WorkspaceTests: XCTestCase {
    @MainActor private func capture(_ application: XCUIApplication, _ name: String) {
        let evidence = XCTAttachment(screenshot: application.screenshot())
        evidence.name = name
        evidence.lifetime = .keepAlways
        add(evidence)
    }

    @MainActor func testCreateAndEdit() throws {
        continueAfterFailure = false
        guard let file = Bundle(for: Self.self).url(forResource: "fixture", withExtension: "json") else {
            XCTFail("Start a temporary workspace with Tests/host.mjs")
            return
        }
        let credentials = try JSONDecoder().decode([String: String].self, from: Data(contentsOf: file))
        let application = XCUIApplication()
        application.launch()
        let address = application.textFields["workspace-address"]
        XCTAssertTrue(address.waitForExistence(timeout: 30))
        address.tap()
        address.typeText(try XCTUnwrap(credentials["address"]))
        let key = application.secureTextFields["workspace-secret"]
        key.tap()
        key.typeText(try XCTUnwrap(credentials["token"]))
        application.buttons["Connect"].tap()
        let create = application.buttons["create-chat"].firstMatch
        XCTAssertTrue(create.waitForExistence(timeout: 30))
        // Password AutoFill can present after the workspace has already opened.
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let decline = system.buttons["Not Now"].firstMatch
        if decline.waitForExistence(timeout: 8) {
            decline.tap()
        } else if application.buttons["Not Now"].firstMatch.exists {
            application.buttons["Not Now"].firstMatch.tap()
        }
        capture(application, "Library")
        create.tap()
        let composer = application.textFields["composer"].firstMatch
        guard composer.waitForExistence(timeout: 30) else {
            XCTFail("Missing chat composer. " + application.debugDescription)
            return
        }
        capture(application, "Chat")
        composer.tap()
        application.typeText("Build a counter")
        application.buttons["Send message"].tap()
        let counter = application.webViews.buttons["Count 0"].firstMatch
        guard counter.waitForExistence(timeout: 30) else {
            XCTFail("Missing counter. " + application.debugDescription)
            return
        }
        counter.tap()
        XCTAssertTrue(application.webViews.buttons["Count 1"].firstMatch.waitForExistence(timeout: 15))
        capture(application, "Counter")
        composer.tap()
        application.typeText("Make it red")
        application.buttons["Send message"].tap()
        guard application.staticTexts["Updated to version 2."].waitForExistence(timeout: 30) else {
            XCTFail("Missing update. " + application.debugDescription)
            return
        }
        XCTAssertTrue(counter.waitForExistence(timeout: 15))
        capture(application, "Updated counter")
    }
}
