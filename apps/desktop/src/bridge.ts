/** 只供本地连接页和预加载脚本共享。用户密码和团队会话始终由浏览器分区管理。 */
import type { BrowserReview, DeviceSettings } from "./device-contract.ts";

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

/** 管理页只读取本机保存的显示数据，经用户操作调用固定动作。 */
export type DeviceBridge = {
  view(): Promise<{
    status: string;
    revocations: number;
    origin: string;
    root: string;
    paired: boolean;
    enabled: boolean;
    revoking: boolean;
    confirmed: boolean;
    disabledComponents: ("browser" | "computer" | "office")[];
    settings?: DeviceSettings;
    ownerName?: string;
  }>;
  chooseRoot(create: boolean): Promise<string>;
  pair(input: unknown): Promise<string>;
  manage(operation: "pause" | "resume" | "revoke"): Promise<string>;
  component(
    name: "computer" | "browser" | "office",
    operation: "status" | "install" | "enable" | "disable" | "permissions",
  ): Promise<string>;
  browser(operation: "login" | "clear", site: string): Promise<string>;
};

declare global {
  interface Window {
    minibotDevice: DeviceBridge;
  }
}

/** 专用窗口只读取一次摘录请求及提交本次决定。 */
export type ReviewBridge = {
  view(): Promise<BrowserReview & { team: string; account: string }>;
  decide(approved: boolean): Promise<void>;
};

declare global {
  interface Window {
    minibotReview: ReviewBridge;
  }
}
