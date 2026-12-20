import assert from "node:assert/strict";
import { test } from "node:test";
import { fileIdOfImageSrc, fileImageSrc } from "./files.ts";

test("正文里的图片地址：拼出来的地址能认回文件 id，不带 ?inline=1 的也认", () => {
  const id = "0b6c1f0e-8c1a-4a57-9d3e-2f1d1c9b7a10";
  assert.equal(fileImageSrc(id), `/api/files/${id}?inline=1`);
  assert.equal(fileIdOfImageSrc(fileImageSrc(id)), id);
  assert.equal(fileIdOfImageSrc(` /api/files/${id} `), id);
});

test("别的地址不算 server 上的图片：外部链接、本机路径、带别的参数、往上跳的路径", () => {
  for (const src of [
    "https://example.com/a.png",
    "//example.com/api/files/abc",
    "https://minibot.example.com/api/files/abc?inline=1",
    "~/.minibot/bots/b1/outputs/cpu.png",
    "/api/files/abc?inline=1&x=1",
    "/api/files/abc/../../api/me",
    "/api/files/",
    "javascript:alert(1)",
  ])
    assert.equal(fileIdOfImageSrc(src), undefined, src);
});
