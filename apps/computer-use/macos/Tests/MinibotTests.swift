// 只使用合成的请求、窗口和帧，测试期间不调用桌面或权限接口。
import Foundation
import Testing
@testable import MinibotComputerUse

struct MinibotTests {
    @Test func arguments() {
        #expect(MinibotEntry.validArguments([]))
        #expect(MinibotEntry.validArguments(["--stdio"]))
        #expect(!MinibotEntry.validArguments(["--stdio", "--stdio"]))
        #expect(!MinibotEntry.validArguments(["permissions"]))
    }

    @Test func lineFraming() throws {
        let line = Data("{\"v\":1,\"op\":\"doctor\"}".utf8)
        #expect(try MinibotEntry.singleLine(line + Data([10])) == line)
        for invalid in [line, line + Data([13, 10]), line + Data([10, 32]), line + Data([10]) + line + Data([10])] {
            #expect(throws: MinibotFailure.denied) { try MinibotEntry.singleLine(invalid) }
        }
        #expect(throws: MinibotFailure.limit) {
            try MinibotEntry.singleLine(Data(repeating: 32, count: MinibotRequest.byteLimit + 2))
        }
    }

    @Test func requestEnvelope() throws {
        guard case .doctor = try request(#"{"v":1,"op":"doctor"}"#),
              case .permissions = try request(#"{"v":1,"op":"permissions"}"#) else {
            Issue.record("请求未解码为指定动作")
            return
        }
        for invalid in [
            #"{"v":1,"op":"doctor","op":"permissions"}"#,
            #"{"v":1,"op":"doctor","extra":true}"#,
            #"{"v":true,"op":"doctor"}"#,
            #"{"v":1,"op":"doctor"} {"v":1,"op":"permissions"}"#,
        ] {
            #expect(throws: (any Error).self) { try request(invalid) }
        }
        #expect(throws: MinibotFailure.limit) {
            try request(String(repeating: " ", count: MinibotRequest.byteLimit + 1))
        }
        #expect(throws: MinibotFailure.denied) { try MinibotRequest.decode(Data([255])) }
    }

    @Test func accessAndTarget() throws {
        let valid = #"{"v":1,"op":"perform","action":{"action":"computer","appId":"org.example.Sample","window":"练习","step":{"kind":"observe"}},"expected":{},"access":{"ownerId":"person","memberId":"person","memberName":"成员","botName":"机器人","chatName":"测试","model":"模型"}}"#
        guard case .perform("org.example.Sample", "练习", .observe, nil, nil, let access) = try request(valid) else {
            Issue.record("观察请求未保留指定的窗口")
            return
        }
        #expect(access.memberName == "成员")
        for (original, replacement) in [
            (#""memberId":"person""#, #""memberId":"other""#),
            (#""memberName":"成员""#, #""memberName":"成员\n""#),
            (#""window":"练习""#, #""window":"练习\u202e""#),
            (#""expected":{}"#, #""expected":{"approve":true}"#),
            (#""window":"练习""#, #""window":"练习","window":"重复""#),
            (#""appId":"org.example.Sample""#, #""appId":"org.*""#),
        ] {
            #expect(throws: MinibotFailure.denied) { try request(valid.replacingOccurrences(of: original, with: replacement)) }
        }
    }

    @Test @MainActor func hiddenWindowTitle() throws {
        func window(_ id: UInt32, title: String = "", visible: Bool = true) -> WindowInfo {
            WindowInfo(windowID: id, pid: 17, appName: "测试", title: title,
                       bounds: WindowBounds(x: 0, y: 0, width: 320, height: 180),
                       isOnScreen: visible, onCurrentSpace: true)
        }
        let hidden = [window(8), window(9)]
        let selected = try MinibotDesktop.matchingWindow(hidden, title: "练习", screen: false) { 9 }
        #expect(selected.windowID == 9)
        #expect(throws: MinibotFailure.changed) {
            try MinibotDesktop.matchingWindow(hidden, title: "练习", screen: true) {
                Issue.record("截图不能通过隐藏的窗口标题继续")
                return 9
            }
        }
        for windows in [hidden, [window(7, title: "不同")], [window(7, visible: false)],
                        [window(7), window(7)], [window(7, title: "练习"), window(8, title: "练习")]] {
            #expect(throws: MinibotFailure.changed) {
                try MinibotDesktop.matchingWindow(windows, title: "练习", screen: false) { 7 }
            }
        }
        #expect(throws: MinibotFailure.changed) {
            try MinibotDesktop.matchingWindow(hidden, title: "练习", screen: false) { nil }
        }
    }

    @Test @MainActor func screenshotContract() throws {
        let message = #"""
        {"v":1,"op":"perform","action":{"action":"computer","appId":"org.example.Sample","window":"练习","step":{"kind":"screenshot","windowId":"11111111-1111-4111-8111-111111111111","destination":"model"}},"expected":{"window":{"pid":1,"identity":"/Applications/Sample.app","windowId":"9","bounds":[0,0,400,300]}},"access":{"ownerId":"person","memberId":"person","memberName":"成员","botName":"机器人","chatName":"测试","model":"模型"}}
        """#
        guard case .perform(_, _, .screenshot, let window?, nil, _) = try request(message) else {
            Issue.record("截图必须绑定到本机窗口")
            return
        }
        let params = try MinibotDesktop.captureParameters(handle: "sample", window: window.windowId)
        #expect(try params.string("appHandle") == "sample")
        #expect(try params.windowID() == 9)
        #expect(throws: MinibotFailure.denied) {
            try request(message.replacingOccurrences(of: #""destination":"model""#, with: #""destination":"file""#))
        }
    }

    @Test func frameRequiredForInput() throws {
        let digest = String(repeating: "a", count: 64)
        let valid = #"""
        {"v":1,"op":"perform","action":{"action":"computer","appId":"org.example.Sample","window":"练习","step":{"kind":"input","frameId":"11111111-1111-4111-8111-111111111111","elementId":"0","text":"正文"}},"expected":{"window":{"pid":1,"identity":"/Applications/Sample.app","windowId":"9","bounds":[0,0,400,300]},"frame":{"digest":"\#(digest)","axDigest":"\#(digest)","mime":"image/png","width":800,"height":600,"inputs":["0"]}},"access":{"ownerId":"person","memberId":"person","memberName":"成员","botName":"机器人","chatName":"测试","model":"模型"}}
        """#
        guard case .perform(_, _, .input("0", "正文"), let window?, let frame?, _) = try request(valid) else {
            Issue.record("输入请求缺少窗口或帧")
            return
        }
        #expect(window.windowId == "9")
        #expect(frame.inputs == ["0"])
        let click = valid.replacingOccurrences(of: "input\"", with: "click\"")
            .replacingOccurrences(of: #""elementId":"0","text":"正文""#, with: #""x":799,"y":0"#)
        guard case .perform(_, _, .click(799, 0), _, _, _) = try request(click) else {
            Issue.record("单击坐标应与截取的像素位置一致")
            return
        }
        #expect(throws: MinibotFailure.denied) { try request(click.replacingOccurrences(of: "799", with: "800")) }
        let scroll = click.replacingOccurrences(of: #""click""#, with: #""scroll","lines":-10"#)
        guard case .perform(_, _, .scroll(799, 0, -10), _, _, _) = try request(scroll) else {
            Issue.record("滚动行数必须保留方向")
            return
        }
        #expect(throws: MinibotFailure.denied) { try request(scroll.replacingOccurrences(of: "-10", with: "0")) }
        for (original, replacement) in [
            (#""elementId":"0""#, #""elementId":"1""#),
            (#""inputs":["0"]"#, #""inputs":["0","0"]"#),
            (#""width":800"#, #""width":16385"#),
            (#""windowId":"9""#, #""windowId":"09""#),
            (#""text":"正文""#, #""text":"正文\u2028下一行""#),
            (#""mime":"image/png""#, #""mime":"image/gif""#),
        ] {
            #expect(throws: MinibotFailure.denied) { try request(valid.replacingOccurrences(of: original, with: replacement)) }
        }
    }

    @Test @MainActor func imageLimitsAndPixelConversion() throws {
        let observation = MinibotAX(digest: String(repeating: "e", count: 64), inputs: [], elements: [:])
        let pixels = Data(repeating: 1, count: MinibotRequest.imageLimit)
        let frame = try MinibotDesktop.frame(CapturedPNG(bytes: pixels, width: 800, height: 600), observation)
        #expect(frame.digest == minibotDigest(pixels))
        #expect(frame.mime == "image/png")
        #expect(throws: MinibotFailure.limit) {
            try MinibotDesktop.frame(CapturedPNG(bytes: pixels + Data([1]), width: 800, height: 600), observation)
        }
        let bounds = WindowBounds(x: -400, y: 10, width: 400, height: 300)
        let point = try MinibotDesktop.windowPoint(799, 0, frame, bounds)
        #expect(point.x == 399.75)
        #expect(point.y == 0.25)
        #expect(throws: MinibotFailure.changed) { try MinibotDesktop.windowPoint(800, 0, frame, bounds) }
    }

    @Test @MainActor func distinctConfirmationActions() {
        let steps: [MinibotStep] = [.observe, .screenshot, .input("1", "示例"), .click(0, 0), .scroll(0, 0, 1)]
        let headlines = steps.map { MinibotConfirmation.headline($0) }
        #expect(Set(headlines).count == steps.count)
        #expect(headlines[1].contains("模型"))
        #expect(!headlines[2].contains("示例"))
    }

    @Test @MainActor func disconnectedBeforeAccess() async {
        let desktop = MinibotDesktop(cancellation: CancellationLatch(), deadline: .now + .seconds(1),
                                      active: { false }) { _, _, _, _, _, _ in
            Issue.record("断连后不能展示确认弹窗")
        }
        await #expect(throws: MinibotFailure.unavailable) { try await desktop.run(.doctor) }
    }

    @Test func sensitiveMetadata() {
        #expect(MinibotAX.sensitive(["AXTextField", "AXSecureTextField"]))
        #expect(MinibotAX.sensitive(["此处填写验证码"]))
        #expect(!MinibotAX.sensitive(["AXTextField", nil, "标题"]))
        #expect(minibotDigest(Data()) == "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
    }

    private func request(_ string: String) throws -> MinibotRequest {
        try MinibotRequest.decode(Data(string.utf8))
    }
}
