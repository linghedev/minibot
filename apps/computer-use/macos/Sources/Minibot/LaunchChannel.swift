// 为一次 LaunchServices 启动建立本地通道。进程身份核对通过后才交换内存中的数据。
import AppKit
import Darwin
import Foundation

struct LaunchBundle {
    let url: URL
    let executable: String

    static func current() throws -> Self {
        let url = Bundle.main.bundleURL.resolvingSymlinksInPath()
        guard let invocation = CommandLine.arguments.first, isStandaloneInvocation(invocation),
              let executable = Bundle.main.executableURL?.resolvingSymlinksInPath().path,
              isStandalone(url, executable: executable),
              executablePath(getpid()) == executable else { throw MinibotFailure.unavailable }
        return Self(url: url, executable: executable)
    }

    static func isStandaloneInvocation(_ path: String) -> Bool {
        // 保留调用路径里的父目录，嵌套在其他应用里的符号链接也必须拒绝。
        let executable = URL(fileURLWithPath: path).standardizedFileURL
        let bundle = executable.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return isStandalone(bundle, executable: executable.path)
    }

    static func isStandalone(_ url: URL, executable: String) -> Bool {
        url.pathExtension.lowercased() == "app"
            && !url.deletingLastPathComponent().pathComponents.contains { $0.lowercased().hasSuffix(".app") }
            && executable == url.appendingPathComponent("Contents/MacOS/minibot-computer-use").path
    }

    static func executablePath(_ pid: pid_t) -> String? {
        NativePlatform.executablePath(pid).map { URL(fileURLWithPath: $0).resolvingSymlinksInPath().path }
    }
}

struct LaunchChannel {
    static let responseLimit = 4 * ((MinibotRequest.imageLimit + 2) / 3) + 4096
    let fd: Int32

    static func socket() throws -> Self {
        let fd = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw MinibotFailure.unavailable }
        return try configure(fd)
    }

    private static func configure(_ fd: Int32) throws -> Self {
        var enabled: Int32 = 1
        guard fcntl(fd, F_SETFD, FD_CLOEXEC) == 0,
              fcntl(fd, F_SETFL, O_NONBLOCK) == 0,
              setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &enabled, socklen_t(MemoryLayout<Int32>.size)) == 0 else {
            Darwin.close(fd)
            throw MinibotFailure.unavailable
        }
        return Self(fd: fd)
    }

    static func address<T>(_ path: String, _ body: (UnsafePointer<sockaddr>, socklen_t) -> T) throws -> T {
        var address = sockaddr_un()
        let bytes = Array(path.utf8CString)
        guard bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else { throw MinibotFailure.unavailable }
        address.sun_family = sa_family_t(AF_UNIX)
        let length = MemoryLayout<sockaddr_un>.offset(of: \.sun_path)! + bytes.count
        address.sun_len = UInt8(length)
        withUnsafeMutableBytes(of: &address.sun_path) { destination in
            bytes.withUnsafeBytes { destination.copyMemory(from: $0) }
        }
        return withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { body($0, socklen_t(length)) }
        }
    }

    func accept(deadline: ContinuousClock.Instant, whileAlive: () -> Bool) throws -> Self {
        try wait(Int16(POLLIN), deadline: deadline, whileAlive: whileAlive)
        let peer = Darwin.accept(fd, nil, nil)
        guard peer >= 0 else { throw MinibotFailure.unavailable }
        return try Self.configure(peer)
    }

    func verifyPeer(_ expected: pid_t, executable: String) throws {
        var uid: uid_t = 0
        var gid: gid_t = 0
        var pid: pid_t = 0
        var size = socklen_t(MemoryLayout<pid_t>.size)
        guard expected > 1, expected != getpid(), getuid() == geteuid(),
              getpeereid(fd, &uid, &gid) == 0, uid == getuid(),
              getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, &pid, &size) == 0,
              size == MemoryLayout<pid_t>.size, pid == expected,
              LaunchBundle.executablePath(pid) == executable else { throw MinibotFailure.unavailable }
    }

    // 读完唯一一帧后，对端必须保持连接且不得再发送数据。
    var idleAndConnected: Bool {
        var byte: UInt8 = 0
        let n = recv(fd, &byte, 1, MSG_PEEK | MSG_DONTWAIT)
        return n == -1 && (errno == EAGAIN || errno == EWOULDBLOCK)
    }

    func send(_ data: Data, deadline: ContinuousClock.Instant, whileAlive: () -> Bool) throws {
        guard !data.isEmpty, data.count <= Self.responseLimit else { throw MinibotFailure.limit }
        var length = UInt32(data.count).bigEndian
        try withUnsafeBytes(of: &length) { try write($0, deadline: deadline, whileAlive: whileAlive) }
        try data.withUnsafeBytes { try write($0, deadline: deadline, whileAlive: whileAlive) }
    }

    // 请求已全部发出。此后断连或超时都不能证明操作没有发生。
    func receiveOutcome(deadline: ContinuousClock.Instant, whileAlive: () -> Bool) throws -> Data {
        do { return try receive(limit: Self.responseLimit, deadline: deadline, whileAlive: whileAlive) }
        catch { throw MinibotFailure.unknown }
    }

    func receive(limit: Int, deadline: ContinuousClock.Instant, whileAlive: () -> Bool) throws -> Data {
        let header = try read(4, deadline: deadline, whileAlive: whileAlive)
        let length = header.reduce(0) { ($0 << 8) | Int($1) }
        guard (1...limit).contains(length) else { throw MinibotFailure.limit }
        return try read(length, deadline: deadline, whileAlive: whileAlive)
    }

    private func read(_ length: Int, deadline: ContinuousClock.Instant, whileAlive: () -> Bool) throws -> Data {
        var data = Data(count: length)
        try data.withUnsafeMutableBytes { buffer in
            var offset = 0
            while offset < length {
                try wait(Int16(POLLIN), deadline: deadline, whileAlive: whileAlive)
                let n = Darwin.read(fd, buffer.baseAddress! + offset, length - offset)
                if n < 0 && (errno == EINTR || errno == EAGAIN) { continue }
                guard n > 0 else { throw MinibotFailure.unavailable }
                offset += n
            }
        }
        return data
    }

    private func write(_ buffer: UnsafeRawBufferPointer, deadline: ContinuousClock.Instant, whileAlive: () -> Bool) throws {
        var offset = 0
        while offset < buffer.count {
            try wait(Int16(POLLOUT), deadline: deadline, whileAlive: whileAlive)
            let n = Darwin.write(fd, buffer.baseAddress! + offset, buffer.count - offset)
            if n < 0 && (errno == EINTR || errno == EAGAIN) { continue }
            guard n > 0 else { throw MinibotFailure.unavailable }
            offset += n
        }
    }

    private func wait(_ events: Int16, deadline: ContinuousClock.Instant, whileAlive: () -> Bool) throws {
        while ContinuousClock.now < deadline, whileAlive() {
            var p = pollfd(fd: fd, events: events, revents: 0)
            let n = poll(&p, 1, 25)
            if n == 0 || (n < 0 && errno == EINTR) { continue }
            if n > 0, p.revents & events != 0, whileAlive(), ContinuousClock.now < deadline { return }
            break
        }
        throw MinibotFailure.unavailable
    }
}

final class LaunchEndpoint {
    let path: String
    private var listener: LaunchChannel?

    init() throws {
        var template = Array("/tmp/minibot-cu.XXXXXXXXXXXX".utf8CString)
        guard let directoryPath = template.withUnsafeMutableBufferPointer({ buffer in
            mkdtemp(buffer.baseAddress!).map { String(cString: $0) }
        }) else { throw MinibotFailure.unavailable }
        let socketPath = directoryPath + "/s"
        do {
            let listener = try LaunchChannel.socket()
            do {
                guard try LaunchChannel.address(socketPath, { bind(listener.fd, $0, $1) }) == 0,
                      chmod(socketPath, 0o600) == 0, listen(listener.fd, 1) == 0 else {
                    throw MinibotFailure.unavailable
                }
            } catch {
                close(listener.fd)
                throw error
            }
            self.listener = listener
            self.path = socketPath
        } catch {
            unlink(socketPath)
            rmdir(directoryPath)
            throw error
        }
    }

    func accept(deadline: ContinuousClock.Instant, whileAlive: () -> Bool) throws -> LaunchChannel {
        guard let listener else { throw MinibotFailure.unavailable }
        defer { discardListener() }
        return try listener.accept(deadline: deadline, whileAlive: whileAlive)
    }

    deinit { discardListener() }

    private func discardListener() {
        guard let listener else { return }
        self.listener = nil
        close(listener.fd)
        unlink(path)
        rmdir((path as NSString).deletingLastPathComponent)
    }

    static func connect(_ path: String) throws -> LaunchChannel {
        let parts = path.split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count == 4, parts[0].isEmpty, parts[1] == "tmp", parts[3] == "s",
              parts[2].hasPrefix("minibot-cu."), parts[2].dropFirst(11).utf8.count == 12,
              parts[2].dropFirst(11).utf8.allSatisfy({
                  (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0)
              }) else { throw MinibotFailure.unavailable }
        var info = stat()
        guard lstat((path as NSString).deletingLastPathComponent, &info) == 0,
              info.st_uid == getuid(), info.st_mode & 0o177777 == S_IFDIR | 0o700,
              lstat(path, &info) == 0, info.st_uid == getuid(),
              info.st_mode & 0o177777 == S_IFSOCK | 0o600 else { throw MinibotFailure.unavailable }
        let peer = try LaunchChannel.socket()
        do {
            guard try LaunchChannel.address(path, { Darwin.connect(peer.fd, $0, $1) }) == 0 else {
                throw MinibotFailure.unavailable
            }
            return peer
        } catch {
            close(peer.fd)
            throw error
        }
    }
}

@MainActor
final class LaunchApplication {
    private var waiting: CheckedContinuation<pid_t, any Error>?

    func start(_ bundle: LaunchBundle, path: String) async throws -> pid_t {
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = false
        configuration.addsToRecentItems = false
        configuration.createsNewApplicationInstance = true
        configuration.allowsRunningApplicationSubstitution = false
        configuration.promptsUserIfNeeded = false
        configuration.environment = [:]
        configuration.arguments = ["--launch-worker", path, String(getpid())]
        return try await withCheckedThrowingContinuation { continuation in
            waiting = continuation
            NSWorkspace.shared.openApplication(at: bundle.url, configuration: configuration) { app, error in
                let pid = app?.processIdentifier
                let executable = app?.executableURL?.resolvingSymlinksInPath().path
                let path = app?.bundleURL?.resolvingSymlinksInPath().path
                let verified = error == nil && executable == bundle.executable && path == bundle.url.path
                Task { @MainActor in
                    self.finish(verified ? pid : nil)
                }
            }
            Task {
                try? await Task.sleep(for: .seconds(5))
                finish(nil)
            }
        }
    }

    private func finish(_ pid: pid_t?) {
        guard let continuation = waiting else { return }
        waiting = nil
        if let pid, pid > 1, pid != getpid() { continuation.resume(returning: pid) }
        else { continuation.resume(throwing: MinibotFailure.unavailable) }
    }
}
