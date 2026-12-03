import XCTest
@testable import ITSSB

/// The view model side of A2-IOS-01; the rendered flow is JoinCodeChangeUITests.
@MainActor
final class JoinCodeChangeTests: XCTestCase {
    private func reviewed() async -> JoinRouteViewModel {
        let model = JoinRouteViewModel(source: PreviewEnrollmentSource(), initialCode: "ABCD-EFGH-JKMN-PQRS-TVWX")
        await model.checkCode()
        model.relationship = .student
        model.studentName = "Alex Fictional"
        model.address = "12 Fictional Lane"
        model.stop = .stop("demo_stop_001")
        return model
    }

    func testAnotherCodeClearsThePreviewAndStopButKeepsTheDraft() async {
        let model = await reviewed()
        XCTAssertTrue(model.canSend)
        model.codeText = "AFTN-2345-6789-ABCD-EFGH"
        model.codeEdited()
        XCTAssertEqual(model.phase, .enterCode)
        XCTAssertNil(model.stop)
        XCTAssertFalse(model.canSend)
        XCTAssertEqual(model.studentName, "Alex Fictional")
        XCTAssertEqual(model.address, "12 Fictional Lane")
        await model.checkCode()
        guard case let .form(_, preview) = model.phase else { return XCTFail("The new code should be reviewed") }
        XCTAssertEqual(preview.routeLabel, "Route 17 Afternoon")
        XCTAssertNil(model.stop)
        XCTAssertFalse(model.canSend)
    }

    func testReformattingTheSameCodeKeepsTheReview() async {
        let model = await reviewed()
        model.codeText = "abcdefghjkmnpqrstvwx"
        model.codeEdited()
        guard case let .form(_, preview) = model.phase else { return XCTFail("Formatting must not discard the review") }
        XCTAssertEqual(preview.routeLabel, "Route 17 Morning")
        XCTAssertEqual(model.stop, .stop("demo_stop_001"))
        XCTAssertTrue(model.canSend)
    }

    func testRetypingACharacterKeepsTheReviewButBlocksSendUntilTheCodeMatches() async {
        let model = await reviewed()
        model.codeText = "ABCD-EFGH-JKMN-PQRS-TVW"
        model.codeEdited()
        guard case .form = model.phase else { return XCTFail("An incomplete edit must not discard the review") }
        XCTAssertEqual(model.stop, .stop("demo_stop_001"))
        XCTAssertFalse(model.canSend, "Send must wait until the code on screen is the reviewed one")
        model.codeText = "ABCD-EFGH-JKMN-PQRS-TVWx"
        model.codeEdited()
        XCTAssertEqual(model.stop, .stop("demo_stop_001"))
        XCTAssertTrue(model.canSend)
    }

    func testLettingTheSchoolChooseSurvivesAnotherCode() async {
        let model = await reviewed()
        model.stop = .schoolChooses
        model.codeText = "AFTN-2345-6789-ABCD-EFGH"
        model.codeEdited()
        await model.checkCode()
        XCTAssertEqual(model.stop, .schoolChooses, "No route-specific choice to discard")
        XCTAssertTrue(model.canSend)
    }

    func testAnOldProblemDoesNotStayUnderANewCode() async {
        let model = JoinRouteViewModel(source: PreviewEnrollmentSource(), initialCode: "EXPD-EFGH-JKMN-PQRS-TVWX")
        await model.checkCode()
        XCTAssertEqual(model.phase, .problem(.expired))
        model.codeText = "ABCD-EFGH-JKMN-PQRS-TVWX"
        model.codeEdited()
        XCTAssertEqual(model.phase, .enterCode)
    }

    func testAnUnansweredRequestKeepsItsExactCommand() async {
        let model = JoinRouteViewModel(source: PreviewEnrollmentSource(variant: .offline),
                                       initialCode: "ABCD-EFGH-JKMN-PQRS-TVWX")
        await model.checkCode()
        model.relationship = .student
        model.studentName = "Alex Fictional"
        model.address = "12 Fictional Lane"
        model.stop = .stop("demo_stop_001")
        await model.send()
        XCTAssertEqual(model.outcome, .unconfirmed)
        let sent = model.submittedRequest
        model.codeText = "AFTN-2345-6789-ABCD-EFGH"
        model.codeEdited()
        XCTAssertEqual(model.submittedRequest, sent)
        guard case .form = model.phase else { return XCTFail("A locked request keeps its reviewed route") }
    }
}
