/**
 * 进度样本按读入顺序合并。数据适配器决定窗口长度；每轮都从同一行版本出发，
 * 不接收状态变化、交易或审计事件，这些事实应分别用普通补丁提交。
 */
import { patchSchema, type DocPatch, type Progress } from "#schema/index";

/** 每个任务只写最后一个进度值。版本不一致说明中途有新的业务事实，调用方需重新读取。 */
export function progressPatch(input: Progress): DocPatch {
  const latest = new Map<string, Progress["samples"][number]>();
  for (const sample of input.samples) {
    const old = latest.get(sample.rowId);
    if (old && old.expectedVersion !== sample.expectedVersion)
      throw new Error(`进度窗口内 ${sample.rowId} 的基础版本不同`);
    latest.set(sample.rowId, sample);
  }
  return patchSchema.parse({
    idempotencyKey: input.idempotencyKey,
    ops: [...latest.values()].map(({ rowId, expectedVersion, value }) => ({
      op: "updateRow",
      datasetId: input.datasetId,
      rowId,
      expectedVersion,
      set: { [input.field]: value },
    })),
  });
}
