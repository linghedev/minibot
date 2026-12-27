/** 设备页、任务派发和模型工具共用同一套可见能力。网站与应用的具体范围只交给设备所有者。 */
import type { DeviceCapability } from "@minibot/protocol";
import type { DeviceRow } from "./identity.repository.ts";

/** 网页列出所有本人可用能力。实际进入任务时还要按对话类型限制本机浏览器和窗口。 */
export function availableCapabilities(
  device: Pick<DeviceRow, "ownerId" | "shared" | "paused" | "os" | "enabled" | "policy">,
  memberId: string,
  direct: boolean,
): DeviceCapability[] {
  const owner = device.ownerId === memberId;
  if (device.paused || (!owner && !device.shared)) return [];
  return device.enabled.filter((capability) => {
    if (!device.policy.capabilities.includes(capability)) return false;
    if (capability === "browser" || capability === "computer")
      return owner && direct && device.os === "darwin";
    return true;
  });
}
