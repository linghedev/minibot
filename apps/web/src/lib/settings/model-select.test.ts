import assert from "node:assert/strict";
import { test } from "node:test";
import type { Provider } from "@minibot/protocol/api";
import { DEFAULT_VALUE, modelMenu } from "./model-select.ts";

const provider = (
  id: string,
  name: string,
  connected = false,
  models: string[] = [],
): Provider => ({
  id,
  name,
  connected,
  auth: ["apiKey"],
  models,
  thinkingModels: models,
});

const list = [
  provider("anthropic", "Anthropic"),
  provider("opencode-go", "OpenCode Go", true, [
    "opencode-go/deepseek-v4.1-flash",
    "opencode-go/glm-5.4",
  ]),
  provider("deepseek", "DeepSeek", true, ["deepseek/deepseek-chat"]),
];

const menu = (options: Partial<Parameters<typeof modelMenu>[1]> = {}) =>
  modelMenu(list, {
    value: undefined,
    withDefault: false,
    defaultModel: undefined,
    query: "",
    ...options,
  });

test("只列已接入的 provider 的模型，按传入顺序分组", () => {
  assert.deepEqual(menu(), {
    extras: [],
    groups: [
      {
        providerId: "opencode-go",
        providerName: "OpenCode Go",
        models: ["opencode-go/deepseek-v4.1-flash", "opencode-go/glm-5.4"],
      },
      { providerId: "deepseek", providerName: "DeepSeek", models: ["deepseek/deepseek-chat"] },
    ],
  });
});

test("withDefault 时有默认项，值用了哨兵，没选默认模型时写说明", () => {
  assert.deepEqual(menu({ withDefault: true }), {
    extras: [{ value: DEFAULT_VALUE, label: "默认（还没有选，在「设置」里选）" }],
    groups: menu().groups,
  });
  assert.deepEqual(menu({ withDefault: true, defaultModel: "deepseek/deepseek-chat" }).extras, [
    { value: DEFAULT_VALUE, label: "默认（deepseek/deepseek-chat）" },
  ]);
});

test("当前值不在已接入的模型里时作为用不了的选项排在顶部", () => {
  assert.deepEqual(menu({ value: "opencode-go/old-model" }).extras, [
    { value: "opencode-go/old-model", label: "opencode-go/old-model（没有接入，现在用不了）" },
  ]);
  assert.equal(menu({ value: "deepseek/deepseek-chat" }).extras.length, 0);
});

test("按 provider 名称或 id 筛选时列出它的全部模型，按模型名筛选时只留匹配的模型", () => {
  assert.deepEqual(menu({ query: "opencode go" }).groups, [menu().groups[0]]);
  assert.deepEqual(menu({ query: "DEEPSEEK" }).groups, [
    {
      providerId: "opencode-go",
      providerName: "OpenCode Go",
      models: ["opencode-go/deepseek-v4.1-flash"],
    },
    menu().groups[1],
  ]);
  assert.deepEqual(menu({ query: "glm" }).groups, [
    { providerId: "opencode-go", providerName: "OpenCode Go", models: ["opencode-go/glm-5.4"] },
  ]);
  assert.deepEqual(menu({ query: "nothing" }), { extras: [], groups: [] });
});

test("筛选时默认项和用不了的选项也按文字筛选", () => {
  assert.equal(
    menu({ withDefault: true, query: "deepseek-chat", defaultModel: "deepseek/deepseek-chat" })
      .extras.length,
    1,
  );
  assert.equal(
    menu({ withDefault: true, query: "glm", defaultModel: "deepseek/deepseek-chat" }).extras.length,
    0,
  );
  assert.equal(menu({ value: "opencode-go/old-model", query: "old" }).extras.length, 1);
  assert.equal(menu({ value: "opencode-go/old-model", query: "glm" }).extras.length, 0);
});
