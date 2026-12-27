/**
 * 握手：runner 连上后先发 `hello`，server 核对后回 `welcome`，或者用 `REJECT_CODE` 关闭连接并写明原因。协议版本号也在这里。
 *
 * 消息里没列出的字段原样留在解析结果里（`looseObject`）。
 */
import { z } from "zod";
import { piCatalogSchema } from "#common/pi.ts";
import { count, filled, looseObject } from "#common/fields.ts";

/** 协议版本。消息格式有不兼容的改动时加一，server 会拒绝版本不同的 runner。 */
export const PROTOCOL_VERSION = 7;

/** 任务离线恢复和已结束任务回执的最长保留时间，单位为毫秒。 */
export const JOB_RECOVERY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * server 拒绝 runner 时用的关闭码：加入密钥或机器凭证不对、这台机器已被移除、协议版本不同，或同一台机器有了新连接。
 * runner 收到后退出，不重连。原因写在关闭帧里，WebSocket 限制它最多 123 个字节（一个汉字占 3 个）。
 */
export const REJECT_CODE = 4001;

/**
 * 握手时被拒绝的几种原因，server 原样写进关闭帧，runner 按它们打印接下来该怎么做。
 * - `joinKey`：新机器带的加入密钥不对。
 * - `credential`：报的机器在 server 上有，但机器凭证不对。
 * - `unknown`：带着机器凭证，但 server 上没有这台机器：已经被移除，或者凭证是别的 server 发的。
 * - `taken`：新机器报的机器 id 在 server 上已经有一台机器。
 * - `notHost`：用加入密钥加入时说自己是主机。主机 runner 只能由 server 自己拉起。
 * - `workspace`：注册工作环境需要部署者的专用密钥，旧机器还需要原凭证。
 * - `hostRecovery`：新身份与已登记主机不同，需要恢复原数据目录。
 * - `removed`：连着的时候被成员在网页上移除。
 */
export const REJECT_REASON = {
  joinKey: "加入密钥不对",
  credential: "机器凭证不对",
  unknown: "server 上没有这台机器：已被移除，或者凭证不是这个 server 发的",
  taken: "这个机器 id 已经有一台机器，要用它的机器凭证连接",
  notHost: "只有 server 自己拉起的 runner 能作为主机加入",
  workspace: "工作环境未授权，请由部署者提供工作环境密钥",
  hostRecovery: "主机身份已变，请恢复原数据目录或迁移 Bot 工作环境",
  removed: "这台机器已经从 minibot 里移除，它的机器凭证已作废",
} as const;

// 握手里的短字段（机器 id、名称、系统、版本）：有内容、不超过 200 个字符，免得一条握手往库里塞进很长的内容。
// 字符数按 `length`（UTF-16 码元）算。zod 的 `.max()` 按 Unicode 码点算，emoji 这类字符只算一个，所以不用它。
const short = filled.refine((text) => text.length <= 200, "最多 200 个字符");

/**
 * runner 连上后发的第一条消息。`machineId` 在机器首次加入时由 runner 生成，改名不变；
 * `host` 表示这是 server 自己拉起的主机 runner；`running` 是当前进程里还没收到 `ack` 的任务 id。
 * `recovering` 是上个进程留在本机的任务、最后写入的序号和是否已经有 `done`。它们要等 server 确认后才能恢复。
 *
 * 已加入的机器用 `credential` 证明身份，不能同时带 `joinKey`。主机首次接入用 `joinKey`。
 * 额外工作环境通过 `workspaceKey` 注册。旧远端机器须同时带 `credential` 和 `workspaceKey` 才能授权。
 *
 * 不检查 `protocol` 是否等于 `PROTOCOL_VERSION`，由 server 检查并给出拒绝原因。
 */
export const helloSchema = looseObject({
  type: z.literal("hello"),
  protocol: count,
  joinKey: z.string().optional(),
  credential: filled.optional(),
  workspaceKey: filled.optional(),
  machineId: short,
  name: short,
  os: short,
  arch: short,
  version: short,
  host: z.boolean(),
  pi: piCatalogSchema.optional(),
  running: z.array(z.string()),
  recovering: z.array(looseObject({ jobId: short, seq: count, done: z.boolean() })).optional(),
}).refine(
  (hello) =>
    hello.credential === undefined
      ? hello.joinKey !== undefined || hello.workspaceKey !== undefined
      : hello.joinKey === undefined,
  "需要加入密钥、工作环境密钥或机器凭证；加入密钥和机器凭证不能同时提供",
);

/** runner 连上后发的第一条消息，字段的含义见 `helloSchema`。 */
export type Hello = z.infer<typeof helloSchema>;

/**
 * server 对 `hello` 的回复。`acked` 是当前进程的任务和获准恢复的任务里 server 已收到的最大 `seq`，不认识的任务是 0。
 * `recovery.resume` 中的任务会在握手后重新下发；`recovery.late` 中的任务可以只补发保存好的 `done`，由 server 核对迟到的 Bot 记忆。
 * 其余 `recovering` 中的任务应清理本机数据。
 * `credential` 只在一台新机器用加入密钥加入时有：这台机器的机器凭证，server 只存它的哈希，不会再发第二次，
 * runner 要存下来，以后每次连接都用它。
 */
export const welcomeSchema = looseObject({
  type: z.literal("welcome"),
  acked: z.record(z.string(), count),
  recovery: looseObject({ resume: z.array(short), late: z.array(short) }).optional(),
  credential: filled.optional(),
});

/** server 对 `hello` 的回复，字段的含义见 `welcomeSchema`。 */
export type Welcome = z.infer<typeof welcomeSchema>;
