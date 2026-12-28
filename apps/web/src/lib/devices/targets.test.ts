import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_TASK_DEVICES, type Device, type TaskDeviceTarget } from "@minibot/protocol/api";
import {
  deviceChoices,
  taskDeviceProblem,
  taskDevices,
  toggleDevice,
  toggleTaskAction,
} from "./targets.ts";

const personal: Device = {
  id: "abcd01",
  name: "办公 Mac",
  os: "darwin",
  online: true,
  paused: false,
  shared: false,
  owner: {
    root: "/private/secret",
    version: 1,
    capabilities: ["computer", "browser", "read"],
    enabled: ["computer", "browser", "read"],
    computerApps: ["com.apple.TextEdit"],
    browserSites: ["https://example.org"],
  },
  available: ["browser", "computer"],
};

const shared: Device = {
  id: "abcd02",
  name: personal.name,
  os: "darwin",
  online: true,
  paused: false,
  shared: true,
  available: ["read", "browser", "computer"],
};

const directChoices = (...devices: Device[]) => taskDevices(deviceChoices(devices), true);

test("只展示当前成员可请求的设备和操作，同名设备可按编号区分", () => {
  const choices = deviceChoices([personal, shared, { ...shared, id: "hidden", shared: false }]);
  assert.equal(choices.length, 2);
  assert.doesNotMatch(JSON.stringify(choices), /secret|TextEdit|example/);
  const [first, second] = taskDevices(choices, true);
  assert.match(first!.label, /abcd01/);
  assert.match(second!.label, /abcd02/);
  assert.equal(first!.reason, undefined);
  assert.deepEqual(second!.available, ["read"]);
  const group = taskDevices(choices, false);
  assert.equal(group[0]?.reason, "仅限单聊");
  assert.deepEqual(group[1]?.available, ["read"]);
  assert.equal(toggleDevice(undefined, group[0]!), undefined);
  assert.deepEqual(toggleDevice(undefined, group[1]!), [
    { deviceId: shared.id, capabilities: ["read"] },
  ]);
});

const selected: TaskDeviceTarget[] = [
  { deviceId: personal.id, capabilities: ["browser", "computer"] },
  { deviceId: shared.id, capabilities: ["read"] },
];

test("选机带入当前可用操作，修改其中一台不改变其他设备，移除最后一项不会恢复自动选择", () => {
  const [first, second] = directChoices(personal, shared);
  const one = toggleDevice(undefined, first!);
  const two = toggleDevice(one, second!);
  assert.deepEqual(two, selected);
  assert.deepEqual(toggleDevice(two, second!), one);
  assert.deepEqual(toggleDevice(one, first!), []);
  assert.deepEqual(toggleDevice([], first!), one);
  const narrow = toggleTaskAction(two!, first!, "computer");
  assert.deepEqual(narrow, [{ deviceId: personal.id, capabilities: ["browser"] }, selected[1]]);
  assert.deepEqual(toggleTaskAction(narrow, first!, "computer"), two);
  const remaining = toggleTaskAction(narrow, first!, "browser");
  assert.deepEqual(remaining, [selected[1]]);
  assert.deepEqual(toggleTaskAction(remaining, second!, "browser"), remaining);
  assert.deepEqual(toggleTaskAction(remaining, second!, "read"), []);
});

test("最多选八台，达到上限仍能调整已选设备", () => {
  const full = Array.from({ length: MAX_TASK_DEVICES }, (_, i) => ({
    ...selected[0]!,
    deviceId: String(i),
  }));
  const [extra, current] = directChoices(personal, { ...personal, id: "0" });
  assert.equal(toggleDevice(full, extra!), full);
  assert.deepEqual(toggleDevice(full, current!), full.slice(1));
  assert.deepEqual(toggleTaskAction(full, current!, "browser")[0]?.capabilities, ["computer"]);
});

test("设备策略变化时，新增能力不自动加入，已停用能力必须显式移除", () => {
  const wider = directChoices({ ...personal, available: ["browser", "computer", "disk"] }, shared);
  assert.equal(taskDeviceProblem(selected, wider, true, false), undefined);
  assert.deepEqual(selected[0]?.capabilities, ["browser", "computer"]);
  const narrower = directChoices({ ...personal, available: ["browser", "disk"] }, shared);
  assert.match(taskDeviceProblem(selected, narrower, true, false)!, /操作范围/);
  const allowed = toggleTaskAction(selected, narrower[0]!, "computer");
  assert.equal(taskDeviceProblem(allowed, narrower, true, false), undefined);
  assert.deepEqual(allowed[0]?.capabilities, ["browser"]);
  assert.deepEqual(toggleTaskAction(allowed, narrower[0]!, "computer"), allowed);
});

test("查询失败不影响普通对话，指定范围后不得丢失离线、已暂停或解绑的目标", () => {
  const connected = directChoices(personal, shared);
  assert.equal(taskDeviceProblem(undefined, undefined, false, true), undefined);
  assert.equal(taskDeviceProblem([], undefined, true, false), undefined);
  assert.equal(taskDeviceProblem([], undefined, false, false), undefined);
  assert.equal(taskDeviceProblem(selected, connected, true, false), undefined);
  assert.match(taskDeviceProblem(selected, undefined, true, false)!, /设备列表/);
  assert.match(taskDeviceProblem(selected, connected, true, true)!, /补充消息/);
  assert.match(taskDeviceProblem([], connected, true, true)!, /补充消息/);
  assert.match(taskDeviceProblem(selected, connected, false, false)!, /Bot/);
  assert.match(taskDeviceProblem(selected, directChoices(personal), true, false)!, /已不可用/);
  assert.match(
    taskDeviceProblem(
      selected,
      directChoices(personal, { ...shared, online: false }),
      true,
      false,
    )!,
    /离线/,
  );
  assert.match(
    taskDeviceProblem(selected, directChoices(personal, { ...shared, paused: true }), true, false)!,
    /已暂停/,
  );
  assert.match(
    taskDeviceProblem(
      selected,
      directChoices(personal, { ...shared, available: [] }),
      true,
      false,
    )!,
    /暂无可用操作/,
  );
});
