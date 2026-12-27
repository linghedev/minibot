import assert from "node:assert/strict";
import { test } from "node:test";
import type { Provider } from "@minibot/protocol/api";
import {
  disconnectImpact,
  filterProviders,
  groupProviders,
  modelAvailable,
  providerLogo,
  selectedProvider,
  sortProviders,
  thinkingUnsupported,
} from "./providers.ts";

const provider = (
  id: string,
  name: string,
  connected = false,
  models: string[] = [],
  thinkingModels: string[] = models,
): Provider => ({
  id,
  name,
  connected,
  auth: ["apiKey"],
  models,
  thinkingModels,
});

const list = [
  provider("anthropic", "Anthropic"),
  provider("opencode-go", "OpenCode Go", true, ["opencode-go/glm-5.4"]),
  provider("openai", "OpenAI"),
  provider("deepseek", "DeepSeek", true, ["deepseek/deepseek-flash"]),
];

test("提供方按 id 使用本地 Logo，区分产品并复用同一产品的地区版本", () => {
  assert.equal(providerLogo("opencode-go"), "/providers/opencode-go.png");
  assert.equal(providerLogo("opencode"), "/providers/opencode-zen.png");
  assert.equal(providerLogo("openai-codex"), "/providers/openai-codex.png");
  assert.equal(providerLogo("minimax-cn"), providerLogo("minimax"));
  assert.equal(providerLogo("qwen-token-plan-individual-cn"), "/providers/qwen.png");
  for (const id of ["custom", "openai-proxy", "constructor", "../openai", "https://example.org"])
    assert.equal(providerLogo(id), undefined);
});

test("sortProviders 把已接入的排在前面，其余顺序不变", () => {
  assert.deepEqual(
    sortProviders(list).map((p) => p.id),
    ["opencode-go", "deepseek", "anthropic", "openai"],
  );
});

test("filterProviders 按名称或 id 筛选，不区分大小写，忽略空格", () => {
  assert.deepEqual(
    filterProviders(list, "opencode go").map((p) => p.id),
    ["opencode-go"],
  );
  assert.deepEqual(
    filterProviders(list, "OPEN").map((p) => p.id),
    ["opencode-go", "openai"],
  );
  assert.deepEqual(
    filterProviders(list, "deepseek").map((p) => p.id),
    ["deepseek"],
  );
  assert.equal(filterProviders(list, "  ").length, 4);
  assert.equal(filterProviders(list, "bedrock").length, 0);
});

test("添加时可以按模型名找提供方，已经接入的仍然标明", () => {
  const catalog = [...list, provider("other", "Other", false, ["other/glm-5.4"])];
  const { connected, available } = groupProviders(catalog, " GLM ");
  assert.deepEqual(
    connected.map((p) => p.id),
    ["opencode-go"],
  );
  assert.deepEqual(
    available.map((p) => p.id),
    ["other"],
  );
});

test("提供方详情优先显示用户指定的，退出后回到默认模型或第一个已接入的", () => {
  const model = "deepseek/deepseek-flash";
  assert.equal(selectedProvider(list, "opencode-go", model)?.id, "opencode-go");
  assert.equal(selectedProvider(list, "openai", model)?.id, "deepseek");
  assert.equal(selectedProvider(list, null, model)?.id, "deepseek");
  assert.equal(selectedProvider(list, null, undefined)?.id, "opencode-go");
  assert.equal(selectedProvider([], null, model), undefined);
});

test("groupProviders 把筛选结果分成已接入、可接入和只能在 server 上配置三组", () => {
  const withServerOnly: Provider[] = [
    ...list,
    { ...provider("bedrock", "Amazon Bedrock"), auth: [] },
    { ...provider("google", "Google Gemini"), auth: ["apiKey"] },
  ];
  assert.deepEqual(groupProviders(withServerOnly), {
    connected: withServerOnly.filter((p) => p.connected),
    available: [withServerOnly[0], withServerOnly[2], withServerOnly[5]],
    serverOnly: [withServerOnly[4]],
  });
  assert.deepEqual(groupProviders(withServerOnly, "bedrock").serverOnly, [withServerOnly[4]]);
  assert.deepEqual(groupProviders(withServerOnly, "bedrock").available, []);
  assert.deepEqual(groupProviders(withServerOnly, "bedrock").connected, []);
});

test("modelAvailable 只认已接入的 provider 列出的模型", () => {
  assert.equal(modelAvailable(list, "opencode-go/glm-5.4"), true);
  assert.equal(modelAvailable(list, "opencode-go/nope"), false);
  const loggedOut = list.map((p) => (p.id === "deepseek" ? { ...p, connected: false } : p));
  assert.equal(modelAvailable(loggedOut, "deepseek/deepseek-flash"), false);
});

test("thinkingUnsupported 只在已接入的 provider 列出了这个模型、又不在 thinkingModels 里时为真", () => {
  const withPlain = [
    ...list,
    provider(
      "mistral",
      "Mistral",
      true,
      ["mistral/codestral", "mistral/magistral"],
      ["mistral/magistral"],
    ),
  ];
  assert.equal(thinkingUnsupported(withPlain, "mistral/codestral"), true);
  assert.equal(thinkingUnsupported(withPlain, "mistral/magistral"), false);
  assert.equal(thinkingUnsupported(withPlain, "opencode-go/glm-5.4"), false);
  // 不知道的情况不算不支持：没有模型、模型不在列表里、provider 退出了。
  assert.equal(thinkingUnsupported(withPlain, undefined), false);
  assert.equal(thinkingUnsupported(withPlain, "openai/gpt-4o"), false);
  const loggedOut = withPlain.map((p) => (p.id === "mistral" ? { ...p, connected: false } : p));
  assert.equal(thinkingUnsupported(loggedOut, "mistral/codestral"), false);
});

test("disconnectImpact：默认模型和单独选了它的模型的 Bot，按 provider 前缀判断", () => {
  const bots = [
    { id: "b1", name: "主机", model: "opencode-go/deepseek" },
    { id: "b2", name: "db-01" },
    { id: "b3", name: "备份", model: "opencode/deepseek" },
    { id: "b4", name: "nas", model: "opencode-go/old-model" },
  ];
  assert.deepEqual(disconnectImpact({ id: "opencode-go" }, "opencode-go/glm", bots), {
    defaultModel: "opencode-go/glm",
    bots: [
      { id: "b1", name: "主机" },
      { id: "b4", name: "nas" },
    ],
  });
  assert.deepEqual(disconnectImpact({ id: "opencode" }, "opencode-go/glm", bots), {
    bots: [{ id: "b3", name: "备份" }],
  });
  assert.deepEqual(disconnectImpact({ id: "anthropic" }, undefined, bots), { bots: [] });
});
