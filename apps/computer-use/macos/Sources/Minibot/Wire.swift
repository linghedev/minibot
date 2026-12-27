// 单次请求的校验和响应不依赖桌面状态，测试可直接传入合成数据。
import Foundation
import CryptoKit

enum MinibotFailure: String, Error {
    case denied, unavailable, changed, limit, failed, unknown
}

struct MinibotWindow: Codable, Equatable, Sendable {
    let pid: Int32
    let identity: String
    let windowId: String
    let bounds: [Double]

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.pid == rhs.pid && lhs.identity.utf8.elementsEqual(rhs.identity.utf8)
            && lhs.windowId == rhs.windowId && lhs.bounds == rhs.bounds
    }
}

struct MinibotFrame: Codable, Equatable, Sendable {
    let digest: String
    let axDigest: String
    let mime: String
    let width: Int
    let height: Int
    let inputs: [String]
}

enum MinibotStep: Sendable {
    case observe, screenshot
    case click(Int, Int)
    case scroll(Int, Int, Int32)
    case input(String, String)
}

struct MinibotAccess: Equatable, Sendable {
    let ownerId: String
    let memberName: String
    let botName: String
    let chatName: String
    let model: String
}

enum MinibotRequest: Sendable {
    case doctor, permissions
    case perform(String, String, MinibotStep, MinibotWindow?, MinibotFrame?, MinibotAccess)

    static let byteLimit = 32 * 1024
    static let imageLimit = 2 * 1024 * 1024

    static func decode(_ data: Data) throws -> Self {
        guard data.count <= byteLimit else { throw MinibotFailure.limit }
        guard String(data: data, encoding: .utf8) != nil else { throw MinibotFailure.denied }
        let fields = try countFields(data)
        let value = try JSONDecoder().decode(JSONValue.self, from: data)
        guard fields == fieldCount(value), let root = value.object, root["v"]?.number == 1 else {
            throw MinibotFailure.denied
        }
        switch root["op"]?.string {
        case "doctor" where keys(root, ["v", "op"]): return .doctor
        case "permissions" where keys(root, ["v", "op"]): return .permissions
        case "perform" where keys(root, ["v", "op", "action", "expected", "access"]):
            return try perform(root)
        default: throw MinibotFailure.denied
        }
    }

    private static func perform(_ root: [String: JSONValue]) throws -> Self {
        guard let action = root["action"]?.object, keys(action, ["action", "appId", "window", "step"]),
              action["action"]?.string == "computer", let app = action["appId"]?.string, app.utf8.count <= 128,
              matches(app, #"^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$"#),
              let title = action["window"]?.string, printable(title, max: 256),
              let step = action["step"]?.object, let expected = root["expected"]?.object,
              Set(expected.keys).isSubset(of: ["window", "frame"]) else { throw MinibotFailure.denied }
        let window = try parseWindow(expected["window"])
        let frame = try parseFrame(expected["frame"])
        let parsed: MinibotStep
        switch step["kind"]?.string {
        case "observe" where keys(step, ["kind"]) && window == nil && frame == nil:
            parsed = .observe
        case "screenshot" where keys(step, ["kind", "windowId", "destination"]) && frame == nil:
            guard uuid(step["windowId"]), step["destination"]?.string == "model", window != nil else {
                throw MinibotFailure.denied
            }
            parsed = .screenshot
        case "click" where keys(step, ["kind", "frameId", "x", "y"]):
            let (x, y) = try point(step, window, frame)
            parsed = .click(x, y)
        case "scroll" where keys(step, ["kind", "frameId", "x", "y", "lines"]):
            let (x, y) = try point(step, window, frame)
            guard let lines = integer(step["lines"], -10...10), lines != 0 else { throw MinibotFailure.denied }
            parsed = .scroll(x, y, Int32(lines))
        case "input" where keys(step, ["kind", "frameId", "elementId", "text"]):
            guard uuid(step["frameId"]), window != nil, let id = step["elementId"]?.string,
                  frame?.inputs.contains(id) == true, let text = step["text"]?.string,
                  printable(text, max: 2000) else { throw MinibotFailure.denied }
            parsed = .input(id, text)
        default: throw MinibotFailure.denied
        }
        return .perform(app, title, parsed, window, frame, try parseAccess(root["access"]))
    }

    private static func parseAccess(_ value: JSONValue?) throws -> MinibotAccess {
        guard let fields = value?.object, keys(fields, ["ownerId", "memberId", "memberName", "botName", "chatName", "model"]),
              let owner = fields["ownerId"]?.string, printable(owner, max: 200),
              let member = fields["memberId"]?.string, owner.utf8.elementsEqual(member.utf8),
              let name = fields["memberName"]?.string, printable(name, max: 96),
              let bot = fields["botName"]?.string, printable(bot, max: 200),
              let chat = fields["chatName"]?.string, printable(chat, max: 200),
              let model = fields["model"]?.string, printable(model, max: 200) else { throw MinibotFailure.denied }
        return MinibotAccess(ownerId: owner, memberName: name, botName: bot, chatName: chat, model: model)
    }

    private static func parseWindow(_ value: JSONValue?) throws -> MinibotWindow? {
        guard let value else { return nil }
        guard let fields = value.object, keys(fields, ["pid", "identity", "windowId", "bounds"]),
              let pid = integer(fields["pid"], 1...Int(Int32.max)), let identity = fields["identity"]?.string,
              identity.hasPrefix("/"), printable(identity, max: 2048), let id = fields["windowId"]?.string,
              let parsed = UInt32(id), parsed != 0, String(parsed) == id,
              case .array(let values)? = fields["bounds"], values.count == 4 else { throw MinibotFailure.denied }
        let bounds = values.compactMap(\.number)
        guard validBounds(bounds) else { throw MinibotFailure.denied }
        return MinibotWindow(pid: Int32(pid), identity: identity, windowId: id, bounds: bounds)
    }

    static func validBounds(_ bounds: [Double]) -> Bool {
        bounds.count == 4 && bounds.allSatisfy { $0.isFinite && abs($0) <= 32768 }
            && bounds[2] >= 1 && bounds[3] >= 1 && bounds[2] <= 16384 && bounds[3] <= 16384
    }

    private static func parseFrame(_ value: JSONValue?) throws -> MinibotFrame? {
        guard let value else { return nil }
        guard let fields = value.object, keys(fields, ["digest", "axDigest", "mime", "width", "height", "inputs"]),
              let digest = fields["digest"]?.string, let ax = fields["axDigest"]?.string,
              matches(digest, #"^[a-f0-9]{64}$"#), matches(ax, #"^[a-f0-9]{64}$"#),
              let mime = fields["mime"]?.string, ["image/png", "image/jpeg"].contains(mime),
              let width = integer(fields["width"], 1...16384), let height = integer(fields["height"], 1...16384),
              case .array(let items)? = fields["inputs"], items.count <= 32 else { throw MinibotFailure.denied }
        let ids = items.compactMap(\.string)
        guard ids.count == items.count, Set(ids).count == ids.count,
              ids.allSatisfy({ matches($0, #"^[0-9]{1,8}$"#) }) else { throw MinibotFailure.denied }
        return MinibotFrame(digest: digest, axDigest: ax, mime: mime, width: width, height: height, inputs: ids)
    }

    private static func point(_ step: [String: JSONValue], _ window: MinibotWindow?, _ frame: MinibotFrame?) throws -> (Int, Int) {
        guard uuid(step["frameId"]), window != nil, let frame, let x = integer(step["x"], 0..<frame.width),
              let y = integer(step["y"], 0..<frame.height) else { throw MinibotFailure.denied }
        return (x, y)
    }

    private static func integer<R: RangeExpression>(_ value: JSONValue?, _ range: R) -> Int? where R.Bound == Int {
        guard let number = value?.number, let integer = Int(exactly: number), range.contains(integer) else { return nil }
        return integer
    }

    private static func uuid(_ value: JSONValue?) -> Bool {
        guard let text = value?.string else { return false }
        return matches(text, #"^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[1-8][a-fA-F0-9]{3}-[89aAbB][a-fA-F0-9]{3}-[a-fA-F0-9]{12}$"#)
            || text == "00000000-0000-0000-0000-000000000000" || text.lowercased() == "ffffffff-ffff-ffff-ffff-ffffffffffff"
    }

    static func printable(_ value: String, max: Int) -> Bool {
        !value.isEmpty && value.utf16.count <= max && !value.unicodeScalars.contains {
            switch $0.properties.generalCategory {
            case .control, .format, .lineSeparator, .paragraphSeparator: return true
            default: return false
            }
        }
    }

    private static func matches(_ text: String, _ pattern: String) -> Bool {
        text.range(of: pattern, options: .regularExpression) == text.startIndex..<text.endIndex
    }

    private static func keys(_ fields: [String: JSONValue], _ expected: Set<String>) -> Bool {
        Set(fields.keys) == expected
    }

    // Foundation 会合并重复字段。解码前数冒号，解码后数对象字段，两者必须相等。
    private static func countFields(_ data: Data) throws -> Int {
        var quoted = false
        var escaped = false
        var depth = 0
        var fields = 0
        for byte in data {
            if quoted {
                if escaped { escaped = false }
                else if byte == 92 { escaped = true }
                else if byte == 34 { quoted = false }
                continue
            }
            switch byte {
            case 34: quoted = true
            case 123, 91:
                depth += 1
                guard depth <= 8 else { throw MinibotFailure.limit }
            case 125, 93: depth -= 1
            case 58: fields += 1
            default: break
            }
        }
        return fields
    }

    private static func fieldCount(_ value: JSONValue) -> Int {
        switch value {
        case .object(let object): return object.count + object.values.reduce(0) { $0 + fieldCount($1) }
        case .array(let array): return array.reduce(0) { $0 + fieldCount($1) }
        default: return 0
        }
    }
}

func minibotDigest(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}
