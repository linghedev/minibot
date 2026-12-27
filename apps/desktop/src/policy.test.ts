/** 桌面网络规则只依赖 URL 和来源，测试不需要 Electron 或网络。 */
import assert from "node:assert/strict";
import test from "node:test";
import { allowRequest, canNavigate, externalLink, suggestedFileName, teamFile } from "./policy.ts";

const team = "https://bot.example.com:8443";

test("团队页面、实时连接与静态资源使用同一主机和端口", () => {
  assert.ok(allowRequest(team + "/bots/a", team, "mainFrame"));
  assert.ok(allowRequest(team + "/api/session", team, "xhr"));
  assert.ok(allowRequest("wss://bot.example.com:8443/ws", team, "webSocket"));
  for (const url of [
    "ws://bot.example.com:8443/ws",
    "wss://bot.example.com/ws",
    "wss://127.0.0.1/ws",
  ])
    assert.equal(allowRequest(url, team, "webSocket"), false);
  for (const url of [
    "https://bot.example.com/",
    "https://other.example.com/a",
    "file:///tmp/x",
    "minibot-app://connect/index.html",
  ]) {
    assert.equal(allowRequest(url, team, "image"), false);
    assert.equal(canNavigate(url, team, true), false);
    assert.equal(teamFile(url, team), false);
  }
});

test("预览和导出不能使顶层页面切换到临时资源", () => {
  for (const url of ["about:blank", "about:srcdoc"]) {
    assert.ok(canNavigate(url, team, false));
    assert.equal(canNavigate(url, team, true), false);
  }
  const doc = "blob:" + team + "/8421";
  assert.ok(teamFile(doc, team));
  assert.ok(allowRequest(doc, team, "other"));
  assert.equal(canNavigate(doc, team, true), false);
  assert.equal(teamFile("blob:https://other.example.com/id", team), false);
  assert.ok(allowRequest("data:image/png;base64,", team, "image"));
  assert.equal(allowRequest("data:text/html,a", team, "mainFrame"), false);
});

test("只有内置 PDF 阅读器可以加载文件流和内部脚本，团队页面不能打开扩展页面", () => {
  const base = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/";
  const viewer = base + "index.html";
  const stream = base + "ca4c23d1-ee9c-43c0-a050-eb540b6fdc72";
  const page = { url: team + "/api/files/file?inline=1", parent: null };
  const reader = { url: viewer, parent: page };
  assert.ok(allowRequest(viewer, team, "subFrame", { url: "about:blank", parent: page }));
  assert.ok(canNavigate(stream, team, false, viewer));
  assert.equal(canNavigate(stream, team, false, page.url), false);
  assert.equal(canNavigate(base + "other.html", team, false, viewer), false);
  assert.equal(canNavigate(viewer, team, false, "https://other.example.com"), false);
  assert.equal(canNavigate(viewer, team, true, team), false);
  assert.equal(canNavigate(stream, team, true, viewer), false);
  for (const asset of [base + "main.js", "chrome://resources/js/assert.js"]) {
    assert.ok(allowRequest(asset, team, "script", reader));
    assert.equal(allowRequest(asset, team, "script", page), false);
    assert.equal(allowRequest(asset, team, "xhr", reader), false);
    assert.equal(allowRequest(asset, team, "subFrame", reader), false);
  }
  assert.ok(allowRequest(base + "index.css", team, "stylesheet", reader));
  assert.equal(allowRequest("chrome-extension://other/main.js", team, "script", reader), false);
  assert.equal(allowRequest("chrome://settings/", team, "script", reader), false);
  assert.equal(teamFile(stream, team), false);
  assert.equal(externalLink(viewer, team), undefined);
});

test("外部链接只能打开独立的 HTTPS 站点，文件名不能逃出建议目录", () => {
  assert.equal(
    externalLink("https://login.example.org/authorize?code=123", team)?.origin,
    "https://login.example.org",
  );
  for (const url of [
    team,
    "https://a@example.com/",
    "javascript:alert(1)",
    "file:///a",
    "x-test://a",
    "https://example.com/a\n",
  ])
    assert.equal(externalLink(url, team), undefined);
  assert.equal(suggestedFileName("工作记录.pdf"), "工作记录.pdf");
  assert.equal(suggestedFileName(".."), "minibot");
  assert.equal(suggestedFileName("../../\u202e:a\\b"), "_..___a_b");
});
