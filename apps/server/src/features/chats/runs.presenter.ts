/**
 * 任务（runs 表的一行，或者内存里还在执行的那次）在接口里怎么显示。对话的消息（`messages.presenter.ts`）和机器列表里的「上一次任务」都用这里的规则。
 */
import type { Run, RunStatus } from "@minibot/protocol/api";
import type { RunRow } from "./runs.repository.ts";

/**
 * 数据库里的任务状态在接口里怎么显示：还是 `running`、而它所在的机器不在线时是「失联」（`lost`），其余原样。
 * @param online 任务所在的机器现在是否在线
 */
export function shownStatus(status: Exclude<RunStatus, "lost">, online: boolean): RunStatus {
  return status === "running" && !online ? "lost" : status;
}

/**
 * 把库里的一行任务转成接口里的 `Run`。状态原样（库里还是 `running`、内存里却没有的任务照样报 `running`）；`Date` 在这里转成毫秒。
 */
export function presentRun(row: Pick<RunRow, "id" | "status" | "startedAt" | "endedAt">): Run {
  return {
    id: row.id,
    status: row.status,
    startedAt: row.startedAt.getTime(),
    ...(row.endedAt && { endedAt: row.endedAt.getTime() }),
  };
}

/**
 * 把内存里的一次任务（执行中，或者已经结束、正等着写库）转成接口里的 `Run`：状态取 hub 里的，按机器是否在线换算（`shownStatus`）。
 * @param run `job.status` 是 hub 里这次任务的状态；`endedAt` 有值表示已经结束
 * @param online 任务所在的机器现在是否在线
 */
export function presentLiveRun(
  run: {
    id: string;
    startedAt: Date;
    endedAt?: Date | undefined;
    job: { status: Exclude<RunStatus, "lost">; retryAt?: number | undefined };
  },
  online: boolean,
): Run {
  return {
    id: run.id,
    status: shownStatus(run.job.status, online),
    ...(online &&
      run.job.status === "running" &&
      run.job.retryAt !== undefined && { retryAt: run.job.retryAt }),
    startedAt: run.startedAt.getTime(),
    ...(run.endedAt && { endedAt: run.endedAt.getTime() }),
  };
}
