import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bot, Chat, Connection, Part } from "@minibot/protocol/api";
import {
  cardHref,
  connectionEventText,
  groupConnections,
  hidesToolLine,
  missingSecrets,
  namesLine,
  secretFilledText,
  toolArgs,
} from "./connections.ts";

const base: Connection = {
  id: "c1",
  name: "github",
  owner: { kind: "team" },
  transport: {
    url: "https://x/mcp",
    headers: { Authorization: "Bearer ${secret:T}" },
  },
  enabled: true,
  status: "waiting",
  secrets: [
    { name: "A", filled: true },
    { name: "T", filled: false },
  ],
  tools: [],
  card: { chatId: "g1", messageId: "m1" },
  updatedAt: 0,
};
const second: Connection = {
  ...base,
  id: "c2",
  name: "fs",
  owner: { kind: "bot", botId: "b1" },
  transport: { url: "https://y/mcp", headers: {} },
};

test("连接的几行文字：请求头的名称、还缺的凭证", () => {
  assert.equal(namesLine(base), "请求头：Authorization");
  assert.equal(namesLine(second), undefined);
  assert.deepEqual(missingSecrets(base), ["T"]);
});

test("按归属分组：团队共享的一组总在最前，之后每个 Bot 一组", () => {
  const bots = [{ id: "b1", name: "db-01" } as Bot];
  const other = { ...second, id: "c3", owner: { kind: "bot" as const, botId: "gone" } };
  const groups = groupConnections([second, base, other], bots);
  assert.deepEqual(
    groups.map((g) =>
      g.kind === "team" ? ["team", g.connections.length] : [g.bot?.name, g.connections.length],
    ),
    [
      ["team", 1],
      ["db-01", 1],
      [undefined, 1],
    ],
  );
  assert.deepEqual(groupConnections([], bots), [{ kind: "team", connections: [] }]);
});

test("等待凭证的卡片在哪个页面：Bot 的对话是 Bot 页，群聊是群聊页，找不到时没有", () => {
  const pathOf = {
    botMessage: (id: string, m: string) => `/bots/${id}?message=${m}`,
    chatMessage: (id: string, m: string) => `/chats/${id}?message=${m}`,
  };
  const chats: Chat[] = [
    { id: "g1", kind: "group", name: "巡检", unread: false },
    { id: "c-b1", kind: "bot", botId: "b1", unread: false },
  ];
  assert.equal(cardHref(base, chats, pathOf), "/chats/g1?message=m1#secret-c1");
  assert.equal(
    cardHref({ ...base, card: { chatId: "c-b1", messageId: "m" } }, chats, pathOf),
    "/bots/b1?message=m#secret-c1",
  );
  assert.equal(cardHref({ ...base, card: undefined }, chats, pathOf), undefined);
  assert.equal(cardHref(base, [], pathOf), undefined);
});

const tool = (over: Partial<Extract<Part, { kind: "tool" }>>): Extract<Part, { kind: "tool" }> => ({
  kind: "tool",
  id: "t",
  tool: "mcp",
  target: "add github",
  state: "ok",
  ...over,
});

test("事件行：只有 mcp 成功改动连接时有，添加时写归属", () => {
  const team = { kind: "team" } as const;
  assert.equal(
    connectionEventText(tool({ connection: { action: "add", name: "github", owner: team } })),
    "已添加连接「github」（团队共享）",
  );
  const own = { kind: "bot", botId: "b1" } as const;
  assert.equal(
    connectionEventText(
      tool({ connection: { action: "add", name: "github", owner: own } }),
      "file-server",
    ),
    "已添加连接「github」（file-server 自己的）",
  );
  assert.equal(
    connectionEventText(tool({ connection: { action: "disable", name: "github", owner: own } })),
    "已停用连接「github」",
  );
  assert.equal(connectionEventText(tool({})), undefined);
  assert.equal(hidesToolLine(tool({ target: "request_secret fake" })), true);
  assert.equal(hidesToolLine(tool({ target: "request_secret fake", state: "error" })), false);
  assert.equal(hidesToolLine(tool({})), false);
  assert.equal(
    connectionEventText(
      tool({ state: "error", connection: { action: "remove", name: "x", owner: team } }),
    ),
    undefined,
  );
});

test("填完之后那一行和连接工具参数的预览", () => {
  const part: Extract<Part, { kind: "secret-filled" }> = {
    kind: "secret-filled",
    memberId: "li",
    connectionId: "c1",
    connection: "github",
    name: "GITHUB_TOKEN",
    result: { ok: true, tools: 12 },
  };
  assert.equal(
    secretFilledText(part, "小李"),
    "小李填写了 GITHUB_TOKEN，连接 github 已连上，提供 12 个工具。",
  );
  assert.equal(
    secretFilledText({ ...part, result: { ok: false, error: "鉴权失败（HTTP 401）" } }),
    "有人填写了 GITHUB_TOKEN，连接 github 没连上：鉴权失败（HTTP 401）。",
  );
  assert.deepEqual(toolArgs(""), { short: "", full: "" });
  assert.deepEqual(toolArgs('{"q":"x"}'), { short: '{"q":"x"}', full: '{\n  "q": "x"\n}' });
  const long = `{"a":"${"x".repeat(100)}`;
  assert.equal(toolArgs(long).short.length, 81);
  assert.equal(toolArgs(long).full, long);
});
