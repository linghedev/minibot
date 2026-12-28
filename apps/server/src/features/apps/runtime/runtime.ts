/**
 * 应用服务只交付编译好的模块、这次请求和对应的能力。执行器负责隔离模块，
 * 成员身份、权限和存储范围由调用方绑定在 invoke 上，应用不能另选身份。
 */

/** code 是单文件 ES 模块，默认导出带 fetch 的对象。invoke 的 args 是按调用顺序排列的 JSON 参数数组。 */
export type RuntimeInput = {
  appId: string;
  version: string;
  code: string;
  request: Request;
  /** 允许复用 isolate 时标识本次访问主体，未指定时必须隔离每次请求。 */
  cacheScope?: string;
  invoke: (operation: string, args: unknown) => Promise<unknown>;
};

/** run 消费请求体。evict 取消该应用正在执行的请求。close 可重复调用，关闭后拒绝新请求。 */
export type AppRuntime = {
  /** 切换到本地执行器前可检查子进程是否可用，不调用应用的业务处理函数。 */
  ready?(): Promise<void>;
  run(input: RuntimeInput): Promise<Response>;
  evict?(appId: string): Promise<void>;
  close(): Promise<void>;
};
