import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { RESULT_TEXT_MAX } from "@minibot/protocol";
import { FAKE_PNG } from "#testing/mcp-fake.ts";
import { toolReply } from "./mcp-tool.tool.ts";

const textItem = (t: string) => ({ type: "text", text: t });

describe("名称、设置、值的展开", () => {
  test("调用结果：文字截断、图片的张数和大小、别的内容写成一行、出错时抛", () => {
    const long = toolReply(
      { content: [textItem("x".repeat(RESULT_TEXT_MAX + 5))], isError: false },
      [],
    );
    assert.match(long.content, /结果太长，后面 5 个字符没有带上/);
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
    assert.throws(
      () => toolReply({ content: [textItem("坏了 tok")], isError: true }, ["tok"]),
      /^Error: 坏了 \*\*\*$/,
    );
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
