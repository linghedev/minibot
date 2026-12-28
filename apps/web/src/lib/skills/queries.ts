/** 技能的取法（D4，只读）：列表、一条的详情、一个文件的内容。`changed: skills` 作废 `skillQueries.all()`，三种一起重新取。 */
import type { DraftDecision } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { chatQueries } from "#lib/chats/queries.ts";
import { api } from "#lib/api.ts";

/** 技能这一类数据的查询。`all` 只有键：列表就存在这个键下，详情和文件内容的键以它开头。其余的直接交给 `useQuery`。 */
export const skillQueries = {
  all: () => ["skills"] as const,
  /** 草案只对发起人开放，切换账号后不能沿用其他成员的缓存。 */
  draft: (id: string, memberId: string) =>
    queryOptions({
      queryKey: [...skillQueries.all(), "draft", memberId, id] as const,
      queryFn: () => api("GET /api/skill-drafts/:id", { params: { id } }),
      enabled: !!id && !!memberId,
    }),
  /** 全部技能。 */
  list: () => queryOptions({ queryKey: skillQueries.all(), queryFn: () => api("GET /api/skills") }),
  /** 一条技能的详情：frontmatter 原文和 `SKILL.md` 的正文。 */
  detail: (id: string) =>
    queryOptions({
      queryKey: [...skillQueries.all(), id] as const,
      queryFn: () => api("GET /api/skills/:id", { params: { id } }),
    }),
  /** 技能里一个文件的内容，点开那一行时才取。 */
  file: (id: string, path: string) =>
    queryOptions({
      queryKey: [...skillQueries.all(), id, "file", path] as const,
      queryFn: () => api("GET /api/skills/:id/file", { params: { id }, query: { path } }),
    }),
};

/** 按当前看到的版本确认，版本冲突时刷新可供核对的内容，不自动重试保存。 */
export function useDecideDraft(memberId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: DraftDecision }) =>
      api("POST /api/skill-drafts/:id", { params: { id }, body }),
    onSuccess: (draft) => {
      client.setQueryData(skillQueries.draft(draft.id, memberId).queryKey, draft);
      void client.invalidateQueries({ queryKey: chatQueries.inbox(memberId).queryKey });
    },
    onError: (_err, { id }) =>
      client.invalidateQueries({ queryKey: skillQueries.draft(id, memberId).queryKey }),
  });
}
