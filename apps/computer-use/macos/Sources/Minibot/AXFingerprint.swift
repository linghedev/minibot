// 只读取目标窗口的控件元数据。AXValue、选中文字和辅助功能树均不写入响应。
import ApplicationServices
import Foundation

struct MinibotAX {
    let digest: String
    let inputs: [String]
    let elements: [String: AXUIElement]

    private struct Node: Encodable {
        let parent: Int?
        let role: String
        let subrole: String?
        let labels: [String?]
        let bounds: [Double]?
        let enabled: Bool?
        let writableText: Bool
    }

    static func read(_ root: AXUIElement, _ process: ProcessIdentity, access: AXAccess,
                     deadline: ContinuousClock.Instant) throws -> Self {
        var pending = [(element: root, parent: Optional<Int>.none, depth: 0)]
        var records: [Node] = []
        var seen = Set<AXUIElement>()
        var inputs: [String] = []
        var elements: [String: AXUIElement] = [:]
        while let (element, parent, depth) = pending.popLast() {
            try access.cancellation.check()
            guard ContinuousClock.now < deadline else { throw MinibotFailure.unavailable }
            guard records.count < 500, depth <= 32 else { throw MinibotFailure.limit }
            guard seen.insert(element).inserted else { throw MinibotFailure.denied }
            var owner: pid_t = 0
            guard AXUIElementGetPid(element, &owner) == .success, owner == process.pid,
                  let role = try access.string(element, "AXRole"), !role.isEmpty else { throw MinibotFailure.denied }
            let subrole = try access.string(element, "AXSubrole")
            let labels = try ["AXTitle", "AXDescription", "AXHelp", "AXIdentifier", "AXPlaceholderValue"].map {
                try access.string(element, $0)
            }
            guard !sensitive([role, subrole] + labels), !["AXSheet", "AXDialog", "AXSystemDialog", "AXUnknown"].contains(role),
                  parent == nil || role != "AXWindow" else { throw MinibotFailure.denied }
            guard labels.allSatisfy({ ($0?.utf16.count ?? 0) <= 2048 }) else { throw MinibotFailure.limit }
            let enabled = try access.boolean(element, "AXEnabled")
            let writable = try ordinaryRole(element, access) != nil
            let bounds = try access.bounds(element).map { [$0.x, $0.y, $0.width, $0.height] }
            let index = records.count
            records.append(Node(parent: parent, role: role, subrole: subrole, labels: labels, bounds: bounds,
                                enabled: enabled, writableText: writable))
            if writable, inputs.count < 32 {
                let id = String(index)
                inputs.append(id)
                elements[id] = element
            }
            let children = try children(of: element, remaining: 500 - records.count - pending.count, access)
            pending.append(contentsOf: children.reversed().map { ($0, index, depth + 1) })
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        var data = Data("\(process.pid):\(process.startedSeconds):\(process.startedMicroseconds)\n".utf8)
        data.append(try encoder.encode(records))
        return Self(digest: minibotDigest(data), inputs: inputs, elements: elements)
    }

    static func ordinaryRole(_ element: AXUIElement, _ access: AXAccess) throws -> String? {
        guard let role = try access.string(element, "AXRole"), ["AXTextField", "AXTextArea"].contains(role),
              try access.string(element, "AXSubrole") == nil, try access.boolean(element, "AXEnabled") == true,
              try access.writable(element, "AXValue", forDiscovery: true) == true else { return nil }
        return role
    }

    static func sensitive(_ values: [String?]) -> Bool {
        values.compactMap { $0 }.contains {
            $0.range(of: #"secure|password|passcode|login secret|one[- _]?time (?:code|password)|keychain|credential|authenticator|bitwarden|keepass|lastpass|dashlane|private key|密码|口令|验证码|钥匙串|私钥"#,
                     options: [.regularExpression, .caseInsensitive]) != nil
        }
    }

    private static func children(of element: AXUIElement, remaining: Int, _ access: AXAccess) throws -> [AXUIElement] {
        try access.cancellation.check()
        var count = 0
        let result = AXUIElementGetAttributeValueCount(element, "AXChildren" as CFString, &count)
        if result == .attributeUnsupported || result == .noValue { return [] }
        guard result == .success, count >= 0 else { throw MinibotFailure.denied }
        guard count <= remaining else { throw MinibotFailure.limit }
        guard count > 0 else { return [] }
        var raw: CFArray?
        let read = AXUIElementCopyAttributeValues(element, "AXChildren" as CFString, 0, count, &raw)
        guard read == .success, let values = raw as? [AnyObject], values.count == count else {
            throw MinibotFailure.denied
        }
        var after = 0
        guard AXUIElementGetAttributeValueCount(element, "AXChildren" as CFString, &after) == .success, after == count else {
            throw MinibotFailure.changed
        }
        return try values.map { try access.elementValue($0, "AXChildren") }
    }
}
