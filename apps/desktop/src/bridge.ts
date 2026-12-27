/** 只供本地连接页和预加载脚本共享。用户密码和团队会话始终由浏览器分区管理。 */

/** 已保存的地址只能重试或清除。无地址、载入失败或用户中止时都不自动重试。 */
export type Welcome = { origin?: string; error?: string; autoConnect: boolean };

/** 只能请求连接团队，不能传入文件路径、分区标识或任意 IPC 方法名。 */
export type DesktopBridge = {
  initial(): Promise<Welcome>;
  connect(input: string): Promise<{ error?: string }>;
  cancel(): Promise<void>;
  forget(): Promise<boolean>;
};

declare global {
  interface Window {
    minibot: DesktopBridge;
  }
}
