import assert from "node:assert/strict";
import { test } from "node:test";
import type { FileRef, Part } from "@minibot/protocol/api";
import { deliverableOfFile, inlineImageFiles, placeDeliverables } from "./deliverables.ts";

const file = (id: string, name: string): FileRef => ({
  id,
  name,
  size: 10,
  mime: "image/png",
  preview: "image",
});
const call = (id: string, state: "ok" | "error" | "running" = "ok"): Part =>
  ({ kind: "tool", id, tool: "deliver", target: "x", state }) as Part;
const card = (deliverableId: string, toolCallId: string, fileId: string): Part => ({
  kind: "deliverable",
  deliverableId,
  toolCallId,
  file: file(fileId, `${fileId}.png`),
});
const text = (value: string): Part => ({ kind: "text", text: value });

test("doc 导出与文件交付共用调用位置，其他文档操作不会隐藏卡片", () => {
  const parts: Part[] = [
    { kind: "tool", id: "draft", tool: "doc", target: "export", state: "ok" },
    { kind: "tool", id: "doc", tool: "doc", target: "export report", state: "ok" },
    { kind: "tool", id: "read", tool: "doc", target: "read report", state: "ok" },
    card("d1", "draft", "f1"),
    card("d2", "doc", "f2"),
    card("d3", "read", "f3"),
  ];
  const { byCall, placed } = placeDeliverables(parts);
  assert.deepEqual([...byCall.keys()], ["draft", "doc"]);
  assert.deepEqual([...placed], ["d1", "d2"]);
});

test("成功的 deliver 换成卡片，卡片画在调用的位置；调用失败或还没结束时卡片画在自己的位置", () => {
  const parts = [call("t1"), call("t2", "running"), card("d1", "t1", "f1"), card("d2", "t2", "f2")];
  const { byCall, placed } = placeDeliverables(parts);
  assert.deepEqual(
    byCall.get("t1")?.map((p) => (p as { deliverableId: string }).deliverableId),
    ["d1"],
  );
  assert.equal(byCall.has("t2"), false);
  assert.deepEqual([...placed], ["d1"]);
});

test("写进正文的图片不出卡片，交付它的那次调用也不显示", () => {
  const parts = [
    call("t1"),
    call("t2"),
    card("d1", "t1", "f1"),
    card("d2", "t2", "f2"),
    text("CPU 曲线：\n![CPU](/api/files/f1?inline=1)\n内存见卡片。"),
  ];
  const { byCall, placed } = placeDeliverables(parts);
  assert.deepEqual(byCall.get("t1"), []);
  assert.equal(byCall.get("t2")?.length, 1);
  assert.deepEqual([...placed].toSorted(), ["d1", "d2"]);
});

test("正文里的图片：只认单独一行、指向 server 上文件的地址", () => {
  const parts = [
    text(
      "![a](/api/files/f1?inline=1)\n![b](https://example.com/f2.png)\n看 ![c](/api/files/f3) 这张",
    ),
    text("![d](/api/files/f4)"),
    card("d5", "t5", "f5"),
  ];
  assert.deepEqual([...inlineImageFiles(parts)].toSorted(), ["f1", "f4"]);
});

test("按文件 id 找到这条回复里交付它的成果，别处的文件找不到", () => {
  const parts = [card("d1", "t1", "f1")];
  assert.equal(deliverableOfFile(parts, "f1")?.deliverableId, "d1");
  assert.equal(deliverableOfFile(parts, "f9"), undefined);
});
