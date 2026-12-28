/** 工作区按内容标识去重，关闭当前标签后保留其他页面和来源。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { closeTab, openTab, splitWidth, type Tabs } from "./workspace.logic.ts";

const empty: Tabs = { items: [], active: undefined };

test("再次打开更新引用来源，在线版、不同留档、草稿、正式应用和文件互不覆盖", () => {
  const doc = { kind: "doc", id: "a" } as const;
  let tabs = openTab(empty, "m", doc);
  const original = tabs.active;
  tabs = openTab(tabs, "m", { ...doc, seq: 1 });
  tabs = openTab(tabs, "m", { ...doc, seq: 2 });
  tabs = openTab(tabs, "m", { kind: "app", id: "a", preview: true });
  tabs = openTab(tabs, "m", { kind: "app", id: "a", preview: false });
  tabs = openTab(tabs, "m", { kind: "file", id: "a" });
  tabs = openTab(tabs, "m2", { ...doc, seq: undefined });
  assert.equal(tabs.items.length, 6);
  assert.equal(tabs.items[0]?.source, "m2");
  assert.equal(tabs.active, original);
  assert.deepEqual(
    tabs.items.slice(1).map((item) => item.source),
    Array(5).fill("m"),
  );
});

test("同一回复的不同代码块和不同回复的相同位置分别打开，关闭选择相邻项", () => {
  const code = { kind: "code", part: 1, block: 0 } as const;
  let tabs = openTab(empty, "a", code);
  tabs = openTab(tabs, "b", code);
  tabs = openTab(tabs, "b", { ...code, block: 1 });
  tabs = openTab(tabs, "b", { ...code, part: 2 });
  tabs = openTab(tabs, "b", code);
  const keys = tabs.items.map((item) => item.key);
  assert.equal(new Set(keys).size, 4);
  assert.equal(closeTab(tabs, "absent"), tabs);
  tabs = closeTab(tabs, keys[0]!);
  assert.equal(tabs.active, keys[1]);
  tabs = closeTab(tabs, keys[1]!);
  assert.equal(tabs.active, keys[2]);
  tabs = closeTab(tabs, keys[3]!);
  assert.equal(tabs.active, keys[2]);
  assert.deepEqual(closeTab(tabs, keys[2]!), empty);
});

test("拖动和按键保留两侧可操作的最小宽度", () => {
  assert.equal(splitWidth(840, -40), 400);
  assert.equal(splitWidth(840, 130), 480);
  assert.equal(splitWidth(1200, 55), 660);
});
