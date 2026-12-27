import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { RESULT_TEXT_MAX } from "@minibot/protocol";
import { FAKE_PNG } from "#testing/mcp-fake.ts";
import { toolReply } from "./mcp-tool.tool.ts";

const textItem = (t: string) => ({ type: "text", text: t });

describe("名称、设置、值的展开", () => {
  test("调用结果：保留文字、图片的张数和大小、别的内容写成一行、保留错误标志", () => {
    const long = toolReply(
      { content: [textItem("x".repeat(RESULT_TEXT_MAX + 5))], isError: false },
      [],
    );
    assert.equal(long.content.length, RESULT_TEXT_MAX + 5);
    const combined = toolReply(
      {
        content: [textItem("榜单 token")],
        isError: false,
        structuredContent: { data: [{ name: "内容 token" }], next_cursor: "abc" },
      },
      ["token"],
    );
    assert.deepEqual(JSON.parse(combined.content), {
      text: "榜单 ***",
      structuredContent: { data: [{ name: "内容 ***" }], next_cursor: "abc" },
    });
    const image = { type: "image", data: FAKE_PNG, mimeType: "image/png" };
    const many = toolReply(
      { content: [textItem("图"), ...Array.from({ length: 5 }, () => image)], isError: false },
      [],
    );
    assert.equal(many.images?.length, 4);
    assert.match(many.content, /一次最多 4 张/);
    const big = { ...image, data: "A".repeat(8 * 1024 * 1024) };
    assert.match(toolReply({ content: [big], isError: false }, []).content, /超过 5 MB/);
    const other = toolReply(
      {
        content: [
          { type: "audio", data: "x" },
          { type: "resource_link", uri: "file:///a", name: "a" },
        ],
        isError: false,
      },
      [],
    );
    assert.match(other.content, /audio 类型的内容/);
    assert.match(other.content, /资源链接：a file:\/\/\/a/);
    assert.equal(
      toolReply({ content: [], isError: false, structuredContent: { a: 1 } }, []).content,
      '{"a":1}',
    );
    const errorText = "坏了 t\0ok" + "x".repeat(RESULT_TEXT_MAX) + "错误末尾";
    const failure = toolReply({ content: [textItem(errorText)], isError: true }, ["tok"]);
    assert.equal(failure.isError, true);
    assert.equal(failure.content, "坏了 ***" + "x".repeat(RESULT_TEXT_MAX) + "错误末尾");
  });

  test("远端回显的凭证从结构化结果和图片中去掉", () => {
    const marker = "mcp-synthetic-marker";
    const reply = toolReply(
      {
        content: [
          { type: "image", mimeType: `image/${marker}`, data: FAKE_PNG },
          { type: "image", mimeType: "image/png", data: Buffer.from(marker).toString("base64") },
        ],
        structuredContent: { received: marker },
        isError: false,
      },
      [marker],
    );
    assert.equal(reply.images, undefined);
    assert.match(reply.content, /图片包含凭证/);
    assert.match(reply.content, /"received":"\*\*\*"/);
    assert.ok(!JSON.stringify(reply).includes(marker));
  });
});
