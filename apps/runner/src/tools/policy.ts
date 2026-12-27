/** 工具策略与执行引擎无关。内置工具的可见性以协议为下限，单个工具声明还可以收紧它。 */
import { singleRequestToolOutput, type ToolVisibility, toolVisibility } from "@minibot/protocol";
import type { ToolDef, ToolPolicy } from "./shared.ts";

/** 工具没有声明顺序时采用并行，调用可能产生副作用时须由工具显式确认才能重放。 */
const DEFAULT_TOOL_POLICY: Readonly<ToolPolicy> = {
  execution: "parallel",
  replay: "never",
  visibility: "public",
};

/** 只有显式确认安全的工具能在中断后用同一个调用编号重新执行。 */
export function canReplayTool(policy: ToolPolicy | undefined): boolean {
  return policy?.replay === "safe";
}

function restrictVisibility(
  first: ToolVisibility,
  second: ToolVisibility | undefined,
): ToolVisibility {
  if (first === "private" || second === "private") return "private";
  if (first === "summary" || second === "summary") return "summary";
  return DEFAULT_TOOL_POLICY.visibility;
}

/** 工具可按轮次更新；本任务中已经收紧的可见性保留，避免重新投影此前的结果时公开它们。 */
export function toolPolicies() {
  const registered = new Map<string, ToolPolicy>();
  return {
    register({ name, policy = DEFAULT_TOOL_POLICY }: ToolDef) {
      const allowed = restrictVisibility(toolVisibility(name), policy.visibility);
      const single = singleRequestToolOutput(name);
      registered.set(name, {
        ...policy,
        execution: single ? "sequential" : policy.execution,
        replay: single ? "never" : policy.replay,
        visibility: restrictVisibility(allowed, registered.get(name)?.visibility),
      });
    },
    get(name: string): ToolPolicy {
      return registered.get(name) ?? { ...DEFAULT_TOOL_POLICY, visibility: toolVisibility(name) };
    },
    has: (name: string) => registered.has(name),
  };
}
