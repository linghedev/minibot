/**
 * 同一连接按进入队列的顺序安排读写。连续只读调用可同时开始，其他操作要等前面的读写都结束。
 * Runner 负责单次模型请求内的顺序，Server 还要协调多个 Bot 和工作环境。这里只安排顺序，不作授权或重试判断。
 */

/** 每个实例有独立队列。任务失败不阻塞排在它后面的操作，空队列自动释放。 */
export function connectionQueue() {
  const active = new Map<string, { write: Promise<void> | undefined; reads: Set<Promise<void>> }>();
  return async function run<T>(id: string, readOnly: boolean, work: () => Promise<T>): Promise<T> {
    const entry = active.get(id) ?? { reads: new Set<Promise<void>>(), write: undefined };
    active.set(id, entry);
    const before = readOnly ? entry.write : Promise.all([entry.write, ...entry.reads]);
    let release!: () => void;
    const done = new Promise<void>((resolve) => {
      release = resolve;
    });
    if (readOnly) entry.reads.add(done);
    else entry.write = done;
    try {
      await before;
      return await work();
    } finally {
      release();
      entry.reads.delete(done);
      if (entry.write === done) entry.write = undefined;
      if (!entry.write && !entry.reads.size) active.delete(id);
    }
  };
}
