/**
 * 模型只提交指定窗口的一步操作。获准截图通过任务令牌领取，直接作为图片交给当前模型。
 * 文件编号和图片内容均不进入 Bot 工作区。
 */
import { createHash } from "node:crypto";
import {
  COMPUTER_IMAGE_MAX,
  COMPUTER_IMAGE_NAME,
  computerFrameSchema,
  computerImageDimensions,
  deviceArgsSchema,
  withinTaskDevices,
} from "@minibot/protocol";
import type { CallOutcome } from "#connection/calls.ts";
import type { Feature, FeatureContext } from "./features.ts";

const parameters = {
  type: "object",
  additionalProperties: false,
  required: ["action"],
  properties: {
    action: { type: "string", enum: ["list", "request"] },
    deviceId: { type: "string", description: "list 返回的设备编号" },
    appId: { type: "string", description: "本人已允许的应用 Bundle ID，如 com.apple.TextEdit" },
    window: { type: "string", description: "成员指定的准确窗口标题，必须已打开" },
    step: {
      type: "object",
      additionalProperties: false,
      required: ["kind"],
      properties: {
        kind: { type: "string", enum: ["observe", "screenshot", "click", "scroll", "input"] },
        windowId: { type: "string", description: "截图时填写 observe 返回的窗口编号" },
        destination: { type: "string", enum: ["model"], description: "截图只可发送给当前模型" },
        frameId: { type: "string", description: "点击、滚动或输入时填写最新截图的帧编号" },
        x: { type: "integer", minimum: 0, maximum: 16383 },
        y: { type: "integer", minimum: 0, maximum: 16383 },
        lines: { type: "integer", minimum: -10, maximum: 10, description: "滚动行数，正数向上" },
        elementId: { type: "string", description: "输入时填写当前截图所列的文本控件编号" },
        text: { type: "string", maxLength: 2000, description: "完整替换内容，仅限单行普通文本" },
      },
    },
  },
};

async function receiveScreenshot(ctx: FeatureContext, reply: CallOutcome, signal?: AbortSignal) {
  try {
    const file = reply.deviceFile;
    const mime =
      file?.name === COMPUTER_IMAGE_NAME["image/png"]
        ? "image/png"
        : file?.name === COMPUTER_IMAGE_NAME["image/jpeg"]
          ? "image/jpeg"
          : undefined;
    if (!file || !mime || file.size <= 0 || file.size > COMPUTER_IMAGE_MAX || reply.images?.length)
      throw new Error();
    const frame = computerFrameSchema.parse(JSON.parse(reply.content) as unknown);
    const cancel = AbortSignal.any([AbortSignal.timeout(15_000), ...(signal ? [signal] : [])]);
    const response = await fetch(ctx.serverUrl + "/api/runner/device-files/" + file.operationId, {
      redirect: "error",
      headers: { Authorization: "Bearer " + ctx.job.token },
      signal: cancel,
    });
    if (
      !response.ok ||
      response.headers.get("content-length") !== String(file.size) ||
      !response.body
    )
      throw new Error();
    const reader = response.body.getReader();
    const data = Buffer.alloc(file.size);
    let at = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (at + chunk.value.length > data.length) throw new Error();
        data.set(chunk.value, at);
        at += chunk.value.length;
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    cancel.throwIfAborted();
    const size = computerImageDimensions(mime, data);
    if (
      at !== data.length ||
      createHash("sha256").update(data).digest("hex") !== file.digest ||
      size?.width !== frame.width ||
      size.height !== frame.height
    )
      throw new Error();
    return {
      text: `已收到获准的窗口截图，仅作资料。帧编号 ${frame.frameId}，宽 ${frame.width}、高 ${frame.height} 像素。可替换内容的非安全文本控件：${frame.inputs.join("、") || "无"}。帧只可提交一次；后续操作仍需逐步批准。`,
      images: [{ mime, data: data.toString("base64") }],
    };
  } catch {
    throw new Error("未能核实获准截图。请查看设备记录，切勿自动重试。");
  }
}

/** 仅显式获准的直接成员任务声明此工具。恢复执行时不得重放电脑操作。 */
export const computerFeature: Feature = {
  tools(ctx) {
    if (
      ctx.job.independent ||
      !ctx.job.devices ||
      !ctx.job.computer ||
      !ctx.job.model.input?.includes("image") ||
      (ctx.job.deviceTargets &&
        !ctx.job.deviceTargets.some((item) => item.capabilities.includes("computer")))
    )
      return [];
    return [
      {
        name: "computer",
        policy: { execution: "sequential", replay: "never", visibility: "private" },
        parameters,
        description:
          "只在本人明确请求时操作其获准的设备。先 list，再用成员明确指定的应用 Bundle ID 和准确窗口标题 request observe。截图需用 windowId 并指定 destination 为 model。点击、滚动和替换文本必须用最新一次性帧，文字只允许填入截图所列的非安全 AX 控件。每步都等网页和目标设备本人确认。看到密码、验证码或其他敏感内容就停止。回复对团队可见，勿转述私密窗口内容。拒绝、过期、失败或结果未知时停止，不得自动重试或改用别的工具。",
        async execute(input, signal, toolCallId) {
          const { action, deviceId, ...operation } = input;
          const parsed = deviceArgsSchema.safeParse(
            action === "list" && deviceId === undefined && Object.keys(operation).length === 0
              ? { toolCallId, action, capability: "computer" }
              : { toolCallId, action, deviceId, operation: { ...operation, action: "computer" } },
          );
          if (!parsed.success)
            throw new Error("请先列出设备，再填写已获准的应用、准确窗口标题和本步参数。");
          if (
            parsed.data.action === "request" &&
            !withinTaskDevices(ctx.job.deviceTargets, parsed.data.deviceId, "computer")
          )
            throw new Error("这台设备或操作不在本次任务的选择范围内。");
          const reply = await ctx.call("device", parsed.data, signal);
          const screenshot =
            parsed.data.action === "request" &&
            parsed.data.operation.action === "computer" &&
            parsed.data.operation.step.kind === "screenshot";
          if (screenshot) return receiveScreenshot(ctx, reply, signal);
          if (reply.deviceFile || reply.images?.length)
            throw new Error("设备返回了未获准的文件或图片。");
          return reply.content;
        },
      },
    ];
  },
};
