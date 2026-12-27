import assert from "node:assert/strict";
import { test } from "node:test";
import type { z } from "zod";
import { createBotBodySchema, updateBotBodySchema } from "./bots.ts";

// 解析出的值，或者第一条原因（server 只报第一条）。
function parse(schema: z.ZodType, body: unknown): unknown {
  const result = schema.safeParse(body);
  return result.success ? result.data : result.error.issues[0]?.message;
}

test("新建：名称和职责说明去掉首尾空白，没列出的字段（包括 thinking）去掉", () => {
  assert.deepEqual(
    parse(createBotBodySchema, {
      name: " 备份助手 ",
      prompt: " 管备份 ",
      thinking: "high",
      avatar: { shape: "cloud", color: 4, size: 9 },
      extra: 1,
    }),
    { name: "备份助手", prompt: "管备份", avatar: { shape: "cloud", color: 4 } },
  );
  assert.deepEqual(parse(createBotBodySchema, { name: "x", prompt: "" }), {
    name: "x",
    prompt: "",
  });
});

test("新建：报告不合格的字段与原因", () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ machineId: "", name: "x", prompt: "" }, "请指定已授权的工作环境 ID，或刷新页面后重试"],
    [{ machineId: null, name: "x", prompt: "" }, "请指定已授权的工作环境 ID，或刷新页面后重试"],
    [{ name: "  ", prompt: "" }, "请填写名称"],
    [{ name: 42, prompt: "" }, "请填写名称"],
    [{ name: "长".repeat(41), prompt: "" }, "名称不能超过 40 个字符"],
    [{ name: "a@b", prompt: "" }, "名称要写在一行里，不能有 @"],
    [{ name: "两行\n名字", prompt: "" }, "名称要写在一行里，不能有 @"],
    [{ name: "x", prompt: null }, "请填写职责说明"],
    [{ name: "x", prompt: "长".repeat(20_001) }, "职责说明不能超过 20000 个字符"],
    [{ name: "x", prompt: "", model: null }, "模型要写成 provider/id 的形式"],
    [{ name: "x", prompt: "", model: "没有斜杠" }, "模型要写成 provider/id 的形式"],
    [
      { name: "x", prompt: "", avatar: "round" },
      "头像要写成 { shape, color }：shape 是六种形状之一，color 是 1 到 6",
    ],
    [
      { name: "x", prompt: "", avatar: { shape: "star", color: 1 } },
      "头像要写成 { shape, color }：shape 是六种形状之一，color 是 1 到 6",
    ],
    [
      { name: "x", prompt: "", avatar: { shape: "round", color: 1.5 } },
      "头像要写成 { shape, color }：shape 是六种形状之一，color 是 1 到 6",
    ],
  ];
  for (const [body, error] of cases)
    assert.equal(parse(createBotBodySchema, body), error, JSON.stringify(body));
});

test("长度按 UTF-16 码元数算，和原来逐个取字段时一样", () => {
  // 一个 emoji 是两个码元：20 个正好 40，21 个超了（按码点数只有 21 个）。
  assert.deepEqual(parse(createBotBodySchema, { name: "😀".repeat(20), prompt: "" }), {
    name: "😀".repeat(20),
    prompt: "",
  });
  assert.equal(
    parse(createBotBodySchema, { name: "😀".repeat(21), prompt: "" }),
    "名称不能超过 40 个字符",
  );
});

test("几个字段都不合格时，报先检查的那个", () => {
  assert.equal(
    parse(createBotBodySchema, { machineId: 1, name: "", prompt: 2 }),
    "请指定已授权的工作环境 ID，或刷新页面后重试",
  );
  assert.equal(parse(updateBotBodySchema, { name: "", thinking: "max" }), "请填写名称");
});

test("编辑：只留写了的字段，model 可以写 null，工作环境需要指定有效的 ID", () => {
  assert.deepEqual(parse(updateBotBodySchema, {}), {});
  assert.deepEqual(parse(updateBotBodySchema, { model: null }), { model: null });
  assert.deepEqual(parse(updateBotBodySchema, { thinking: "low", avatar: "x" }), {
    thinking: "low",
  });
  // 模型正好 200 个字符可以。
  const longest = "x".repeat(198) + "/y";
  assert.deepEqual(parse(updateBotBodySchema, { model: longest }), { model: longest });
  const cases: [Record<string, unknown>, string][] = [
    [{ machineId: null }, "请指定已授权的工作环境 ID，或刷新页面后重试"],
    [{ machineId: "" }, "请指定已授权的工作环境 ID，或刷新页面后重试"],
    [{ machineId: 42 }, "请指定已授权的工作环境 ID，或刷新页面后重试"],
    [{ name: null }, "请填写名称"],
    [{ prompt: 42 }, "请填写职责说明"],
    [{ model: "x".repeat(199) + "/y" }, "模型不能超过 200 个字符"],
    [{ model: "x".repeat(201) }, "模型不能超过 200 个字符"],
    [{ thinking: "minimal" }, "思考强度只能是 off、low、medium、high 之一"],
    [{ thinking: null }, "思考强度只能是 off、low、medium、high 之一"],
  ];
  for (const [body, error] of cases)
    assert.equal(parse(updateBotBodySchema, body), error, JSON.stringify(body));
});
