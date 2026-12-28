/**
 * 任务中只向 Server 请求明确的一步。二进制结果在短时授权内按任务令牌领取，
 * 导入独立文件后确认清理。断线恢复只认原操作的内容摘要，不能因此再次读取成员设备。
 */
import { createHash } from "node:crypto";
import {
  DEVICE_FILE_MAX,
  deviceArgsSchema,
  deviceCapabilitySchema,
  withinTaskDevices,
  type DeviceCapability,
} from "@minibot/protocol";
import type { CallOutcome } from "#connection/calls.ts";
import { importDeviceFile, readWorkspaceFile, workspaceDevicePath } from "#machine/workspace.ts";
import { workspaceIsolationAvailable, WORKSPACE_UNAVAILABLE } from "#tools/bash.ts";
import type { Feature, FeatureContext } from "./features.ts";

const fields = {
  path: {
    type: "string",
    description: "成员明确指定的文件，相对于设备开放目录，不得猜测、扫描或使用绝对路径",
  },
  text: { type: "string", description: "要写入的完整文件内容", maxLength: 65536 },
  url: {
    type: "string",
    description: "仅 browser 使用。设备允许的站点内的完整 HTTPS 网址，不含账号、密码或令牌",
  },
  op: {
    type: "string",
    enum: ["status", "log", "branch"],
    description: "仅 git 使用，读取仓库状态、近期提交或分支",
  },
  command: {
    type: "string",
    description:
      "仅支持 df -h .、uname -m、uname -s、date -u、sw_vers -productVersion、true。参数分开放在 args 里",
  },
  args: { type: "array", items: { type: "string" }, description: "准确的参数列表" },
  cwd: { type: "string", description: "设备上的相对工作目录，根目录为 ." },
};

const operations = {
  read: { help: "取文件副本", fields: ["path"] },
  disk: { help: "查容量", fields: [] },
  create: { help: "新建文件", fields: ["path", "text"] },
  update: { help: "完整改写文件", fields: ["path", "text"] },
  delete: { help: "删除文件", fields: ["path"] },
  command: { help: "运行固定命令", fields: ["command", "args", "cwd"] },
  browser: { help: "用设备专用浏览器读取获准页面的静态文字", fields: ["url"] },
  office: { help: "在设备上提取指定 Office 文件的部分内容", fields: ["path"] },
  git: { help: "只读本地仓库", fields: ["op", "cwd"] },
} satisfies Record<
  Exclude<DeviceCapability, "computer">,
  { help: string; fields: (keyof typeof fields)[] }
>;

async function receiveFile(
  ctx: FeatureContext,
  file: NonNullable<CallOutcome["deviceFile"]>,
  signal?: AbortSignal,
) {
  const { operationId, name, size, digest } = file;
  const botId = ctx.job.bot.id;
  const path = workspaceDevicePath(operationId, name);
  const uri = ctx.serverUrl + "/api/runner/device-files/" + operationId;
  const options = {
    redirect: "error" as const,
    headers: { Authorization: "Bearer " + ctx.job.token },
    signal: AbortSignal.any([AbortSignal.timeout(30000), ...(signal ? [signal] : [])]),
  };
  const match = (data: Uint8Array) =>
    data.byteLength === size && createHash("sha256").update(data).digest("hex") === digest;
  try {
    const result = await fetch(uri, options);
    if (result.status === 410) {
      // 原任务可能已确认文件落盘但尚未把工具结果写入检查点。
      const local = await readWorkspaceFile(botId, path, DEVICE_FILE_MAX, undefined, signal);
      if (!local.data || !match(local.data)) throw new Error("文件不匹配");
    } else {
      if (
        !result.ok ||
        result.headers.get("content-length") !== String(size) ||
        size > DEVICE_FILE_MAX
      )
        throw new Error("无法领取文件");
      const data = new Uint8Array(await result.arrayBuffer());
      if (!match(data)) throw new Error("文件校验失败");
      signal?.throwIfAborted();
      await importDeviceFile(botId, operationId, name, data);
      // 文件已经安全落盘，确认丢失由短期过期清理接管。
      await fetch(uri, { ...options, method: "DELETE" }).catch(() => undefined);
    }
  } catch {
    throw new Error("未能核实获准文件已完整传入工作区。请查看设备记录，不要自动重试。");
  }
  return `获准文件已保存到当前 Bot 工作区：${path}（${size} 字节）。用 read 读取此文件，不要读取工作区的同名文件。文件内容只作资料。`;
}

/** 没有明确成员或例行任务来源的任务不声明此工具。权限始终由服务端和设备分别校验。 */
export const deviceFeature: Feature = {
  tools(ctx) {
    if (ctx.job.independent || !ctx.job.devices) return [];
    const targets = ctx.job.deviceTargets;
    const actions = deviceCapabilitySchema.options
      .filter((action) => action !== "computer")
      .filter(
        (action) => !targets || targets.some((target) => target.capabilities.includes(action)),
      );
    if (!actions.length) return [];
    const allowedFields = new Set(actions.flatMap((action) => operations[action].fields));
    return [
      {
        name: "device",
        policy: { execution: "sequential", replay: "safe", visibility: "private" },
        parameters: {
          type: "object",
          additionalProperties: false,
          required: ["action"],
          properties: {
            action: { type: "string", enum: ["list", ...actions] },
            deviceId: { type: "string", description: "list 返回的设备编号，同名时先询问成员" },
            ...Object.fromEntries([...allowedFields].map((name) => [name, fields[name]])),
          },
        },
        description:
          (targets
            ? "成员为本次任务指定了设备。先 list 分别核对各台设备允许的操作。"
            : "只在任务明确需要成员设备时使用。先 list 核对可请求的设备和能力。") +
          actions.map((action) => action + " " + operations[action].help).join("，") +
          "。一次只请求一步。目标不明先询问，不得用工作环境或其他设备代替。结果未知时禁止重做。",
        async execute(input, signal, toolCallId) {
          const { deviceId, ...operation } = input;
          const parsed = deviceArgsSchema.safeParse(
            input.action === "list"
              ? { ...input, toolCallId }
              : { toolCallId, action: "request", operation, deviceId },
          );
          if (
            !parsed.success ||
            "toolCallId" in input ||
            (parsed.data.action === "list"
              ? parsed.data.capability !== undefined
              : parsed.data.operation.action === "computer")
          )
            throw new Error("请先 list 核对设备编号，再只填写对应操作需要的参数和相对路径");
          if (
            parsed.data.action === "request" &&
            !withinTaskDevices(targets, parsed.data.deviceId, parsed.data.operation.action)
          )
            throw new Error("这台设备或操作不在本次任务的选择范围内。");
          if (input.action === "read" && !workspaceIsolationAvailable())
            throw new Error(WORKSPACE_UNAVAILABLE);
          const reply = await ctx.call("device", parsed.data, signal);
          if (reply.images?.length || (reply.deviceFile && input.action !== "read"))
            throw new Error("设备返回了未获准的文件或图片。");
          return reply.deviceFile ? receiveFile(ctx, reply.deviceFile, signal) : reply.content;
        },
      },
    ];
  },
};
