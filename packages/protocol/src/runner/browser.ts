/** 浏览器工具的参数给模型和 runner 共用。元素引用只在产生它的最近一次结构快照中有效。 */
import { z } from "zod";

const url = z.string().min(1).max(2048).describe("完整的 HTTP 或 HTTPS 网址");
const ref = z.string().regex(/^[a-f0-9]{16}-[1-9]\d{0,2}$/u, "请使用最新结构快照中的元素引用");
const tab = z.int().min(1).max(100_000).describe("tabs 返回的标签页编号");
const text = z.string().max(4000).describe("替换输入框内容，空字符串清空");
const direction = z.enum(["up", "down", "left", "right"]);
const pixels = z.int().min(1).max(2000).describe("滚动像素数，默认 600");
const path = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (value) =>
      !/^[~]|^[a-z]:|[\\\p{Cc}]/iu.test(value) &&
      value.split("/").every((part) => part && part !== "." && part !== ".."),
    "请提供工作区内的相对文件路径",
  )
  .describe("工作区内的相对文件路径");

/** 按操作校验字段，拒绝多余参数和未经授权的路径写法。 */
export const browserArgsSchema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("navigate"), url }),
  z.strictObject({ op: z.literal("snapshot") }),
  z.strictObject({ op: z.literal("screenshot") }),
  z.strictObject({ op: z.literal("click"), ref }),
  z.strictObject({ op: z.literal("input"), ref, text }),
  z.strictObject({ op: z.literal("scroll"), direction, pixels: pixels.optional() }),
  z.strictObject({ op: z.literal("tabs") }),
  z.strictObject({ op: z.literal("newTab"), url: url.optional() }),
  z.strictObject({ op: z.literal("switchTab"), tab }),
  z.strictObject({ op: z.literal("closeTab"), tab: tab.optional() }),
  z.strictObject({ op: z.literal("upload"), ref, path }),
  z.strictObject({ op: z.literal("download"), ref }),
  z.strictObject({ op: z.literal("close") }),
]);

/** 模型收到的工具参数使用单个 JSON 对象，具体操作需要的字段仍由 browserArgsSchema 校验。 */
export const browserToolParameters = z.toJSONSchema(
  z.strictObject({
    op: z.enum(browserArgsSchema.options.map((option) => option.shape.op.value)),
    url: url.optional(),
    ref: ref.optional(),
    tab: tab.optional(),
    text: text.optional(),
    direction: direction.optional(),
    pixels: pixels.optional(),
    path: path.optional(),
  }),
  { target: "draft-7" },
);

/** 已校验的一次浏览器调用。 */
export type BrowserArgs = z.infer<typeof browserArgsSchema>;
