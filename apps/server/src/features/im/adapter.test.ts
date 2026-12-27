/** 平台边界只接受真实提及、原话题和人类消息。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  imCredentialsSchema,
  imPlatforms,
  channelKeys,
  channelGuide,
  platformName,
} from "@minibot/protocol/api";
import { parseFeishu } from "./feishu.ts";
import { parseTelegram } from "./telegram.ts";
import { acceptsFiles, answer } from "./delivery.service.ts";

test("文件目标仅列入支持原生上传的适配器", () => {
  assert.deepEqual(imPlatforms.filter(acceptsFiles), [
    "feishu",
    "telegram",
    "discord",
    "slack",
    "wecom",
    "qqbot",
    "whatsapp_cloud",
    "mattermost",
  ]);
  assert.equal(acceptsFiles("unknown"), false);
});
test("每一种渠道都能校验，不能注入程序或地址", () => {
  assert.equal(new Set(imPlatforms).size, 16);
  for (const platform of channelKeys) {
    const fields = channelGuide(platform).fields;
    if (fields) {
      const values = Object.fromEntries(Object.keys(fields).map((k) => [k, "token"]));
      assert.ok(imCredentialsSchema.safeParse({ platform, fields: values }).success);
      assert.ok(
        !imCredentialsSchema.safeParse({ platform, fields: { ...values, PATH: "/usr/bin" } })
          .success,
      );
    }
    assert.ok(!imCredentialsSchema.safeParse({ platform, fields: {} }).success);
    assert.ok(channelGuide(platform).help.length > 12);
    assert.ok(platformName(platform));
    assert.ok(imCredentialsSchema.safeParse({ platform }).success);
    assert.ok(!imCredentialsSchema.safeParse({ platform, command: "test" }).success);
  }
  assert.ok(!imCredentialsSchema.safeParse({ platform: "../local" }).success);
});
test("Telegram 消息实体使用 UTF-16 偏移，回复按机器人编号识别，保留原话题", () => {
  const me = { id: 28, is_bot: true as const, username: "demo_bot" };
  const m = {
    message_id: 7,
    from: { id: 1, is_bot: false },
    chat: { id: -2, type: "supergroup" },
    text: "👍 @Demo_Bot",
    message_thread_id: 5,
    is_topic_message: true,
  };
  assert.equal(parseTelegram(m, me), undefined);
  const msg = parseTelegram({ ...m, entities: [{ type: "mention", offset: 3, length: 9 }] }, me);
  assert.equal(msg?.thread, "5");
  assert.equal(
    parseTelegram(
      { ...m, text: "/stop@demo_bot", entities: [{ type: "bot_command", offset: 0, length: 14 }] },
      me,
    )?.text,
    "/stop",
  );
  assert.ok(!parseTelegram({ ...m, reply_to_message: { message_id: 8, from: { id: 11 } } }, me));
  assert.equal(
    parseTelegram({ ...m, reply_to_message: { message_id: 8, from: { id: 28 } } }, me)?.quote,
    "8",
  );
  assert.ok(
    !parseTelegram({ ...m, from: { id: 3, is_bot: true }, chat: { id: 3, type: "private" } }, me),
  );
});
test("飞书同名文字不能构造提及，跨应用和机器人消息被忽略", () => {
  const msg = {
    message_id: "m",
    chat_id: "c",
    thread_id: "t",
    chat_type: "group",
    message_type: "text",
    content: JSON.stringify({ text: "@_user_1 你好" }),
  };
  const data = {
    app_id: "cli_demo",
    sender: { sender_type: "user", sender_id: { open_id: "a" } },
    message: { ...msg, mentions: [{ id: { open_id: "bot" }, key: "@_user_1", name: "助手" }] },
  };
  assert.equal(parseFeishu(data, "cli_demo", "bot")?.text, "@助手 你好");
  assert.equal(parseFeishu(data, "cli_demo", "bot")?.thread, "t");
  const post = {
    ...data,
    message: {
      ...data.message,
      message_type: "post",
      content: JSON.stringify({
        content: [
          [
            { tag: "img", image_key: "pic1" },
            { tag: "img", image_key: "pic2" },
          ],
        ],
      }),
    },
  };
  assert.deepEqual(
    parseFeishu(post, "cli_demo", "bot")?.media?.map((m) => m.key),
    ["pic1", "pic2"],
  );
  assert.ok(!parseFeishu({ ...data, message: msg }, "cli_demo", "bot"));
  assert.ok(!parseFeishu(data, "other", "bot"));
  assert.ok(
    !parseFeishu({ ...data, sender: { ...data.sender, sender_type: "app" } }, "cli_demo", "bot"),
  );
});
test("最终回复排除工作步骤、工具输出和内部下载地址", () => {
  assert.equal(
    answer([
      { kind: "text", text: "先检查" },
      { kind: "tool", tool: "bash", state: "ok", id: "t", target: "pwd", output: "内部数据" },
      { kind: "text", text: "已完成" },
    ]),
    "已完成",
  );
  assert.equal(answer([{ kind: "text", text: "/api/files/private" }]), "已处理，详情见 minibot。");
});
