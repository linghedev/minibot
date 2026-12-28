/** 将普通任务的分派关系和流水线的依赖转成同一张看板。每个实例按结束通知串行推进，独立步骤无需等待彼此完成。 */
import { randomUUID } from "node:crypto";
import {
  messageText,
  type BoardNode,
  type BoardTask,
  type Workflow,
  type ApiBody,
} from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { ChatsService } from "./chats.service.ts";
import type { RunsService } from "./runs.service.ts";
import type { LiveRuns } from "./live-runs.ts";
import {
  boardRows,
  definitions,
  instances,
  insertInstance,
  recordAttempts,
  saveDefinition,
  type Instance,
} from "./workflows.repository.ts";

type Row = Awaited<ReturnType<typeof boardRows>>[number];

function nodeOf(row: Row, live: LiveRuns): BoardNode {
  const current = live.get(row.id);
  const parts = current?.job.parts ?? row.parts ?? [];
  const state = current ? live.run(current).status : row.status;
  const waiting = parts.some(
    (p) =>
      (p.kind === "secret" && p.state === "waiting") ||
      (p.kind === "tool" && p.device?.status === "waiting"),
  );
  return {
    id: row.id,
    runId: row.id,
    botId: row.botId,
    name: row.origin?.kind === "delegated" ? row.reference?.text || "协作" : "主任务",
    dependsOn: row.origin?.kind === "delegated" ? [row.origin.parentId] : [],
    status: waiting && (state === "running" || state === "succeeded") ? "waiting" : state,
    ...(row.messageId && { messageId: row.messageId }),
    ...(row.error && { error: row.error }),
    outputs: parts.filter(
      (p): p is BoardNode["outputs"][number] =>
        p.kind === "doc" || (p.kind === "deliverable" && !p.removed),
    ),
  };
}

function status(nodes: BoardNode[]): BoardTask["status"] {
  if (nodes.some((n) => n.status === "waiting")) return "waiting";
  if (nodes.some((n) => n.status === "running" || n.status === "queued")) return "running";
  return nodes.every((n) => n.status === "succeeded") ? "succeeded" : "failed";
}

function pipeline(flow: Instance, rows: Map<string, Row>, live: LiveRuns): BoardTask {
  const nodes: BoardNode[] = [];
  const remaining = new Set(flow.definition.steps);
  while (remaining.size) {
    const before = remaining.size;
    for (const step of remaining) {
      const parents = nodes.filter((n) => step.dependsOn.includes(n.id));
      if (parents.length !== step.dependsOn.length) continue;
      remaining.delete(step);
      const attempt = flow.attempts.find((a) => a.stepId === step.id);
      const row = attempt?.runId ? rows.get(attempt.runId) : undefined;
      const blocked = parents.some(
        (n) => !["succeeded", "running", "waiting", "queued"].includes(n.status),
      );
      const state: BoardNode = row
        ? nodeOf(row, live)
        : {
            id: step.id,
            name: step.name,
            botId: step.botId,
            dependsOn: step.dependsOn,
            outputs: [],
            status: attempt ? "failed" : blocked ? "blocked" : "queued",
            ...(attempt && { error: attempt.error ?? "关联任务已删除" }),
            ...(attempt?.messageId && { messageId: attempt.messageId }),
          };
      nodes.push({ ...state, id: step.id, name: step.name, dependsOn: step.dependsOn });
    }
    if (before === remaining.size) throw new AppError("invalid", "无法解析流水线依赖");
  }
  return {
    id: flow.chatId,
    chatId: flow.chatId,
    direct: false,
    title: flow.definition.name,
    goal: flow.goal,
    createdAt: flow.createdAt.getTime(),
    nodes,
    status: status(nodes),
  };
}

/** 监听已落库的完成事件。单个实例的第一轮派发也排进同一队列，防止快速回包重复启动下游。 */
export function createWorkflows(db: Db, chats: ChatsService, runs: RunsService, live: LiveRuns) {
  async function advance(chatId: string) {
    const [flow] = await instances(db, chatId);
    if (!flow || flow.attempts.length === flow.definition.steps.length) return;
    const rows = new Map((await boardRows(db, [flow], chatId)).map((r) => [r.id, r]));
    for (const step of flow.definition.steps) {
      if (flow.attempts.some((a) => a.stepId === step.id)) continue;
      const parents = step.dependsOn.map((id) =>
        rows.get(flow.attempts.find((a) => a.stepId === id)?.runId ?? ""),
      );
      if (!parents.every((p) => p?.status === "succeeded")) continue;
      const attempt: Instance["attempts"][number] = { stepId: step.id };
      try {
        const handoff = parents
          .map(
            (p, i) =>
              "上游步骤 " +
              step.dependsOn[i] +
              " 的结果：\n" +
              messageText({ parts: p?.parts ?? [] }).slice(0, 12000),
          )
          .join("\n\n");
        const input = step.input.includes("{{goal}}")
          ? step.input.replaceAll("{{goal}}", () => flow.goal)
          : step.input + "\n目标：" + flow.goal;
        const sent = await runs.dispatch({
          chatId,
          author: { kind: "member", id: flow.memberId },
          workflowBotId: step.botId,
          sessionId: randomUUID(),
          steer: false,
          text: step.name + " · " + input,
          handoff,
        });
        const result = sent?.woken[0];
        if (result?.messageId) attempt.messageId = result.messageId;
        if (result?.runId) attempt.runId = result.runId;
        else
          attempt.error =
            result?.outcome === "no-model" ? "没有可用模型" : "未能启动任务，请检查工作环境";
      } catch (error) {
        attempt.error = error instanceof AppError ? error.message : "派发失败";
      }
      flow.attempts.push(attempt);
      await recordAttempts(db, flow);
    }
  }
  const queues = new Map<string, Promise<void>>();
  function enqueue(id: string) {
    const work = (queues.get(id) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => advance(id));
    queues.set(id, work);
    return work.finally(() => {
      if (queues.get(id) === work) queues.delete(id);
    });
  }
  runs.onEnded(({ chatId, workflow }) => {
    if (!workflow) return;
    void enqueue(chatId).catch((error) => console.error("流水线推进失败", error));
  });
  async function board(chatId?: string) {
    const flows = await instances(db, chatId);
    const rows = await boardRows(db, flows, chatId);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const tasks = flows.map((f) => pipeline(f, byId, live));
    if (chatId) return tasks;
    const used = new Set(flows.flatMap((f) => f.attempts.map((a) => a.runId)));
    const children = new Map<string, Row[]>();
    for (const r of rows)
      if (r.origin?.kind === "delegated") {
        const group = children.get(r.origin.parentId) ?? [];
        group.push(r);
        children.set(r.origin.parentId, group);
      }
    for (const r of rows) {
      if (used.has(r.id) || (r.origin?.kind === "delegated" && byId.has(r.origin.parentId)))
        continue;
      const nodes = [r, ...(children.get(r.id) ?? [])].map((row) => nodeOf(row, live));
      tasks.push({
        id: r.id,
        chatId: r.chatId,
        direct: r.chatName === null,
        title: r.chatName ?? "Bot 对话",
        goal: r.reference?.text || "对话任务",
        createdAt: r.startedAt.getTime(),
        nodes,
        status: status(nodes),
      });
    }
    return tasks.toSorted((a, b) => b.createdAt - a.createdAt);
  }
  async function get(id: string) {
    const [task] = await board(id);
    if (!task) throw new AppError("not-found", "没有这条流水线");
    return task;
  }
  return {
    board,
    get,
    list: async () => (await definitions(db)).map((d) => ({ ...d.definition, id: d.id })),
    save: (definition: Workflow) => saveDefinition(db, definition),
    async start({ definition, goal }: ApiBody<"POST /api/workflow-runs">, memberId: string) {
      const chat = await chats.create(
        { name: definition.name, memberBotIds: [...new Set(definition.steps.map((s) => s.botId))] },
        memberId,
      );
      await insertInstance(db, { chatId: chat.id, definition, goal, memberId });
      await enqueue(chat.id);
      return get(chat.id);
    },
  };
}
