/**
 * 代码组件的单向数据契约。宿主只提供清单允许的列和输入，隔离环境只能返回有限的显示元素和事件描述。
 * 事件需要由阅读器响应用户操作后发送，组件不获得函数引用或任何宿主句柄。
 */
import { z } from "zod";
import {
  componentSchema,
  keySchema,
  scalarSchema,
  textSchema,
  type ComponentSpec,
  type Scalar,
  type Values,
} from "#schema/index";
import { project } from "#model/query";

/** 组件清单需要固定版本，不能同时包含声明和程序。 */
export function defineComponent(input: z.input<typeof componentSchema>) {
  return componentSchema.parse(input);
}

/** 模拟输入与线上输入同样按声明投影。最多传递两百条记录。 */
export function componentContext(
  spec: ComponentSpec,
  props: Values,
  rows: Values[] = [],
  state: Scalar = null,
  theme: "light" | "dark" = "light",
) {
  const context = {
    props: project(props, spec.inputs),
    rows: rows.slice(0, 200).map((row) => project(row, spec.columns)),
    state,
    theme,
  };
  if (JSON.stringify(context).length > 128000) throw new Error("组件输入超过大小限制");
  return context;
}

const resultSchema = z
  .array(
    z.strictObject({
      type: z.enum(["text", "title", "value", "bar", "button", "badge"]),
      text: textSchema.max(2000),
      tone: z.enum(["normal", "positive", "warning", "negative", "muted"]).optional(),
      percent: z.number().min(0).max(100).optional(),
      event: keySchema.optional(),
      value: scalarSchema.optional(),
    }),
  )
  .max(100);

/** 安全输出不包含 HTML、URL、CSS、脚本和可执行指令，只允许已声明事件。 */
export function componentResult(spec: ComponentSpec, value: unknown) {
  const result = resultSchema.parse(value);
  if (JSON.stringify(result).length > 64000) throw new Error("组件输出超过大小限制");
  for (const part of result)
    if (part.event && (part.type !== "button" || !spec.events.includes(part.event)))
      throw new Error("组件没有声明该事件");
  return result;
}

/** 组件返回的展示元素，由宿主转换成真正的控件。 */
export type ComponentOutput = ReturnType<typeof componentResult>;

/** 由宿主负责隔离执行、超时终止和资源回收。 */
export type ComponentDriver = (
  spec: ComponentSpec,
  context: ReturnType<typeof componentContext>,
  signal: AbortSignal,
) => Promise<unknown>;
