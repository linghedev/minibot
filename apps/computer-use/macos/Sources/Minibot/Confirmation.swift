// 每步原生确认由当前进程显示，输入协议只携带供用户核对的来源声明。
import AppKit
import Foundation

@MainActor
enum MinibotConfirmation {
    static func confirm(_ bundle: String, _ title: String, _ step: MinibotStep, _ access: MinibotAccess,
                        _ cancellation: CancellationLatch, _ deadline: ContinuousClock.Instant) throws {
        try cancellation.check()
        guard ContinuousClock.now < deadline, NativePlatform.sessionLocked() == false else { throw MinibotFailure.denied }
        let app = NSApplication.shared
        guard app.setActivationPolicy(.accessory) else { throw MinibotFailure.denied }

        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = headline(step)
        let details = """
            应用：\(bundle)
            窗口：\(title)
            \(describe(step))

            来源声明（请与网页批准核对）
            成员：\(access.memberName)
            设备所有者 ID：\(access.ownerId)
            Bot：\(access.botName)
            会话：\(access.chatName)
            模型：\(access.model)

            Minibot 会把操作结果返回给发起请求的团队。仅允许一次。
            请确认窗口和操作中没有个人或机密信息。
            """
        alert.informativeText = "仅在你刚刚批准了相同的网页请求时允许。请逐项核对下方内容。"
        alert.accessoryView = detailView(details)
        let deny = alert.addButton(withTitle: "拒绝")
        deny.keyEquivalent = "\r"
        alert.addButton(withTitle: "仅允许此次").keyEquivalent = ""
        alert.window.initialFirstResponder = deny

        let parent = getppid()
        let timer = Timer(timeInterval: 0.2, repeats: true) { _ in
            MainActor.assumeIsolated {
                if cancellation.isCancelled || ContinuousClock.now >= deadline || getppid() != parent
                    || NativePlatform.sessionLocked() != false {
                    NSApplication.shared.abortModal()
                }
            }
        }
        RunLoop.main.add(timer, forMode: .modalPanel)
        defer {
            timer.invalidate()
            alert.window.orderOut(nil)
        }
        app.activate()
        let answer = alert.runModal()
        guard answer == .alertSecondButtonReturn, !cancellation.isCancelled, getppid() == parent,
              ContinuousClock.now < deadline, NativePlatform.sessionLocked() == false else { throw MinibotFailure.denied }
    }

    private static func detailView(_ details: String) -> NSScrollView {
        let frame = NSRect(x: 0, y: 0, width: 440, height: 250)
        let scroll = NSScrollView(frame: frame)
        scroll.hasVerticalScroller = true
        scroll.borderType = .bezelBorder
        let text = NSTextView(frame: frame)
        text.string = details
        text.font = .systemFont(ofSize: NSFont.systemFontSize)
        text.isEditable = false
        text.isSelectable = false
        text.isVerticallyResizable = true
        text.autoresizingMask = [.width]
        text.textContainer?.widthTracksTextView = true
        scroll.documentView = text
        return scroll
    }

    static func headline(_ step: MinibotStep) -> String {
        switch step {
        case .observe: return "允许 Minibot 核对窗口？"
        case .screenshot: return "允许 Minibot 把窗口截图发给模型？"
        case .click: return "允许 Minibot 单击窗口？"
        case .scroll: return "允许 Minibot 滚动窗口？"
        case .input: return "允许 Minibot 替换控件中的文字？"
        }
    }

    private static func describe(_ step: MinibotStep) -> String {
        switch step {
        case .observe: return "操作：核对窗口。不会发送图片。"
        case .screenshot: return "操作：截取指定窗口。图片将发给下方列出的模型。"
        case .click(let x, let y): return "操作：点击像素坐标 (\(x), \(y))。可能触发应用操作。会在本机截取窗口复核。"
        case .scroll(let x, let y, let lines): return "操作：在像素坐标 (\(x), \(y)) 滚动 \(lines) 行。会在本机截取窗口复核。"
        case .input(let id, let text): return "操作：用以下原文替换控件 \(id) 的内容。会在本机截取窗口复核。\n「\(text)」"
        }
    }
}
