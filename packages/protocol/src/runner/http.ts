/**
 * 任务令牌的 HTTP 接口（runner → server）。文件不走 WebSocket，走这几个接口：交付成果、上传和取用技能、下载附件。
 * runner 不为「交付了一个文件」「要一张凭证卡片」发事件：前者由 server 在收到上传时、后者由 server 在处理 `mcp` 调用时，
 * 自己把对应的段落加进 Bot 的回复（`Part` 的 `deliverable`、`secret`）。
 *
 * 和 `/api/stream` 一样用任务令牌鉴权：请求头 `Authorization: Bearer <job.token>`，任务结束后令牌失效。
 * 失败时状态码不是 2xx，响应体是 `{ "error": "原因" }`，原因是一句给模型看的中文，runner 原样作为工具的失败结果：
 * 401 令牌无效或任务已结束；400 请求不对；404 没有这个东西；413 超过大小上限。
 *
 * 上传技能的请求体写成 zod schema（`skillBundleSchema`），server 收到时用它校验；其余的请求体和响应只写了类型，响应由 server 产生。
 */
import { z } from "zod";
import type { FilePreview } from "#common/files.ts";

/**
 * 交付一份成果（D2）：`POST`，请求体是文件的原始内容。请求头：`X-File-Name` 文件名（`encodeURIComponent` 编码，1～255 个字符）、
 * `X-Tool-Call-Id` 这次 `deliver` 工具调用的 id（server 用它把成果和那次工具调用对上；卡片加在回复末尾）、可选的 `X-Note` 一句说明（同样编码，最多 500 个字符）、
 * `Content-Type`（runner 按扩展名猜，猜不出写 `application/octet-stream`）。超过 `FILE_MAX_BYTES` 时 413。
 * 成功时响应 `DeliverResponse`。
 */
export const DELIVER_PATH = "/api/runner/deliver";

/**
 * 交付成功时的响应。`id` 是这份成果的 id；`fileId` 是存下的文件的 id，`preview` 是网页打开它的方式（不能预览的没有），
 * runner 据此告诉模型怎么把图片写进回复正文（`fileImageSrc`）。`fileId`、`preview` 是后来加的，旧版本的 server 不给，
 * runner 没收到时照旧只说交付了哪个文件。
 */
export type DeliverResponse = {
  id: string;
  name: string;
  size: number;
  fileId?: string;
  preview?: FilePreview;
};

/** 技能里单个文件的大小上限，字节。 */
export const SKILL_FILE_MAX_BYTES = 5 * 1024 * 1024;

/** 一条技能全部文件加起来的大小上限，字节。 */
export const SKILL_MAX_BYTES = 8 * 1024 * 1024;

/** 一条技能最多几个文件。 */
export const SKILL_FILES_MAX = 200;

const BUNDLE_FILE_ERROR = "files 里的每一项要有 path、executable、data";

/**
 * 一条技能的全部文件，上传和取用都用这个 JSON。`path` 是相对技能文件夹的路径，用 `/` 分隔，不能有 `..`、不能是绝对路径；
 * `executable` 是有没有执行权限（脚本要保持可执行）；`data` 是 base64 编码的内容。必须有 `SKILL.md`。
 * `folder` 只在上传时带：机器上那个文件夹的名字，server 用它检查 `name` 和文件夹同名；取用时没有。
 *
 * server 收到上传时用它校验，不通过时 400，原因是这里写的中文：不是对象（包括数组）时「请求体要是 SkillBundle 的 JSON」，
 * `files` 不是数组、`folder` 不是字符串、`files` 里某一项缺字段或类型不对时各一句。这里只管写法：路径合不合规、有没有 `SKILL.md`
 * 在安装时检查；文件数和大小的上限（413）要解码 base64 才知道，由 server 在校验之后检查。没列出的字段去掉。
 */
export const skillBundleSchema = z.object(
  {
    files: z.array(
      z.object(
        {
          path: z.string({ error: BUNDLE_FILE_ERROR }),
          executable: z.boolean({ error: BUNDLE_FILE_ERROR }),
          data: z.string({ error: BUNDLE_FILE_ERROR }),
        },
        { error: BUNDLE_FILE_ERROR },
      ),
      { error: "files 要是数组" },
    ),
    folder: z.string({ error: "folder 要是字符串" }).optional(),
  },
  { error: "请求体要是 SkillBundle 的 JSON" },
);

/** 一条技能的全部文件，见 `skillBundleSchema`。 */
export type SkillBundle = z.infer<typeof skillBundleSchema>;

/**
 * 上传一个技能文件夹（D4 的 `install` 第一步）：`POST`，请求体是 `SkillBundle`。超过 `SKILL_FILE_MAX_BYTES`、`SKILL_MAX_BYTES`、
 * `SKILL_FILES_MAX` 时 413，写明超的是哪一项。这一步只存下内容、不校验技能的规则；成功时响应 `{ "uploadId": "…" }`，
 * 再用 `skill` 的 `install` 调用（`call`）装上。上传的内容只在这次任务里有效。
 */
export const SKILL_UPLOAD_PATH = "/api/runner/skill-uploads";

/**
 * 取用一条技能（D4 的 `use`）：`GET <SKILL_PATH>/<name>`，可带查询参数 `owner=team|bot`，不带时按同名时的优先级（先它自己的）。
 * 这个 Bot 用不到这条技能时 404。成功时响应 `SkillBundle`，runner 把它写到机器上（先清空）：团队共享的写进 `skills/<name>/`，Bot 自己的写进 `bots/<botId>/skills/<name>/`，
 * 把 `SKILL.md` 的正文和这个目录的路径交给模型。
 */
export const SKILL_PATH = "/api/runner/skills";

/**
 * 下载一个附件（D7）：`GET <ATTACHMENT_PATH>/<id>`，只能下载这次任务 `job.attachments` 里的，别的 404。
 * 成功时响应体是文件的原始内容。
 */
export const ATTACHMENT_PATH = "/api/runner/attachments";
