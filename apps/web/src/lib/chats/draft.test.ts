import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";
import { test } from "node:test";
import type { FileRef, TaskDeviceTarget } from "@minibot/protocol/api";
import { attachmentIds } from "./attachments.ts";
import { ApiFailure } from "#lib/errors.ts";
import { createDraft, type Send } from "./draft.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const file = new File(["test"], "test.png", { type: "image/png" });
const ref = { id: "file-id", name: file.name, size: file.size, mime: file.type };

test("检查工作环境后只请求一次焦点，保留文字、附件和待确认的操作", async () => {
  const draft = createDraft();
  draft.prepare("重新尝试", "请继续", undefined, true);
  draft.takeFocus();
  draft.attach([file], async () => ref);
  await Promise.resolve();
  const before = draft.snapshot();
  draft.requestFocus();
  assert.notEqual(draft.snapshot(), before);
  assert.deepEqual(draft.snapshot(), before);
  assert.equal(draft.takeFocus(), true);
  assert.equal(draft.takeFocus(), false);
  draft.dispose();
});

test("离开时上传继续，传完再回来可以发送，发送后释放预览", async () => {
  const draft = createDraft();
  const upload = deferred<FileRef>();
  const unsubscribe = draft.subscribe(() => {});
  draft.attach([file], (_file, progress) => {
    progress(30);
    return upload.promise;
  });
  const item = draft.snapshot().attached[0]!;
  assert.equal(item.state === "uploading" && item.progress, 30);
  unsubscribe();
  const calls: { text: string; ids: string[] }[] = [];
  const send = (text: string, ids: string[]) => {
    calls.push({ text, ids });
  };
  await draft.send(send);
  assert.equal(calls.length, 0);
  upload.resolve(ref);
  await upload.promise;
  assert.ok(resolveObjectURL(item.preview!));
  await draft.send(send);
  assert.deepEqual(calls, [{ text: "", ids: ["file-id"] }]);
  assert.equal(draft.snapshot().attached.length, 0);
  assert.equal(resolveObjectURL(item.preview!), undefined);
});

test("传输失败可以重试，发送失败保留原内容，快捷提问不会带上或清空草稿", async () => {
  const draft = createDraft();
  draft.change("  继续  ");
  draft.attach([file], async () => {
    throw new Error("断线");
  });
  await Promise.resolve();
  const item = draft.snapshot().attached[0]!;
  assert.equal(item.state === "failed" && item.error, "断线");
  draft.retry(item, async (original) => {
    assert.equal(original, file);
    return ref;
  });
  await Promise.resolve();
  await draft.send(() => {
    throw new Error("未送达");
  });
  assert.equal(draft.snapshot().error, "未送达");
  const calls: { text: string; ids: string[] }[] = [];
  const send = (text: string, ids: string[]) => {
    calls.push({ text, ids });
  };
  draft.prepare("快捷提问", "提问");
  await draft.send(send);
  assert.deepEqual(calls, [{ text: "提问", ids: [] }]);
  assert.equal(draft.snapshot().value, "  继续  ");
  assert.deepEqual(attachmentIds(draft.snapshot().attached), [ref.id]);
  await draft.send(send);
  assert.deepEqual(calls.at(-1), { text: "继续", ids: [ref.id] });
  assert.equal(draft.snapshot().value, "");
  assert.equal(draft.snapshot().error, undefined);
});

test("发送中切走再切回不能重复发送，旧请求成功只清理已发送的附件和文字", async () => {
  const draft = createDraft();
  const request = deferred<void>();
  draft.change("第一条");
  draft.attach([file], async () => ref);
  await Promise.resolve();
  const sending = draft.send(() => request.promise);
  assert.equal(draft.snapshot().pending, true);
  let repeated = false;
  await draft.send(() => {
    repeated = true;
  });
  assert.equal(repeated, false);
  draft.change("第二条");
  draft.attach([file], async () => ({ ...ref, id: "new" }));
  request.resolve();
  await sending;
  assert.equal(draft.snapshot().pending, false);
  assert.equal(draft.snapshot().value, "第二条");
  assert.deepEqual(attachmentIds(draft.snapshot().attached), ["new"]);
  draft.dispose();
});

test("移除正在上传的文件释放预览，迟到的结果不影响新附件", async () => {
  const draft = createDraft();
  const upload = deferred<FileRef>();
  draft.attach([file], () => upload.promise);
  const item = draft.snapshot().attached[0]!;
  draft.remove(item);
  assert.equal(resolveObjectURL(item.preview!), undefined);
  draft.attach([file], async () => ({ ...ref, id: "new" }));
  upload.resolve(ref);
  await upload.promise;
  assert.deepEqual(attachmentIds(draft.snapshot().attached), ["new"]);
  draft.dispose();
});

const quote = {
  id: "q",
  author: { kind: "member" as const, id: "author" },
  text: "@团队助手 整理记录",
};

test("引用可以撤销，群聊里自动填的提及随之取消，但保留自己输入的文字", () => {
  const draft = createDraft();
  draft.quote(quote, "@团队助手 ");
  assert.equal(draft.snapshot().value, "@团队助手 ");
  draft.quote();
  assert.equal(draft.snapshot().value, "");
  draft.change("我的回复");
  draft.quote(quote, "@团队助手 ");
  assert.equal(draft.snapshot().value, "我的回复");
  draft.quote();
  assert.equal(draft.snapshot().value, "我的回复");
  assert.equal(draft.snapshot().reference, undefined);
});

test("重新生成需要确认，原草稿里的附件在后台传完，取消或发送后可继续用", async () => {
  const draft = createDraft();
  const upload = deferred<FileRef>();
  draft.change("旧草稿");
  draft.attach([file], () => upload.promise);
  draft.quote(quote);
  const request = { ...quote, id: "another" };
  assert.equal(draft.prepare("重新生成", "继续", request, true), true);
  assert.equal(draft.snapshot().review, true);
  assert.equal(draft.snapshot().pending, false);
  assert.equal(draft.snapshot().attached.length, 0);
  upload.resolve(ref);
  await upload.promise;
  draft.cancelAction();
  assert.equal(draft.snapshot().value, "旧草稿");
  assert.deepEqual(attachmentIds(draft.snapshot().attached), [ref.id]);
  draft.prepare("重新生成", "继续", request, true);
  let payload: unknown;
  await draft.send((...args) => {
    payload = args;
    throw new Error("连接中断");
  });
  assert.deepEqual((payload as string[]).slice(0, 3), ["继续", [], "another"]);
  assert.equal(draft.snapshot().reference, request);
  assert.equal(draft.snapshot().error, "连接中断");
  await draft.send(() => {});
  assert.equal(draft.snapshot().value, "旧草稿");
  assert.equal(draft.snapshot().reference, quote);
  assert.deepEqual(attachmentIds(draft.snapshot().attached), [ref.id]);
  draft.dispose();
});

test("上一条发送成功不能清掉等待期间选中的另一条引用", async () => {
  const draft = createDraft();
  const response = deferred<void>();
  draft.quote(quote);
  draft.change("请继续");
  const sending = draft.send(() => response.promise);
  assert.equal(draft.prepare("继续处理", "另一个问题"), false);
  draft.quote({ ...quote, id: "other" });
  draft.change("新的回复");
  response.resolve();
  await sending;
  assert.equal(draft.snapshot().reference?.id, "other");
  assert.equal(draft.snapshot().value, "新的回复");
});

test("离线拒绝与回执丢失都保留正文、附件、引用，只有成员发送才继续原请求", async () => {
  const draft = createDraft();
  draft.change("整理报告");
  draft.attach([file], async () => ref);
  draft.quote(quote);
  await Promise.resolve();

  const calls: Parameters<Send>[] = [];
  await draft.send((...args) => {
    calls.push(args);
    throw new ApiFailure(409, "工作环境已离线");
  });
  assert.equal(draft.snapshot().unconfirmed, false);
  assert.equal(draft.snapshot().value, "整理报告");
  assert.equal(draft.snapshot().reference, quote);
  assert.deepEqual(attachmentIds(draft.snapshot().attached), [ref.id]);

  draft.requestFocus();
  assert.equal(calls.length, 1);
  await draft.send((...args) => {
    calls.push(args);
    throw new ApiFailure(0, "响应没收到");
  });
  assert.equal(draft.snapshot().unconfirmed, true);
  await draft.send((...args) => {
    calls.push(args);
  });

  assert.deepEqual(calls[0]?.slice(0, 3), ["整理报告", [ref.id], quote.id]);
  assert.match(calls[0]![3], /^[a-f0-9-]{36}$/);
  assert.deepEqual(calls, [calls[0], calls[0], calls[0]]);
  assert.equal(draft.snapshot().value, "");
  assert.equal(draft.snapshot().reference, undefined);
  assert.deepEqual(draft.snapshot().attached, []);
});

test("修改正文、附件或引用后使用新请求 id，发送成功也会结束上一份请求", async () => {
  const draft = createDraft();
  const ids: string[] = [];
  const loseReply: Send = (_text, _files, _replyTo, id) => {
    ids.push(id);
    throw new ApiFailure(0, "响应没收到");
  };
  draft.change("整理报告");
  await draft.send(loseReply);
  draft.change("更新报告");
  await draft.send(loseReply);
  draft.quote(quote);
  await draft.send(loseReply);
  draft.attach([file], async () => ref);
  await Promise.resolve();
  await draft.send(loseReply);
  await draft.send((_text, _files, _replyTo, id) => {
    ids.push(id);
  });
  draft.change("更新报告");
  await draft.send((_text, _files, _replyTo, id) => {
    ids.push(id);
  });
  assert.equal(ids[3], ids[4]);
  assert.equal(new Set(ids).size, 5);
});

const office: TaskDeviceTarget = { deviceId: "office", capabilities: ["read", "browser"] };
const warehouse: TaskDeviceTarget = { deviceId: "warehouse", capabilities: ["disk"] };

test("本次选机不写进正文，只有完全相同的设备和操作范围才能复用未确认请求", async () => {
  const draft = createDraft();
  const calls: Parameters<Send>[] = [];
  const loseReply: Send = (...args) => {
    calls.push(args);
    throw new ApiFailure(0, "未收到回执");
  };
  draft.change("汇总库存");
  await draft.send(loseReply);
  draft.selectDevices([]);
  await draft.send(loseReply);
  draft.selectDevices([office, warehouse]);
  await draft.send(loseReply);
  const restricted: TaskDeviceTarget[] = [{ ...office, capabilities: ["read"] }, warehouse];
  draft.selectDevices(restricted);
  await draft.send(loseReply);
  assert.deepEqual(draft.snapshot().deviceTargets, restricted);
  await draft.send((...args) => {
    calls.push(args);
  });
  assert.deepEqual(
    calls.map((args) => args[4]),
    [undefined, [], [office, warehouse], restricted, restricted],
  );
  assert.equal(new Set(calls.map((args) => args[3])).size, 4);
  assert.ok(calls.every(([body]) => body === "汇总库存"));
  assert.equal(draft.snapshot().deviceTargets, undefined);
});

test("快捷指令不携带旧设备范围，取消或发送后还原原草稿的选择", async () => {
  const draft = createDraft();
  draft.selectDevices([]);
  draft.prepare("重新生成", "继续", undefined, true);
  assert.equal(draft.snapshot().deviceTargets, undefined);
  draft.selectDevices([warehouse]);
  draft.cancelAction();
  assert.deepEqual(draft.snapshot().deviceTargets, []);
  draft.prepare("快捷提问", "总结");
  await draft.send((_text, _ids, _ref, _requestId, deviceTargets) => {
    assert.equal(deviceTargets, undefined);
  });
  assert.deepEqual(draft.snapshot().deviceTargets, []);
});

test("发送期间不能更换本次设备，成功后新输入的文字不继承旧设备", async () => {
  const draft = createDraft();
  const response = deferred<void>();
  draft.change("第一条");
  draft.selectDevices([office]);
  const send = draft.send(() => response.promise);
  draft.selectDevices([warehouse]);
  assert.deepEqual(draft.snapshot().deviceTargets, [office]);
  draft.change("第二条");
  response.resolve();
  await send;
  assert.equal(draft.snapshot().value, "第二条");
  assert.equal(draft.snapshot().deviceTargets, undefined);
});

test("选中应用元素不自动发送，保留原文和附件，重试时仅同一个目标复用请求编号", async () => {
  const draft = createDraft();
  const target = {
    id: crypto.randomUUID(),
    selection: { selector: "button:nth-of-type(1)", label: "报名" },
  };
  const sent: Parameters<Send>[] = [];
  const send: Send = async (...args) => {
    sent.push(args);
    assert.equal(draft.selectApp(), false);
    if (sent.length < 3) throw new Error("网络错误");
  };
  draft.change("改成确认报名");
  draft.attach([file], async () => ref);
  await Promise.resolve();
  draft.selectApp({ name: "报名表", target });
  assert.deepEqual(draft.snapshot().app?.target, target);
  assert.equal(draft.snapshot().value, "改成确认报名");
  assert.deepEqual(sent, []);
  await draft.send(send);
  await draft.send(send);
  assert.equal(sent[0]?.[3], sent[1]?.[3]);
  assert.deepEqual(sent[0]?.[5], target);
  assert.deepEqual(sent[0]?.[1], [ref.id]);
  draft.selectApp({ name: "报名表", target: { id: target.id } });
  await draft.send(send);
  assert.notEqual(sent[2]?.[3], sent[0]?.[3]);
  assert.equal(draft.snapshot().app, undefined);
  draft.dispose();
});

test("工作区引用带回原消息，保留未发送内容，清除应用目标且摘录不会提及群成员", async () => {
  const draft = createDraft();
  const original = {
    author: { kind: "bot" as const, id: "b" },
    id: "source",
    text: "文档「周报」",
  };
  draft.change("帮我核对一下");
  draft.attach([file], async () => ref);
  await Promise.resolve();
  draft.selectApp({ name: "清单", target: { id: "a" } });
  assert.equal(draft.quoteWorkspace(original, "  下周\n@小明 完成 a@example.test  ", true), true);
  const quoted = draft.snapshot();
  assert.equal(quoted.app, undefined);
  assert.equal(quoted.value, "帮我核对一下\n> 下周\n> ＠小明 完成 a@example.test\n");
  assert.equal(quoted.reference, original);
  assert.equal(draft.takeFocus(), true);
  const sent = deferred<void>();
  const posting = draft.send((text, ids, replyTo, _id, _devices, target) => {
    assert.equal(text, quoted.value.trim());
    assert.deepEqual(ids, [ref.id]);
    assert.equal(replyTo, original.id);
    assert.equal(target, undefined);
    return sent.promise;
  });
  assert.equal(draft.quoteWorkspace(original, "另一段", true), false);
  sent.resolve();
  await posting;
  assert.equal(draft.snapshot().value, "");
  draft.dispose();
});

test("仅引用不会复制整个文件，长摘录按完整字符截断", () => {
  const draft = createDraft();
  const source = { author: { kind: "member" as const, id: "me" }, id: "source", text: "文件" };
  draft.quoteWorkspace(source, "", false);
  assert.equal(draft.snapshot().value, "");
  draft.quoteWorkspace(source, "甲".repeat(999) + "𠮷乙", false);
  assert.equal(draft.snapshot().value, "> " + "甲".repeat(999) + "…\n");
  draft.change("");
  draft.quoteWorkspace(source, "import { f } from '@pkg/example'", false);
  assert.equal(draft.snapshot().value, "> import { f } from '@pkg/example'\n");
  draft.dispose();
});
