/** 内置工具的共享记录规则。Server 按这张表生成记录，Runner 和 Web 也用它保护工具内容。 */

/** 共享记录可保存完整内容、仅保存执行概况，或仅显示私有步骤的进度。 */
export type ToolVisibility = "public" | "summary" | "private";

const VISIBILITY = {
  bash: "public",
  read: "public",
  write: "public",
  edit: "public",
  web_search: "public",
  fetch_content: "public",
  get_search_content: "public",
  read_result: "public",
  source_check: "public",
  delegate_task: "public",
  device: "private",
  routine: "public",
  deliver: "public",
  doc: "public",
  app: "summary",
  skill: "public",
  mcp: "public",
  tool_search: "public",
  session_search: "public",
  team_memory: "public",
  memory_search: "public",
  im: "public",
  office: "summary",
  browser: "private",
  computer: "private",
} as const satisfies Record<string, ToolVisibility>;

/** 在 Runner 上执行或经它转发到 Server 的内置工具名称。 */
export type BuiltinTool = keyof typeof VISIBILITY;

/** 允许写入共享执行记录的 Office 动作。文件路径、内容和转换选项只在工具内部使用。 */
export type OfficeWorkAction =
  | "capabilities"
  | "read"
  | "create"
  | "edit"
  | "convert"
  | "render"
  | "recalculate";

const OFFICE_ACTIONS: ReadonlySet<unknown> = new Set<OfficeWorkAction>([
  "capabilities",
  "read",
  "create",
  "edit",
  "convert",
  "render",
  "recalculate",
]);

/** 只接受固定动作名，供 Runner、Server 和旧记录的展示使用。 */
export function isOfficeWorkAction(value: unknown): value is OfficeWorkAction {
  return OFFICE_ACTIONS.has(value);
}

/** 内置应用工具提供的动作，工作记录只允许展示这些名称。 */
export const APP_ACTIONS = [
  "list",
  "environments",
  "create",
  "read",
  "edit",
  "preview",
  "test",
  "update",
  "history",
  "deploy",
  "invoke",
  "logs",
  "rollback",
  "delete",
] as const;
const appActions: ReadonlySet<string> = new Set(APP_ACTIONS);

/** 返回可共享的结构化概况，只保留已知动作名称。 */
export function toolSummaryArgs(name: string, args: unknown): { op: string } | undefined {
  if (name === "app" && typeof args === "object" && args !== null) {
    const action = "action" in args ? args.action : "op" in args ? args.op : undefined;
    return typeof action === "string" && appActions.has(action) ? { op: action } : undefined;
  }
  if (name !== "office" || typeof args !== "object" || args === null || !Object.hasOwn(args, "op"))
    return undefined;
  const { op } = args as { op: unknown };
  return isOfficeWorkAction(op) ? { op } : undefined;
}

/** 这两种工具共用设备授权与仅审批人可见的请求详情。 */
export function isDeviceTool(name: string): name is "device" | "computer" {
  return name === "device" || name === "computer";
}

/** 是否为协议中已登记的内置工具。连接工具和本机 Pi 扩展有单独的命名规则。 */
export function isBuiltinTool(name: string): name is BuiltinTool {
  return Object.hasOwn(VISIBILITY, name);
}

function withoutPiPrefix(name: string): string {
  return name.replace(/^(?:pi__)+/, "");
}

/**
 * 导入的设备文件放在工作区的 device 目录，直接访问它的步骤隐藏文件名与输出。
 * args 可以是原始参数或已存入工作记录的目标。缺少路径时可能是已脱敏的调用，不能重新公开结果。
 */
export function usesDeviceCopy(name: string, args: unknown): boolean {
  const tool = withoutPiPrefix(name);
  if (tool !== "read" && tool !== "edit" && tool !== "write" && tool !== "bash") return false;
  const fields = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  const target = typeof args === "string" ? args : fields[tool === "bash" ? "command" : "path"];
  if (typeof target !== "string" || !target) return true;
  return tool === "bash"
    ? /(?:^|[\s\\/='"<>])device(?:[\\/\s'"]|$)/iu.test(target)
    : /(?:^|[\\/])device(?:[\\/]|$)/iu.test(target);
}

/** 电脑操作的原始结果只能用于下一次请求。Runner 和 Server 对带扩展前缀的同名工具也执行此限制。 */
export function singleRequestToolOutput(name: string): boolean {
  return withoutPiPrefix(name) === "computer";
}

/** 返回允许进入共享记录的内容范围。给内置工具加 Pi 扩展前缀不会放宽可见性。 */
export function toolVisibility(name: string): ToolVisibility {
  const builtin = withoutPiPrefix(name);
  return isBuiltinTool(builtin) ? VISIBILITY[builtin] : "public";
}
