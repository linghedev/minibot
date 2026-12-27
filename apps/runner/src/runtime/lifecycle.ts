/** 一次任务的本地资源使用同一个取消信号。调用方可同时请求关闭，实际释放只执行一次。 */

/** 关闭时先取消进行中的调用。同步抛错或异步失败都会记录诊断，关闭仍会兑现。 */
export function createLifetime(release: () => void | Promise<void>, reportFailure: () => void) {
  const controller = new AbortController();
  let closing: Promise<void> | undefined;
  return {
    signal: controller.signal,
    close(): Promise<void> {
      if (closing) return closing;
      closing = Promise.resolve()
        .then(release)
        .catch(() => {
          try {
            reportFailure();
          } catch {
            // 即使诊断输出失败，调用方仍能完成任务的收尾。
          }
        });
      controller.abort(new Error("任务的本地能力已关闭"));
      return closing;
    },
  };
}

/** 本地资源的生命周期，包含分发给工具调用的取消信号。 */
export type Lifetime = ReturnType<typeof createLifetime>;
