/** 验证成员正文只能从本次授权清单预载，弱匹配、歧义和写操作仍交给搜索。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { JobMcpTool } from "@minibot/protocol";
import { initialMcpTools } from "./initial-tools.ts";

function sample(connection: string, description: string, readOnly = true): JobMcpTool {
  return {
    name: `mcp__${connection}__lookup`,
    connection,
    connectionId: connection,
    tool: "lookup",
    description,
    readOnly,
    parameters: {},
  };
}
const today = sample("rooms", "查询本周园区仓库的空闲货架和库存余量。");
const past = sample("archives", "查询历史仓库的货架调整记录。");

test("仅在新消息能区分同名服务时预载，重复词、长资料和来源缺失不猜测", () => {
  const tools = [past, today];
  const query = "帮我看一下本周园区仓库有哪些空闲货架";
  assert.deepEqual(initialMcpTools(query, tools), [today.name]);
  assert.deepEqual(
    initialMcpTools(query, [...tools, sample("back", "本周园区仓库的空闲货架")]),
    [],
  );
  assert.deepEqual(initialMcpTools("仓库 仓库 仓库 货架", tools), []);
  assert.deepEqual(initialMcpTools(query.repeat(50), tools), []);
  assert.deepEqual(initialMcpTools(undefined, tools), []);
});

test("未标只读、写入和只差一个词的候选都不提前展开，显式点名按顺序去重并限于本次清单", () => {
  const write = sample("inventory", "Change delivery schedule for inventory warehouse", false);
  const query = "Change delivery schedule for inventory warehouse";
  const tools = [today, past, write, sample("other", "unrelated")];
  assert.deepEqual(initialMcpTools(query, tools), []);
  const { readOnly: _, ...unknown } = write;
  assert.deepEqual(initialMcpTools(query, [unknown]), []);
  assert.deepEqual(initialMcpTools(query, [{ ...write, readOnly: true }]), [write.name]);
  assert.deepEqual(
    initialMcpTools(query, [
      { ...write, readOnly: true },
      sample("other", "delivery schedule inventory warehouse"),
    ]),
    [],
  );
  assert.deepEqual(initialMcpTools("mcp__missing__lookup 本周园区仓库的空闲货架", tools), []);
  assert.deepEqual(
    initialMcpTools(
      [write.name, write.name, past.name, today.name, tools.at(-1)!.name].join(" "),
      tools,
    ),
    [write.name, past.name, today.name],
  );
});
