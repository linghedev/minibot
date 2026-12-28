/** 群聊投票按请求者汇总。匿名时省略所有署名，写回消息只使用汇总数据。 */
import type { Poll } from "@minibot/protocol/api";
import type { PollRow } from "./polls.repository.ts";

/** 截止时即视为结束，无需后台任务更新状态。 */
export function presentPoll(row: PollRow, memberId: string): Poll {
  const { id, creator, question, multiple, anonymous, published, ballots } = row;
  const deadline = row.deadline?.getTime() ?? null;
  const participants = ballots.length;
  return {
    id,
    creator,
    mine: row.creatorId === memberId,
    question,
    multiple,
    anonymous,
    published,
    deadline,
    participants,
    closed: row.closed || (deadline !== null && deadline <= Date.now()),
    choices: ballots.find((b) => b.memberId === memberId)?.choices ?? [],
    options: row.options.map((label, i) => {
      const votes = ballots.filter((b) => b.choices.includes(i));
      return {
        label,
        count: votes.length,
        percent: participants ? Math.round((100 * votes.length) / participants) : 0,
        ...(!anonymous && { voters: votes.map((b) => b.name!) }),
      };
    }),
  };
}
/** 只发最终统计，公开投票的名单仍可从投票窗口查看。 */
export function pollSummary(poll: Poll) {
  return [
    `投票结果：${poll.question}（${poll.multiple ? "多选" : "单选"}，${poll.participants} 人参与）`,
    ...poll.options.map((o) => `${o.label}：${o.count} 票（${o.percent}%）`),
  ].join("\n");
}
