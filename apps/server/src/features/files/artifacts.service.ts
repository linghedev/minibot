/** 从同一次数据库快照生成目录，归档变更复用团队成果的刷新事件。 */
import type { ArtifactProject } from "@minibot/protocol/api";
import type { LiveRuns } from "#features/chats/live-runs.ts";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { artifactRows, saveProject } from "./artifacts.repository.ts";
import { presentArtifacts } from "./artifacts.presenter.ts";

/** 归档前确认产物仍在团队目录里。 */
export function createArtifactsService(db: Db, events: Events, activeRuns: LiveRuns["all"]) {
  const list = () => {
    // 交付事件先于消息落库，取目录时补上仍在执行的回复里的文档卡片。
    const pending = new Map(
      [...activeRuns()]
        .map((run) => [run.messageId, run.job.parts.filter((part) => part.kind === "doc")] as const)
        .filter(([, parts]) => parts.length),
    );
    return db.transaction(
      async (tx) => {
        const rows = await artifactRows(tx, [...pending.keys()]);
        for (const card of rows.cards) card.parts = pending.get(card.messageId) ?? card.parts;
        return presentArtifacts(rows);
      },
      {
        isolationLevel: "repeatable read",
        accessMode: "read only",
      },
    );
  };
  return {
    list,
    async assign(body: ArtifactProject) {
      if (!(await list()).some((item) => item.key === body.key))
        throw new AppError("not-found", "找不到这份产物");
      await saveProject(db, body);
      events.publish({ type: "changed", resource: "deliverables" });
    },
  };
}
