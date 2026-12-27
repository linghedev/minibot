// 将已校验的一步操作绑定到 DSH 的进程、窗口、截图和投递实现。
import AppKit
import ApplicationServices
import Foundation

@MainActor
struct MinibotDesktop {
    let cancellation: CancellationLatch
    let deadline: ContinuousClock.Instant
    let active: @Sendable () -> Bool
    let confirm: @MainActor (String, String, MinibotStep, MinibotAccess, CancellationLatch, ContinuousClock.Instant) throws -> Void

    // 旧版系统无法明确排除子窗口。自检和执行使用相同的最低系统版本。
    private static var windowCapture: Bool {
        if #available(macOS 14.2, *) { return true }
        return false
    }

    static func status() -> JSONValue {
        .object([
            "kind": .string("status"),
            "windowCapture": .bool(windowCapture),
            "accessibility": .bool(AXIsProcessTrusted()),
            "screenRecording": .bool(CGPreflightScreenCaptureAccess()),
            "sessionLocked": NativePlatform.sessionLocked().map(JSONValue.bool) ?? .null,
        ])
    }

    func run(_ request: MinibotRequest) async throws -> JSONValue {
        guard active() else { throw MinibotFailure.unavailable }
        switch request {
        case .doctor: return Self.status()
        case .permissions:
            try cancellation.check()
            guard NativePlatform.sessionLocked() == false else { return Self.status() }
            if !AXIsProcessTrusted() {
                _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
            }
            guard active() else { throw MinibotFailure.unavailable }
            guard NativePlatform.sessionLocked() == false else { return Self.status() }
            if Self.windowCapture && !CGPreflightScreenCaptureAccess() { _ = CGRequestScreenCaptureAccess() }
            return Self.status()
        case .perform(let bundle, let title, let step, let window, let frame, let access):
            return try await perform(bundle, title, step, window, frame, access)
        }
    }

    private func perform(_ bundle: String, _ title: String, _ step: MinibotStep,
                         _ expectedWindow: MinibotWindow?, _ expectedFrame: MinibotFrame?, _ access: MinibotAccess) async throws -> JSONValue {
        let observes: Bool
        if case .observe = step { observes = true } else { observes = false }
        guard observes || Self.windowCapture else { throw MinibotFailure.unavailable }
        let ax = AXAccess(timeout: 0.15, cancellation: cancellation)
        let target = try select(bundle, title, screen: !observes)
        if let expectedWindow, expectedWindow != target.wire { throw MinibotFailure.changed }
        let root = try windowRoot(target, title, ax)
        try recheck(target, bundle, title, screen: !observes)
        try confirm(bundle, title, step, access, cancellation, deadline)
        try recheck(target, bundle, title, screen: !observes)
        let approvedRoot = try windowRoot(target, title, ax)
        guard CFEqual(root, approvedRoot) else { throw MinibotFailure.changed }
        try recheck(target, bundle, title, screen: !observes)
        if observes { return .object(["kind": .string("window"), "window": try json(target.wire)]) }
        guard expectedWindow != nil else { throw MinibotFailure.changed }

        let before = try MinibotAX.read(root, target.process, access: ax, deadline: deadline)
        try recheck(target, bundle, title, screen: true)
        let image = try await capture(target)
        let currentRoot = try windowRoot(target, title, ax)
        guard CFEqual(root, currentRoot) else { throw MinibotFailure.changed }
        let current = try MinibotAX.read(currentRoot, target.process, access: ax, deadline: deadline)
        try recheck(target, bundle, title, screen: true)
        guard current.digest == before.digest, current.inputs.allSatisfy({ id in
            guard let earlier = before.elements[id], let latest = current.elements[id] else { return false }
            return CFEqual(earlier, latest)
        }) else { throw MinibotFailure.changed }
        let checkedRoot = try windowRoot(target, title, ax)
        guard CFEqual(currentRoot, checkedRoot) else { throw MinibotFailure.changed }
        try recheck(target, bundle, title, screen: true)
        let frame = try Self.frame(image, current)
        if case .screenshot = step {
            return .object(["kind": .string("image"), "frame": try json(frame), "data": .string(image.bytes.base64EncodedString())])
        }
        guard frame == expectedFrame else { throw MinibotFailure.changed }
        try await dispatch(step, target, frame, current, ax, bundle, title)
        return .object(["kind": .string("dispatched")])
    }

    private struct Target: Sendable {
        let process: ProcessIdentity
        let executable: String
        let window: WindowInfo
        let wire: MinibotWindow

        var route: WindowRoute { WindowRoute(owner: process, windowID: window.windowID, bounds: window.bounds) }
    }

    private func select(_ bundle: String, _ title: String, screen: Bool) throws -> Target {
        try check(screen: screen)
        guard !MinibotAX.sensitive([bundle, title]) else { throw MinibotFailure.denied }
        let applications = NSRunningApplication.runningApplications(withBundleIdentifier: bundle).filter { !$0.isTerminated }
        guard applications.count == 1, let app = applications.first, !app.isHidden,
              app.bundleIdentifier?.utf8.elementsEqual(bundle.utf8) == true, app.activationPolicy == .regular,
              let url = app.bundleURL, url.isFileURL, url.pathExtension.lowercased() == "app",
              let executableURL = app.executableURL, executableURL.isFileURL else { throw MinibotFailure.changed }
        let pid = app.processIdentifier
        let process = try NativePlatform.identity(pid)
        let path = url.resolvingSymlinksInPath().path
        let executable = executableURL.resolvingSymlinksInPath().path
        guard executable.hasPrefix(path + "/"), MinibotRequest.printable(path, max: 2048),
              let livePath = NativePlatform.executablePath(pid),
              URL(fileURLWithPath: livePath).resolvingSymlinksInPath().path == executable else {
            throw MinibotFailure.changed
        }
        let window = try Self.matchingWindow(NativePlatform.applicationWindows(pid), title: title, screen: screen) {
            let ax = AXAccess(timeout: 0.15, cancellation: cancellation)
            return try ax.windowID(titledRoot(pid, title, ax))
        }
        let bounds = window.bounds
        let values = [bounds.x, bounds.y, bounds.width, bounds.height]
        guard MinibotRequest.validBounds(values) else { throw MinibotFailure.limit }
        try NativePlatform.verify(process)
        return Target(process: process, executable: executable, window: window,
                      wire: MinibotWindow(pid: pid, identity: path, windowId: String(window.windowID), bounds: values))
    }

    static func matchingWindow(_ windows: [WindowInfo], title: String, screen: Bool,
                               accessibilityID: () throws -> UInt32?) throws -> WindowInfo {
        var matches = windows.filter { $0.title.utf8.elementsEqual(title.utf8) }
        // 系统未授权屏幕录制时会省略窗口标题。仅核对窗口时，可用辅助功能中同名的唯一窗口编号。
        if matches.isEmpty, !screen, let id = try accessibilityID() {
            matches = windows.filter { $0.title.isEmpty && $0.windowID == id }
        }
        guard matches.count == 1, let window = matches.first, window.windowID != 0, window.layer == 0,
              window.isOnScreen, window.onCurrentSpace == true else { throw MinibotFailure.changed }
        return window
    }

    private func recheck(_ target: Target, _ bundle: String, _ title: String, screen: Bool) throws {
        let fresh = try select(bundle, title, screen: screen)
        guard fresh.wire == target.wire, fresh.process == target.process, fresh.executable == target.executable else {
            throw MinibotFailure.changed
        }
    }

    private func titledRoot(_ pid: pid_t, _ title: String, _ ax: AXAccess) throws -> AXUIElement {
        let windows = try ax.children(AXUIElementCreateApplication(pid), "AXWindows")
        guard windows.count <= 128 else { throw MinibotFailure.limit }
        let matches = try windows.filter { try ax.string($0, "AXTitle")?.utf8.elementsEqual(title.utf8) == true }
        guard matches.count == 1, let root = matches.first else { throw MinibotFailure.changed }
        return root
    }

    private func windowRoot(_ target: Target, _ title: String, _ ax: AXAccess) throws -> AXUIElement {
        let root = try titledRoot(target.process.pid, title, ax)
        guard try ax.windowID(root) == target.window.windowID, try ax.string(root, "AXRole") == "AXWindow",
              try ax.string(root, "AXSubrole") == "AXStandardWindow",
              try ax.boolean(root, "AXMinimized") == false, try ax.boolean(root, "AXFullScreen") != true,
              let bounds = try ax.bounds(root) else { throw MinibotFailure.changed }
        try WindowGeometry.validate(before: target.window.bounds, after: target.window.bounds, accessibility: bounds)
        let rect = CGRect(x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height)
        var displays = [CGDirectDisplayID](repeating: 0, count: 32)
        var count: UInt32 = 0
        guard CGGetActiveDisplayList(UInt32(displays.count), &displays, &count) == .success,
              count > 0, count < displays.count,
              !displays.prefix(Int(count)).contains(where: { rect.integral.contains(CGDisplayBounds($0).integral) }) else {
            throw MinibotFailure.denied
        }
        return root
    }

    static func captureParameters(handle: String, window: String) throws -> RequestParameters {
        let data = try JSONEncoder().encode(JSONValue.object([
            "id": .string("minibot"), "method": .string("screenshot"),
            "params": .object(["appHandle": .string(handle), "windowId": .string(window)]),
        ]))
        return try RequestParameters(NativeRequest(data: data))
    }

    private func capture(_ target: Target) async throws -> CapturedPNG {
        // DSH 负责原生捕获及回调取消。选择和复核由本模块限制为同一个窗口。
        let worker = AXWorker(cancellation: cancellation, axTimeout: 0.15, textEventInterval: 0, maxClickHoldMs: 1)
        do {
            let handle = try await worker.acquire(target.process, authorization: .null)
            let params = try Self.captureParameters(handle: handle, window: target.wire.windowId)
            let outcome = try await worker.execute("screenshot", deadline: deadline, params: params,
                                                   catalog: ApplicationCatalogSnapshot(applications: [], frontPID: nil))
            guard case .capture(let capture) = outcome, capture.window.bounds == target.window.bounds else {
                throw MinibotFailure.changed
            }
            let image = try await WindowCapture().capture(capture, cancellation: cancellation)
            await worker.shutdown()
            return image
        } catch {
            await worker.shutdown()
            throw error
        }
    }

    static func frame(_ image: CapturedPNG, _ observation: MinibotAX) throws -> MinibotFrame {
        guard (32...MinibotRequest.imageLimit).contains(image.bytes.count),
              (1...16384).contains(image.width), (1...16384).contains(image.height) else { throw MinibotFailure.limit }
        return MinibotFrame(digest: minibotDigest(image.bytes), axDigest: observation.digest, mime: "image/png",
                            width: image.width, height: image.height, inputs: observation.inputs)
    }

    private func dispatch(_ step: MinibotStep, _ target: Target, _ frame: MinibotFrame, _ observation: MinibotAX,
                          _ ax: AXAccess, _ bundle: String, _ title: String) async throws {
        switch step {
        case .input(let id, let text):
            guard observation.inputs.contains(id), let element = observation.elements[id],
                  let role = try MinibotAX.ordinaryRole(element, ax),
                  try ax.enclosingWindow(element).id == target.window.windowID else { throw MinibotFailure.changed }
            try recheck(target, bundle, title, screen: true)
            guard try MinibotAX.ordinaryRole(element, ax) == role,
                  try ax.enclosingWindow(element).id == target.window.windowID else { throw MinibotFailure.changed }
            try check(screen: true)
            // AX 写入和指针事件都可能已经送达应用，系统调用未正常返回时保留未知状态。
            do { try ax.apply(.set(element, attribute: "AXValue", value: text as CFString)) }
            catch { throw MinibotFailure.unknown }
        case .click(let x, let y):
            let point = try Self.windowPoint(x, y, frame, target.route.bounds)
            try recheck(target, bundle, title, screen: true)
            let pointer = pointer(for: target.route)
            do { try await pointer.click(in: target.route, at: point, button: "left", count: 1) }
            catch { throw MinibotFailure.unknown }
        case .scroll(let x, let y, let lines):
            let point = try Self.windowPoint(x, y, frame, target.route.bounds)
            try recheck(target, bundle, title, screen: true)
            do { try pointer(for: target.route).scroll(in: target.route, at: point, deltaLinesX: 0, deltaLinesY: lines) }
            catch { throw MinibotFailure.unknown }
        default: throw MinibotFailure.denied
        }
    }

    static func windowPoint(_ x: Int, _ y: Int, _ frame: MinibotFrame, _ bounds: WindowBounds) throws -> WindowPoint {
        guard (0..<frame.width).contains(x), (0..<frame.height).contains(y) else { throw MinibotFailure.changed }
        return WindowPoint(x: (Double(x) + 0.5) * bounds.width / Double(frame.width),
                           y: (Double(y) + 0.5) * bounds.height / Double(frame.height))
    }

    private func pointer(for route: WindowRoute) -> WindowPointerInput {
        WindowPointerInput(poster: PIDEventPoster(), checkCancellation: { [cancellation, active] in
            try cancellation.check()
            guard active() else { throw MinibotFailure.unavailable }
            try NativePlatform.requireUnlocked(NativePlatform.sessionLocked())
            try NativePlatform.requireAccessibility()
            try NativePlatform.requireScreenRecording()
            try WindowPointerInput.validateWindow(route)
        })
    }

    private func check(screen: Bool) throws {
        try cancellation.check()
        guard active() else { throw MinibotFailure.unavailable }
        try NativePlatform.requireUnlocked(NativePlatform.sessionLocked())
        try NativePlatform.requireAccessibility()
        if screen { try NativePlatform.requireScreenRecording() }
    }

    private func json<T: Encodable>(_ value: T) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(value))
    }
}
