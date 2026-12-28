/**
 * Bot 工具在 server 这边的处理函数，一种一行：runner 发 `call` 时，hub 按 `tool` 查这张表（`HubOptions.calls`）。
 * `app.ts` 的装配用这里的 `callHandlers` 建表交给 hub（`main.ts` 和测试都经它），所以加一种工具只改这一处。
 * 处理函数本身在各功能的 `*.tool.ts` 里：拿到 hub 校验过的参数，调本功能的 service，把结果写成给模型看的文字。
 *
 * hub 要先建好，`runs`、`routines` 这些模块才能建（它们用到 hub），所以表里的处理函数经 `deps()` 在被调用时才取依赖，
 * 不在建表时取。还没有处理函数的种类不写进表，hub 回失败「server 还不支持 xx 工具」。
 * 处理函数抛的 `AppError`，hub 把它的原因原样写进失败的结果交给模型（`core/hub/hub.ts` 的 `onCall`）。
 */
import type { DeviceOperations } from "#features/devices/operations.service.ts";
import type { RunsService } from "#features/chats/runs.service.ts";
import type { CallHandlers } from "#core/hub/hub.ts";
import type { DocsService } from "#features/docs/docs.service.ts";
import { docTool } from "#features/docs/docs.tool.ts";
import type { ConnectionsService } from "#features/connections/connections.service.ts";
import { mcpToolTool } from "#features/connections/mcp-tool.tool.ts";
import { mcpTool } from "#features/connections/mcp.tool.ts";
import { routineTool } from "#features/routines/routine.tool.ts";
import type { RoutinesService } from "#features/routines/routines.service.ts";
import { skillTool } from "#features/skills/skill.tool.ts";
import type { SkillsService } from "#features/skills/skills.service.ts";
import type { ImService } from "#features/im/im.service.ts";
import { imTool } from "#features/im/im.tool.ts";
import { tableTool } from "#features/tables/tables.tool.ts";
import type { TablesService } from "#features/tables/tables.service.ts";
import { teamMemoryTool } from "#features/team-memory/team-memory.tool.ts";
import type { TeamMemoryService } from "#features/team-memory/team-memory.service.ts";

/** 处理函数用到的各功能的 service。 */
export type CallDeps = {
  drafts: import("#features/im/drafts.service.ts").DraftsService;
  runs: RunsService;
  devices: DeviceOperations;
  im: ImService;
  docs: DocsService;
  routines: RoutinesService;
  skills: SkillsService;
  connections: ConnectionsService;
  tables: TablesService;
  teamMemory: TeamMemoryService;
};

/**
 * 建 `call` 的处理函数表。
 * @param deps 被调用时才取的依赖：建表时这些模块还没建好
 */
export function callHandlers(deps: () => CallDeps): CallHandlers {
  return {
    device: (source, args) => deps().devices.call(source, args),
    delegate_task: (source, args) => deps().runs.delegate(source, args),
    im: async (source, args) => {
      if (source.sessionId.startsWith("rewrite-")) return "重写时请直接回复正文";
      return imTool(deps().im)(source, args);
    },
    doc: async (source, args) => {
      if (source.sessionId.startsWith("rewrite-")) return "重写时请直接回复正文";
      if (
        await deps().drafts.reviewDoc(
          source.botId,
          source.jobId,
          source.callId ?? crypto.randomUUID(),
          args,
        )
      )
        return JSON.stringify({ pending: true, message: "已进入待确认，尚未发布，请勿重复提交。" });
      return docTool(deps().docs)(source, args);
    },
    routine: (source, args) => routineTool(deps().routines)(source, args),
    skill: (source, args) => skillTool(deps().skills)(source, args),
    mcp: (source, args) => mcpTool(deps().connections)(source, args),
    session_search: (source, args) => deps().runs.searchHistory(source, args),
    read_result: (source, args) => deps().connections.readResult(source, args),
    mcp_discover: (source) => deps().connections.discover(source),
    mcp_tool: (source, args) => mcpToolTool(deps().connections)(source, args),
    shared_table: (source, args) => tableTool(deps().tables, source, args),
    team_memory: (source, args) => teamMemoryTool(deps().teamMemory)(source, args),
  };
}
