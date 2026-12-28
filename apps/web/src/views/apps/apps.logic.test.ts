import { test } from "node:test";
import assert from "node:assert/strict";
import type { HostedApp } from "@minibot/protocol/api";
import { backendName, filterApps, launchUrl, versionAction } from "./apps.logic.ts";

const app: HostedApp = {
  id: "i",
  name: "团队资产",
  description: "借用登记",
  backend: "local",
  slug: "assets",
  canManage: true,
  enabled: true,
  access: "team",
  memberIds: [],
  permissions: { bots: [], ai: false, notify: false, origins: [] },
  versions: [],
  logs: [],
  activeVersion: 3,
  previewVersion: 5,
  createdAt: 1,
  updatedAt: 1,
};

test("管理者只能发布当前草稿，回退目标必须已经发布且不是当前版本", () => {
  assert.equal(versionAction(app, { version: 5 }), "publish");
  assert.equal(versionAction(app, { version: 4 }), undefined);
  assert.equal(versionAction(app, { version: 3, publishedAt: 2 }), undefined);
  assert.equal(versionAction(app, { version: 2, publishedAt: 1 }), "rollback");
  assert.equal(versionAction({ ...app, canManage: false }, { version: 5 }), undefined);
  assert.equal(
    versionAction({ ...app, canManage: false }, { version: 2, publishedAt: 1 }),
    undefined,
  );
});

test("筛选管理权限和中英文内容时不丢失排序；未知环境保留原标识", () => {
  assert.equal(backendName(undefined, "local"), "本地运行");
  assert.equal(backendName(undefined, "cloudflare"), "Cloudflare");
  const second = {
    ...app,
    id: "j",
    name: "清单",
    description: "代办",
    slug: "tasks",
    canManage: false,
  };
  const list = [second, app];
  assert.deepEqual(filterApps(list, "  ", false), list);
  assert.deepEqual(filterApps(list, "  AsSeTs ", false), [app]);
  assert.deepEqual(filterApps(list, "清单", true), []);
  assert.deepEqual(filterApps(list, "借用", true), [app]);
  assert.equal(
    backendName(
      { defaultBackend: "local", backends: [{ id: "local", name: "本地", available: true }] },
      "custom",
    ),
    "custom",
  );
});

test("应用地址可指向站内路径或配置的域名，拒绝脚本、隐式跨站和带凭证的链接", () => {
  const site = "https://bot.example.com";
  assert.equal(launchUrl("/run/app", site), site + "/run/app");
  assert.equal(launchUrl("https://a.example.org/", site), "https://a.example.org/");
  for (const value of [
    undefined,
    "//external.example.org",
    "/\\external.example.org",
    "javascript:alert(1)",
    "https://a:b@example.org/",
  ])
    assert.equal(launchUrl(value, site), undefined);
});
