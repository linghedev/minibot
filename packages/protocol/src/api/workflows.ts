/** 编排接口和共享模板。步骤用本流水线内的编号引用，定义允许任意排列。 */
import { z } from "zod";
import { textField } from "./fields.ts";
import type { Part, RunStatus } from "./messages.ts";

const key = textField("步骤编号", { max: 64 });
const step = z.object({
  id: key,
  name: textField("步骤名", { max: 60 }),
  botId: textField("Bot", { max: 100 }),
  input: textField("输入模板", { max: 3000 }),
  dependsOn: z.array(key).max(20),
});

/** 依赖必须存在且无环，重复的边和编号会导致步骤无法唯一定位。 */
export const workflowSchema = z
  .object({
    name: textField("流水线名称", { max: 40 }),
    steps: z.array(step).min(1, "请添加步骤").max(20, "最多 20 步"),
  })
  .refine(({ steps }) => {
    const done = new Set<string>();
    for (const s of steps) if (new Set(s.dependsOn).size !== s.dependsOn.length) return false;
    for (let i = 0; i < steps.length; i++) {
      const next = steps.find((s) => !done.has(s.id) && s.dependsOn.every((id) => done.has(id)));
      if (!next) return false;
      done.add(next.id);
    }
    return true;
  }, "步骤编号和依赖不能重复，依赖必须存在且不能循环");

/** 输入里的 {{goal}} 在派发时替换，依赖的回复另行附上。 */
export type Workflow = z.infer<typeof workflowSchema>;
/** 每次启动都使用新的群聊和独立的步骤会话。 */
export const startWorkflowSchema = z.object({
  definition: workflowSchema,
  goal: textField("目标", { max: 1000 }),
});
/** 已绑定团队 Bot 的定义可以重复使用。 */
export type SavedWorkflow = Workflow & { id: string };
/** 只返回可公开的成果和状态，凭证和审批详情仍在对话里处理。 */
export type BoardNode = {
  id: string;
  name: string;
  botId: string;
  dependsOn: string[];
  status: RunStatus | "waiting" | "queued" | "blocked";
  error?: string;
  messageId?: string;
  runId?: string;
  outputs: Extract<Part, { kind: "deliverable" | "doc" }>[];
};
/** 一次流水线或一个带分派的主任务。 */
export type BoardTask = {
  id: string;
  chatId: string;
  direct: boolean;
  title: string;
  goal: string;
  createdAt: number;
  status: "running" | "waiting" | "succeeded" | "failed";
  nodes: BoardNode[];
};
/** 看板与流水线的成员接口。 */
export type WorkflowApi = {
  "GET /api/board": { response: BoardTask[] };
  "GET /api/workflows": { response: SavedWorkflow[] };
  "POST /api/workflows": { body: Workflow; response: SavedWorkflow };
  "POST /api/workflow-runs": { body: z.infer<typeof startWorkflowSchema>; response: BoardTask };
  "GET /api/workflow-runs/:id": { response: BoardTask };
};
