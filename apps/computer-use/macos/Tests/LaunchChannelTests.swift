// 用本地模拟连接验证单次通道，不启动桌面操作。
import Darwin
import Foundation
import Testing
@testable import MinibotComputerUse

struct LaunchChannelTests {
    @Test func rejectsNestedBundle() {
        let root = URL(fileURLWithPath: "/tmp/Minibot.app")
        let nested = URL(fileURLWithPath: "/tmp/Host.APP/Contents/Minibot.app")
        let binary = "Contents/MacOS/minibot-computer-use"
        #expect(LaunchBundle.isStandalone(root, executable: root.appendingPathComponent(binary).path))
        #expect(!LaunchBundle.isStandalone(nested, executable: nested.appendingPathComponent(binary).path))
        #expect(!LaunchBundle.isStandalone(root, executable: "/tmp/minibot-computer-use"))
        #expect(LaunchBundle.isStandaloneInvocation(root.appendingPathComponent(binary).path))
        #expect(!LaunchBundle.isStandaloneInvocation(nested.appendingPathComponent(binary).path))
    }

    @Test func rejectsUnexpectedPeerAndDetectsDisconnect() throws {
        let endpoint = try LaunchEndpoint()
        let client = try LaunchEndpoint.connect(endpoint.path)
        let deadline = ContinuousClock.now + .seconds(1)
        let server = try endpoint.accept(deadline: deadline, whileAlive: { true })
        defer { close(server.fd) }
        defer { close(client.fd) }
        #expect(throws: MinibotFailure.unavailable) {
            try LaunchEndpoint.connect(endpoint.path)
        }
        let executable = try #require(LaunchBundle.executablePath(getpid()))
        #expect(throws: MinibotFailure.unavailable) {
            try server.verifyPeer(getppid(), executable: executable)
        }
        #expect(server.idleAndConnected)
        try client.send(Data([42]), deadline: deadline, whileAlive: { true })
        #expect(!server.idleAndConnected)
        #expect(try server.receive(limit: 1, deadline: deadline, whileAlive: { true }) == Data([42]))
        #expect(server.idleAndConnected)
        #expect(shutdown(client.fd, SHUT_WR) == 0)
        #expect(!server.idleAndConnected)
        #expect(throws: MinibotFailure.unknown) {
            try server.receiveOutcome(deadline: deadline, whileAlive: { true })
        }
    }

    @Test func verifiesKernelPeerPIDAndExecutable() throws {
        let endpoint = try LaunchEndpoint()
        let process = Process()
        let executable = "/usr/bin/nc"
        let input = Pipe()
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = ["-U", endpoint.path]
        process.standardInput = input
        try process.run()
        defer {
            if process.isRunning { process.terminate() }
            process.waitUntilExit()
        }
        let channel = try endpoint.accept(deadline: .now + .seconds(2), whileAlive: { true })
        defer { close(channel.fd) }
        try channel.verifyPeer(process.processIdentifier, executable: executable)
        #expect(throws: MinibotFailure.unavailable) {
            try channel.verifyPeer(process.processIdentifier, executable: "/bin/sh")
        }
    }

    @Test func rejectsUnsafeEndpointAndExpiredFrame() throws {
        let endpoint = try LaunchEndpoint()
        #expect(chmod(endpoint.path, 0o666) == 0)
        #expect(throws: MinibotFailure.unavailable) { try LaunchEndpoint.connect(endpoint.path) }
        #expect(chmod(endpoint.path, 0o600) == 0)
        let client = try LaunchEndpoint.connect(endpoint.path)
        defer { close(client.fd) }
        #expect(throws: MinibotFailure.unavailable) {
            try client.send(Data([42]), deadline: .now, whileAlive: { true })
        }
        #expect(throws: MinibotFailure.unavailable) {
            try client.send(Data([42]), deadline: .now + .seconds(1), whileAlive: { false })
        }
    }
}
