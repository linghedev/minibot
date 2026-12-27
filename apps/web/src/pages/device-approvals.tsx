/** 登录外框查询所有者的待确认列表，供对话和设备页共用。换账号或断线时停止显示私有详情。 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { DeviceApprovalsProvider } from "#components/devices/requests.tsx";
import { decideDeviceRequest, deviceQueries } from "#lib/devices/queries.ts";
import { errorText } from "#lib/errors.ts";
import { useDeviceConnection } from "#lib/live/live.ts";

/** 连接核对的账号与外框成员一致时才加载审批列表。 */
export function DeviceApprovalsShell({
  memberId,
  children,
}: {
  memberId: string;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const connection = useDeviceConnection();
  const current = connection?.memberId === memberId ? connection : undefined;
  const requests = useQuery({
    ...deviceQueries.requests(current?.memberId ?? ""),
    enabled: Boolean(current),
  });

  return (
    <DeviceApprovalsProvider
      value={
        current && {
          requests: requests.isError ? undefined : requests.data,
          error: requests.isError ? errorText(requests.error) : undefined,
          onRetry: () => void requests.refetch(),
          onDecide: (request, decision) => decideDeviceRequest(client, current, request, decision),
        }
      }
    >
      {children}
    </DeviceApprovalsProvider>
  );
}
