/** 从原文读取标题和定位信息，文档及其待办按读者打开的版本保存。 */
import { messageText, type SaveInput, type SavedSource } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { DocsService } from "#features/docs/docs.service.ts";
import * as repo from "./saved.repository.ts";
import { presentSaved } from "./saved.presenter.ts";

/** 团队分享只开放阅读，处理和取消仍归创建者。 */
export function createSavedService(db: Db, docs: Pick<DocsService, "open">) {
  async function describe(target: SaveInput["target"]): Promise<SavedSource> {
    const { id } = target;
    if (target.kind === "message") {
      const row = await repo.messageSource(db, id);
      if (!row) throw new AppError("not-found", "找不到原消息");
      return {
        source: row.name ?? row.botName ?? "对话",
        title: messageText({ parts: row.parts }).slice(0, 160) || "对话消息",
        chatId: row.chatId,
        messageId: id,
        ...(row.botId && { botId: row.botId }),
      };
    }
    if (target.kind === "file") {
      const row = await repo.fileSource(db, id);
      if (!row) throw new AppError("not-found", "找不到交付文件");
      return {
        title: row.title,
        source: row.source,
        ...(row.chatId && { chatId: row.chatId }),
        ...(row.messageId && { messageId: row.messageId }),
        ...(row.botId && { botId: row.botId }),
      };
    }
    const { snapshot, info } = await docs.open(id, target.seq);
    const version = target.seq ? " · 第 " + target.seq + " 版" : "";
    if (target.kind === "doc") return { source: info.botName + version, title: snapshot.title };
    const row = snapshot.datasets[target.dataset]?.rows[target.row];
    if (!row?.values) throw new AppError("not-found", "找不到这条待办");
    return { source: snapshot.title + version, title: String(row.values.title ?? target.row) };
  }
  return {
    async list(owner: string) {
      return (await repo.list(db, owner)).map(presentSaved);
    },
    async save(owner: string, input: SaveInput) {
      await repo.save(db, owner, input, await describe(input.target));
    },
    async change(owner: string, id: string, done?: boolean) {
      if (!(await repo.change(db, owner, id, done)))
        throw new AppError("not-found", "找不到这条标记");
    },
  };
}
