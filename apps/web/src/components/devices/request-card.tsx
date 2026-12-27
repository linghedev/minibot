/**
 * 设备所有者在对话和设备页共用的确认卡。详细目标和决定版本由外层的私有查询提供。
 * 卡片用纯文本显示设备核对过的参数，操作决定只交回原请求的 id 和版本。
 */
import type { Api, DeviceRequest } from "@minibot/protocol/api";
import type { ReactNode } from "react";
import { CopyField } from "#components/copy-field.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardHeader, CardTitle } from "#components/ui/card.tsx";
import { FieldHint } from "#components/ui/input.tsx";
import { DEVICE_ACTION, deviceTextPreview } from "#lib/devices/devices.ts";
import { formatTime } from "#lib/text/format.ts";
import { useAction } from "#lib/use-action.ts";
import { useNow } from "#lib/use-now.ts";

type Decision = Api["POST /api/device-requests/:id/decision"]["body"]["decision"];

/** 只能传递私有请求的关联信息和成员明确选择的决定。 */
export type DeviceDecision = (
  request: Pick<DeviceRequest, "id" | "version">,
  decision: Decision,
) => Promise<unknown>;

function DetailsRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[3.5rem_minmax(0,1fr)] gap-x-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

function FilePreview({ text }: { text: string }) {
  if (!text) return <p className="text-body-sm text-muted-foreground">空文件</p>;
  const escaped = deviceTextPreview(text);
  return (
    <div className="max-h-64 space-y-2 overflow-y-auto">
      {escaped && (
        <p className="text-label-md text-attention">内容有不可见字符，以下用 JSON 转义显示。</p>
      )}
      <CopyField
        multiline
        wrap
        value={escaped ?? text}
        label={escaped ? "复制转义文本" : "复制内容"}
      />
    </div>
  );
}

function ResultScope({ action }: { action: DeviceRequest["operation"]["action"] }) {
  switch (action) {
    case "read":
      return "文件内容会送到团队工作环境，可能由所列模型处理。回复对团队可见。";
    case "disk":
      return "仅将可用容量和总容量送到团队工作环境。回复对团队可见。";
    case "command":
      return "命令输出会送到团队工作环境，可能由所列模型处理。回复对团队可见。";
    default:
      return "设备会返回操作结果。回复对团队可见。";
  }
}

/** 显示本次操作的实际参数。有效期结束后仅保留过期提示，隐藏私有目标和按钮。 */
export function DeviceRequestCard({
  request,
  onDecide,
}: {
  request: DeviceRequest;
  onDecide: DeviceDecision;
}) {
  const now = useNow(true);
  const act = useAction(async (decision: Decision) => {
    if (Date.now() >= request.expiresAt) throw new Error("设备授权已过期。");
    await onDecide({ id: request.id, version: request.version }, decision);
  });
  if (now >= request.expiresAt)
    return <p className="text-label-md text-muted-foreground">设备授权已过期</p>;
  if (act.done)
    return (
      <p className="text-label-md text-muted-foreground" role="status">
        已提交设备授权决定
      </p>
    );
  const operation = request.operation;
  return (
    <Card className="w-full min-w-0 max-w-md self-start">
      <CardHeader>
        <Icon name="machine" className="shrink-0 text-attention" />
        <CardTitle className="min-w-0 flex-1 wrap-anywhere">
          允许「{request.botName}」{DEVICE_ACTION[operation.action]}吗？
        </CardTitle>
      </CardHeader>
      <dl className="grid gap-2 text-body-sm">
        <DetailsRow label="设备">{request.deviceName}</DetailsRow>
        <DetailsRow label="发起人">
          <bdi>{request.memberName}</bdi>{" "}
          <bdi className="text-muted-foreground">{request.memberEmail}</bdi>
        </DetailsRow>
        <DetailsRow label="对话">「{request.chatName}」</DetailsRow>
        <DetailsRow label="工作环境">
          <bdi>{request.machineName}</bdi>
          <code className="block text-mono-md text-muted-foreground">{request.machineId}</code>
        </DetailsRow>
        <DetailsRow label="模型">
          <code className="text-mono-md">{request.model}</code>
        </DetailsRow>
        <DetailsRow label="有效期">{formatTime(request.expiresAt, now)} 前</DetailsRow>
      </dl>
      <div className="flex min-w-0 flex-col gap-2">
        <p className="text-label-md text-muted-foreground">
          {operation.action === "command"
            ? "工作目录"
            : operation.action === "disk"
              ? "查询位置"
              : "完整路径"}
        </p>
        <CopyField wrap value={request.target} label="复制路径" />
        {operation.action === "command" && (
          <>
            <p className="text-label-md text-muted-foreground">命令</p>
            <CopyField wrap value={operation.command} label="复制命令" />
            <p className="text-label-md text-muted-foreground">参数（按传入顺序）</p>
            <div className="max-h-64 overflow-y-auto">
              <CopyField
                multiline
                wrap
                value={JSON.stringify(operation.args, null, 2)}
                label="复制参数"
              />
            </div>
          </>
        )}
        {(operation.action === "create" || operation.action === "update") && (
          <>
            <p className="text-label-md text-muted-foreground">
              {operation.action === "update" ? "替换后的完整内容" : "写入的完整内容"}
            </p>
            <FilePreview text={operation.text} />
          </>
        )}
      </div>
      <p className="text-body-sm text-muted-foreground">
        <ResultScope action={operation.action} />
        {operation.action === "delete" && "设备上的文件会被删除。"}
      </p>
      {act.error && <FieldHint error>没有提交决定：{act.error}</FieldHint>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={act.pending} onClick={() => void act.run("deny")}>
          拒绝
        </Button>
        <Button disabled={act.pending} onClick={() => void act.run("allow")}>
          {act.pending ? "正在提交" : "仅允许这一次"}
        </Button>
      </div>
    </Card>
  );
}
