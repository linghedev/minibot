// 单次 stdin/stdout 入口。原生错误详情不跨过进程边界。
import AppKit
import Darwin
import Dispatch
import Foundation

@main
enum MinibotEntry {
    @MainActor
    static func main() async {
        let args = Array(CommandLine.arguments.dropFirst())
        if args.first == "--launch-worker" {
            try? await worker(args)
            return
        }
        signal(SIGPIPE, SIG_IGN)
        let parent = getppid()
        let latch = CancellationLatch()
        let sources = cancellationSources { latch.cancel() }
        defer { sources.forEach { $0.cancel() } }
        let alive = { parent > 1 && getppid() == parent && !latch.isCancelled }
        let response: Data?
        do {
            guard validArguments(args) else { throw MinibotFailure.denied }
            let request = try readLineBytes(whileAlive: alive)
            _ = try MinibotRequest.decode(request)
            response = try await relay(request, whileAlive: alive)
        } catch {
            response = try? encode(failure(error))
        }
        if alive(), var data = response {
            data.append(10)
            // 调用方可能已关闭 stdout，丢弃回执即可。
            try? FileHandle.standardOutput.write(contentsOf: data)
        }
    }

    @MainActor
    private static func relay(_ request: Data, whileAlive: () -> Bool) async throws -> Data {
        guard whileAlive() else { throw MinibotFailure.unavailable }
        let bundle = try LaunchBundle.current()
        let endpoint = try LaunchEndpoint()
        let startup = ContinuousClock.now + .seconds(6)
        let pid = try await LaunchApplication().start(bundle, path: endpoint.path)
        let channel = try endpoint.accept(deadline: startup, whileAlive: whileAlive)
        defer { close(channel.fd) }
        try channel.verifyPeer(pid, executable: bundle.executable)
        guard NativePlatform.responsiblePID(pid) == pid else { throw MinibotFailure.unavailable }
        try channel.send(request, deadline: startup, whileAlive: whileAlive)
        return try channel.receiveOutcome(deadline: ContinuousClock.now + .seconds(75), whileAlive: whileAlive)
    }

    @MainActor
    private static func worker(_ args: [String]) async throws {
        guard args.count == 3, let launcher = pid_t(args[2]), launcher > 1,
              NativePlatform.responsiblePID(getpid()) == getpid() else { throw MinibotFailure.unavailable }
        let bundle = try LaunchBundle.current()
        let channel = try LaunchEndpoint.connect(args[1])
        defer { close(channel.fd) }
        try channel.verifyPeer(launcher, executable: bundle.executable)
        let parent = getppid()
        let latch = CancellationLatch()
        let sources = cancellationSources { latch.cancel() }
        defer { sources.forEach { $0.cancel() } }
        let alive: @Sendable () -> Bool = { getppid() == parent && !latch.isCancelled }
        // LaunchServices 等待 AppKit 完成启动后才返回实例 PID。此处只完成登记，
        // 权限探测、确认和桌面操作仍需等已核验实例 PID 的启动器发送请求。
        NSApplication.shared.finishLaunching()
        let bytes = try await Task.detached {
            try channel.receive(limit: MinibotRequest.byteLimit, deadline: ContinuousClock.now + .seconds(5),
                                whileAlive: alive)
        }.value
        guard channel.idleAndConnected, alive() else { throw MinibotFailure.unavailable }
        let deadline = ContinuousClock.now + .seconds(75)
        let response: JSONValue
        do {
            let request = try MinibotRequest.decode(bytes)
            let result = try await run(request, channel: channel, latch: latch, deadline: deadline, whileAlive: alive)
            response = .object(["v": .number(1), "ok": .bool(true), "result": result])
        } catch {
            response = failure(error)
        }
        try channel.send(encode(response), deadline: deadline, whileAlive: alive)
    }

    private static func encode(_ response: JSONValue) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        return try encoder.encode(response)
    }

    private static func failure(_ error: any Error) -> JSONValue {
        .object(["v": .number(1), "ok": .bool(false), "code": .string(classify(error).rawValue)])
    }

    static func validArguments(_ args: [String]) -> Bool { args.isEmpty || args == ["--stdio"] }

    private static func readLineBytes(whileAlive: () -> Bool) throws -> Data {
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        let deadline = ContinuousClock.now + .seconds(5)
        while true {
            guard whileAlive(), ContinuousClock.now < deadline else { throw MinibotFailure.denied }
            var descriptor = pollfd(fd: STDIN_FILENO, events: Int16(POLLIN), revents: 0)
            let ready = poll(&descriptor, 1, 100)
            if ready == 0 || (ready == -1 && errno == EINTR) { continue }
            guard ready > 0 else { throw MinibotFailure.denied }
            let count = buffer.withUnsafeMutableBytes { Darwin.read(STDIN_FILENO, $0.baseAddress, $0.count) }
            if count == -1 && errno == EINTR { continue }
            guard count >= 0 else { throw MinibotFailure.denied }
            if count == 0 { return try singleLine(data) }
            guard data.count + count <= MinibotRequest.byteLimit + 1 else { throw MinibotFailure.limit }
            data.append(contentsOf: buffer.prefix(count))
        }
    }

    static func singleLine(_ data: Data) throws -> Data {
        guard data.count <= MinibotRequest.byteLimit + 1 else { throw MinibotFailure.limit }
        guard data.last == 10, !data.dropLast().contains(10), !data.contains(13) else { throw MinibotFailure.denied }
        return data.dropLast()
    }

    @MainActor
    private static func run(_ request: MinibotRequest, channel: LaunchChannel, latch: CancellationLatch,
                            deadline: ContinuousClock.Instant, whileAlive: @escaping @Sendable () -> Bool) async throws -> JSONValue {
        let check: @Sendable () -> Bool = {
            whileAlive() && ContinuousClock.now < deadline && channel.idleAndConnected
        }
        let desktop = MinibotDesktop(cancellation: latch, deadline: deadline, active: check) { bundle, title, step, access, latch, deadline in
            guard check() else { throw MinibotFailure.unavailable }
            try MinibotConfirmation.confirm(bundle, title, step, access, latch, deadline)
            guard check() else { throw MinibotFailure.unavailable }
        }
        let task = Task {
            guard check() else { throw MinibotFailure.unavailable }
            return try await desktop.run(request)
        }
        // 计时器在后台运行，NSAlert 的模态循环仍可通过 latch 收到取消。
        let queue = DispatchQueue(label: "minibot.computer-use.liveness")
        let watchdog = DispatchSource.makeTimerSource(queue: queue)
        watchdog.schedule(deadline: .now(), repeating: .milliseconds(20))
        let cancelIfDisconnected: @Sendable () -> Void = {
            if !check() {
                latch.cancel()
                task.cancel()
            }
        }
        watchdog.setEventHandler(handler: cancelIfDisconnected)
        let disconnect = DispatchSource.makeReadSource(fileDescriptor: channel.fd, queue: queue)
        disconnect.setEventHandler {
            cancelIfDisconnected()
            disconnect.cancel()
        }
        watchdog.resume()
        disconnect.resume()
        defer {
            watchdog.cancel()
            disconnect.cancel()
            // 排空通道监听回调后，调用方才能关闭描述符。
            queue.sync {}
        }
        return try await task.value
    }

    private static func cancellationSources(_ cancel: @escaping @Sendable () -> Void) -> [any DispatchSourceSignal] {
        [SIGTERM, SIGINT, SIGHUP].map { sig in
            signal(sig, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: sig, queue: .global())
            source.setEventHandler(handler: cancel)
            source.resume()
            return source
        }
    }

    private static func classify(_ error: any Error) -> MinibotFailure {
        if let failure = error as? MinibotFailure { return failure }
        if error is DecodingError { return .denied }
        if error is CancellationError { return .unavailable }
        guard let failure = error as? NativeFailure else { return .failed }
        switch failure.code {
        case "PERMISSION_DENIED", "SESSION_LOCKED", "SESSION_UNAVAILABLE": return .denied
        case "STALE_APP", "APP_UNAVAILABLE", "WINDOW_CHANGED", "WINDOW_UNAVAILABLE", "STALE_SNAPSHOT": return .changed
        case "NATIVE_CANCELLED", "CAPTURE_BUSY", "AX_OBSERVATION_UNAVAILABLE": return .unavailable
        default: return .failed
        }
    }
}
