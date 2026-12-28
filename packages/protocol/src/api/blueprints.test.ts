/** 模板是可携带的配置，不能沿用来源团队的身份、记忆或凭证。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { blueprintSchema } from "./blueprints.ts";

const base = { version: 1, kind: "bot", name: "研究员", bots: [{ name: "研究员" }] };
test("单个 Bot 不接受群成员关系和群聊投递目标", () => {
  for (const changes of [
    { version: 2 },
    { lead: "研究员" },
    { bots: [] },
    { bots: [{ name: "甲" }, { name: "乙" }] },
    {
      bots: [
        {
          name: "甲",
          routines: [{ name: "日报", instruction: "整理进展", cron: "0 9 * * *", target: "group" }],
        },
      ],
    },
    { kind: "team", bots: [{ name: "Analyst" }, { name: "analyst" }] },
    { kind: "team", lead: "乙" },
  ])
    assert.equal(blueprintSchema.safeParse({ ...base, ...changes }).success, false);
});

test("只保留可迁移配置，移除旧标识、工作环境、记忆和 webhook 密钥", () => {
  const b = blueprintSchema.parse({
    ...base,
    bots: [
      {
        name: "研究员",
        id: "old",
        machineId: "old",
        memory: "private",
        routines: [
          { name: "报告", instruction: "整理进展", webhook: true, webhookToken: "secret" },
        ],
      },
    ],
  });
  assert.deepEqual(b.bots, [
    {
      name: "研究员",
      prompt: "",
      thinking: "high",
      skills: [],
      routines: [
        { name: "报告", instruction: "整理进展", webhook: true, enabled: true, target: "bot" },
      ],
    },
  ]);
});
