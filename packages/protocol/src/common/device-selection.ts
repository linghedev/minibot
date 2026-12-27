/** 设备和操作范围只随本次成员任务传递。Server 收到具体请求时还要核对发起人和设备的当前权限。 */
import { z } from "zod";
import { deviceCapabilitySchema, type DeviceCapability } from "#runner/device.ts";

/** 一次审批仍只针对一台设备，任务可以分步访问所选设备。 */
export const MAX_TASK_DEVICES = 8;

const target = z.strictObject({
  deviceId: z.uuid({ error: "设备编号无效" }),
  capabilities: z
    .array(deviceCapabilitySchema)
    .min(1, "请至少选择一种设备操作")
    .max(deviceCapabilitySchema.options.length)
    .refine((items) => new Set(items).size === items.length, "不能重复选择设备操作"),
});

/** 设备编号与操作一同保存，不随设备后续新启用的功能扩大。 */
export type TaskDeviceTarget = z.infer<typeof target>;

/** 空数组明确禁用设备。未传字段时沿用原有的按需请求行为。 */
export const taskDeviceTargetsSchema = z
  .array(target, { error: "请选择设备" })
  .max(MAX_TASK_DEVICES, `一次最多选择 ${MAX_TASK_DEVICES} 台设备`)
  .refine(
    (items) => new Set(items.map((item) => item.deviceId)).size === items.length,
    "不能重复选择同一台设备",
  );

/** 仅核对本次成员设置的上限，不代表设备已授权这项操作。 */
export function withinTaskDevices(
  targets: TaskDeviceTarget[] | undefined,
  id: string,
  capability: DeviceCapability,
): boolean {
  return (
    targets === undefined ||
    targets.some((item) => item.deviceId === id && item.capabilities.includes(capability))
  );
}
