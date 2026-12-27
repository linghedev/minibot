/**
 * 私有审批详情由外框提供。对话的设备步骤只用共享状态和 id 查对应的私有请求。
 * 设计稿可以提供同样的数据和回调，不需要连服务端。
 */
import type { DeviceRequest, DeviceStatus } from "@minibot/protocol/api";
import { createContext, useContext } from "react";
import { Icon } from "#components/graphics/icon.tsx";
import { DEVICE_STATUS, requestForPart } from "#lib/devices/devices.ts";
import { type DeviceDecision, DeviceRequestCard } from "./request-card.tsx";

/** 已登录成员可查看的请求列表和决策动作。断线或尚未加载时可以没有数据。 */
type DeviceApprovals = {
  requests: readonly DeviceRequest[] | undefined;
  error?: string | undefined;
  onRetry: () => void;
  onDecide: DeviceDecision;
};

const ApprovalsContext = createContext<DeviceApprovals | undefined>(undefined);

/** 正式页面和设计稿的外框提供审批数据源。 */
export const DeviceApprovalsProvider = ApprovalsContext.Provider;

/** 设备页与对话读同一份私有请求列表。 */
export function useDeviceApprovals() {
  return useContext(ApprovalsContext);
}

/** 无审批权限或请求已结束时只展示共享状态，不显示工具入参和返回值。 */
export function ConversationDeviceOperation({
  device,
  chatId,
  state,
}: {
  device: { id: string; status: DeviceStatus } | undefined;
  chatId: string;
  state: "running" | "ok" | "error";
}) {
  const approvals = useDeviceApprovals();
  const request = requestForPart(approvals?.requests, device, chatId);
  if (request && approvals)
    return (
      <DeviceRequestCard key={request.version} request={request} onDecide={approvals.onDecide} />
    );
  const label = device
    ? DEVICE_STATUS[device.status].text
    : state === "running"
      ? "正在查询设备"
      : state === "error"
        ? "设备步骤失败"
        : "设备步骤已结束";
  return (
    <div
      className="flex items-center gap-2 px-1 py-1 text-label-md text-muted-foreground"
      role="status"
    >
      <Icon
        name="machine"
        className={
          device?.status === "waiting" || device?.status === "unknown" ? "text-attention" : ""
        }
      />
      {label}
    </div>
  );
}
