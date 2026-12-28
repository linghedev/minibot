/** 团队公告按当前成员统计回执，写入提交后通知各个页面重新取数。 */
import type { Announcement, AnnouncementDraft } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import {
  listAnnouncements,
  insertAnnouncement,
  lockAnnouncement,
  updateAnnouncement,
  recordRead,
} from "./announcements.repository.ts";

function fields(draft: AnnouncementDraft) {
  return { ...draft, deadline: draft.deadline === null ? null : new Date(draft.deadline) };
}

/** 发布者默认已读，只有本人可编辑和归档。 */
export function createAnnouncementService({ db, events }: { db: Db; events: Events }) {
  const notify = () => events.publish({ type: "changed", resource: "announcements" });
  return {
    async list(userId: string): Promise<Announcement[]> {
      const { posts, members, reads } = await listAnnouncements(db);
      const versions = new Map(reads.map((r) => [r.announcementId + "/" + r.userId, r.version]));
      return posts.map((post) => {
        const mine = post.authorId === userId;
        const read = (id: string) => versions.get(post.id + "/" + id) === post.version;
        return {
          id: post.id,
          title: post.title,
          body: post.body,
          pinned: post.pinned,
          version: post.version,
          archived: post.archived,
          author: members.find((m) => m.id === post.authorId)?.name ?? "已离开的成员",
          createdAt: post.createdAt.getTime(),
          updatedAt: post.updatedAt?.getTime() ?? null,
          deadline: post.deadline?.getTime() ?? null,
          read: mine || read(userId),
          receipts: mine
            ? members.filter((m) => m.id !== userId).map((m) => ({ ...m, read: read(m.id) }))
            : null,
        };
      });
    },
    async publish(authorId: string, draft: AnnouncementDraft) {
      await insertAnnouncement(db, { authorId, ...fields(draft) });
      notify();
    },
    async change(
      userId: string,
      id: string,
      action:
        | { kind: "read"; version: number }
        | { kind: "archive" }
        | { kind: "edit"; draft: AnnouncementDraft },
    ) {
      await db.transaction(async (tx) => {
        const post = await lockAnnouncement(tx, id);
        if (!post) throw new AppError("not-found", "没有这条公告");
        if (post.archived) throw new AppError("conflict", "公告已归档");
        if (action.kind === "read") {
          if (action.version !== post.version)
            throw new AppError("conflict", "公告已更新，请重新阅读后确认");
          await recordRead(tx, id, userId, post.version);
          return;
        }
        if (post.authorId !== userId) throw new AppError("not-found", "找不到你发布的这条公告");
        if (action.kind === "archive") {
          await updateAnnouncement(tx, id, { archived: true });
          return;
        }
        const draft = action.draft;
        const changed =
          draft.title !== post.title ||
          draft.body !== post.body ||
          draft.deadline !== (post.deadline?.getTime() ?? null);
        await updateAnnouncement(tx, id, {
          ...fields(draft),
          version: changed ? post.version + 1 : post.version,
          updatedAt: new Date(),
        });
      });
      notify();
    },
  };
}
