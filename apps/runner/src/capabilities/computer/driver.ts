/** 设备只用这些类型调用本机电脑适配器。实际系统标识、图片和 AX 指纹留在本机。 */
import type {
  COMPUTER_IMAGE_NAME,
  ComputerAccess,
  ComputerAction,
  DeviceOutcome,
} from "@minibot/protocol";

/** 设备重新选择窗口时必须核对同一进程、安装位置、窗口编号及坐标。 */
export type LocalWindow = {
  pid: number;
  identity: string;
  windowId: string;
  bounds: readonly [number, number, number, number];
};

/** 操作前重新核对像素和 AX 控件。摘要不会随设备结果传出。 */
export type LocalFrame = {
  digest: string;
  axDigest: string;
  mime: keyof typeof COMPUTER_IMAGE_NAME;
  width: number;
  height: number;
  inputs: string[];
};

/** 每次调用只执行一个步骤。由组件弹窗显示已核对的发起人信息，设备控制器管理上传及编号有效期。 */
export type ComputerDriver = (
  action: ComputerAction,
  expected: { window?: LocalWindow | undefined; frame?: LocalFrame | undefined },
  signal: AbortSignal,
  access: ComputerAccess,
) => Promise<
  | { kind: "window"; window: LocalWindow }
  | { kind: "image"; frame: LocalFrame; bytes: Buffer }
  | { kind: "dispatched" }
>;

/** 只有确认本机拒绝的分类可给 Server。其余故障的派发状态可能未知。 */
export class ComputerFailure extends Error {
  /** 可传输的安全故障分类。 */
  readonly code: Extract<DeviceOutcome, { kind: "error" }>["code"];

  /** 丢弃本机适配器的原始错误和参数。 */
  constructor(code: ComputerFailure["code"]) {
    super(code);
    this.code = code;
  }
}
