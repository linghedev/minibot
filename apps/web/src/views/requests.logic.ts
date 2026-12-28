/** 团队需求池的本地筛选。相同优先级保留服务端按创建时间倒序的排列。 */
import { requestPriorities, type PoolRequest } from "@minibot/protocol/api";

/** 多个条件同时满足才显示，关键词也能找回处理决定。 */
export function filterRequests(
  items: readonly PoolRequest[],
  status: string,
  priority: string,
  search: string,
) {
  const keyword = search.trim().toLowerCase();
  return items
    .filter(
      (r) =>
        (status === "全部状态" || r.status === status) &&
        (priority === "全部优先级" || r.priority === priority) &&
        [r.title, r.description, r.source, r.proposer, r.reason, r.followUp].some((x) =>
          x.toLowerCase().includes(keyword),
        ),
    )
    .toSorted(
      (a, b) => requestPriorities.indexOf(a.priority) - requestPriorities.indexOf(b.priority),
    );
}
