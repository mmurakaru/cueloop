import XCTest

final class WorkspaceTests: XCTestCase {
    @MainActor func testCreateAndEdit() throws {
        continueAfterFailure = false
        guard let file = Bundle(for: Self.self).url(forResource: "fixture", withExtension: "json") else {
            XCTFail("Start a temporary workspace with Tests/host.mjs")
            return
        }
        let credentials = try JSONDecoder().decode([String: String].self, from: Data(contentsOf: file))
        let app = XCUIApplication()
        app.launch()
        let address = app.textFields["workspace-address"]
        XCTAssertTrue(address.waitForExistence(timeout: 12))
        address.tap()
        address.typeText(try XCTUnwrap(credentials["address"]))
        let key = app.secureTextFields["workspace-secret"]
        key.tap()
        key.typeText(try XCTUnwrap(credentials["token"]))
        app.buttons["Connect"].tap()
        let create = app.buttons["New chat"].firstMatch
        XCTAssertTrue(create.waitForExistence(timeout: 15))
        create.tap()
        let composer = app.descendants(matching: .any).matching(identifier: "composer").firstMatch
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        composer.tap()
        composer.typeText("Build a counter")
        app.buttons["Send message"].tap()
        let counter = app.webViews.buttons["Count 0"].firstMatch
        XCTAssertTrue(counter.waitForExistence(timeout: 15))
        counter.tap()
        XCTAssertTrue(app.webViews.buttons["Count 1"].firstMatch.waitForExistence(timeout: 5))
        composer.tap()
        composer.typeText("Make it red")
        app.buttons["Send message"].tap()
        XCTAssertTrue(app.staticTexts["Updated to version 2."].waitForExistence(timeout: 15))
        XCTAssertTrue(counter.waitForExistence(timeout: 8))
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.lifetime = .keepAlways
        add(evidence)
    }
}
