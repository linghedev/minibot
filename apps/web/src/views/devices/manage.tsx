/** 本人设备的策略、持续授权和操作记录。更新时提交显示中的版本，后续授权以服务端返回为准。 */
import type {
  Api,
  Bot,
  Chat,
  Device,
  DeviceGrant,
  DeviceRecord,
  Member,
  Machine,
} from "@minibot/protocol/api";
import { type ReactNode, useId, useState } from "react";
import { CopyField } from "#components/copy-field.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Loading } from "#components/layout/layout.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardHeader, CardTitle } from "#components/ui/card.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "#components/ui/alert-dialog.tsx";
import { FieldHint, Label } from "#components/ui/input.tsx";
import { Switch } from "#components/ui/switch.tsx";
import { DEVICE_ACTION, DEVICE_STATUS, DEVICE_TRIGGER } from "#lib/devices/devices.ts";
import { formatTime } from "#lib/text/format.ts";
import { useAction } from "#lib/use-action.ts";
import { useNow } from "#lib/use-now.ts";
import { DeviceReadError } from "./index.tsx";

/** 只给从所有者查询中取得本机策略的设备挂载管理界面。 */
export type OwnedDevice = Device & { owner: NonNullable<Device["owner"]> };

type Policy = Api["PATCH /api/devices/:id"]["body"];
type Source<T> = { data?: T | undefined; error?: string | undefined; onRetry: () => void };

function ConfirmDeviceAction({
  label,
  title,
  description,
  onConfirm,
}: {
  label: string;
  title: string;
  description: string;
  onConfirm: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const act = useAction(onConfirm);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (act.pending) return;
        if (next) act.reset();
        setOpen(next);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant="destructive" size="sm">
          {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{description}</AlertDialogDescription>
        {act.error && <FieldHint error>{act.error}</FieldHint>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={act.pending}>取消</AlertDialogCancel>
          <AlertDialogAction
            disabled={act.pending}
            onClick={(event) => {
              event.preventDefault();
              void act.run().then((ok) => {
                if (ok) setOpen(false);
              });
            }}
          >
            {act.pending ? "正在处理" : label}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function PolicyCard({
  device,
  onUpdate,
  onUnpair,
}: {
  device: OwnedDevice;
  onUpdate: (policy: Policy) => Promise<unknown>;
  onUnpair: () => Promise<unknown>;
}) {
  const id = useId();
  const { owner, shared, paused } = device;
  const original = { version: owner.version, shared, paused, enabled: owner.enabled };
  const [draft, setDraft] = useState<Policy>();
  const policy = draft?.version === original.version ? draft : original;
  const save = useAction(onUpdate);
  const change = (patch: Partial<Policy>) => {
    setDraft({ ...policy, ...patch });
    save.reset();
  };
  const changed =
    policy.shared !== shared ||
    policy.paused !== paused ||
    policy.enabled.length !== owner.enabled.length ||
    policy.enabled.some((value) => !owner.enabled.includes(value));

  return (
    <Card className="min-w-0">
      <CardHeader>
        <Icon name="machine" className="shrink-0" />
        <CardTitle className="min-w-0 wrap-anywhere">「{device.name}」的设备策略</CardTitle>
      </CardHeader>
      <p className="text-label-md text-muted-foreground">本机允许访问的根目录</p>
      <CopyField wrap value={owner.root} label="复制路径" />
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={`${id}-shared`}>允许团队成员发起请求</Label>
        <Switch
          id={`${id}-shared`}
          checked={policy.shared}
          disabled={save.pending}
          onCheckedChange={(value) => change({ shared: value })}
        />
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={`${id}-paused`}>暂停设备操作</Label>
        <Switch
          id={`${id}-paused`}
          checked={policy.paused}
          disabled={save.pending}
          onCheckedChange={(value) => change({ paused: value })}
        />
      </div>
      <fieldset className="min-w-0 space-y-2" disabled={save.pending}>
        <legend className="mb-1 text-label-md text-muted-foreground">可请求的操作</legend>
        {owner.capabilities.length === 0 && <FieldHint>本机没有开放设备操作。</FieldHint>}
        <div className="grid grid-cols-1 gap-x-5 gap-y-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          {owner.capabilities.map((value) => (
            <div className="flex items-center justify-between gap-3" key={value}>
              <Label htmlFor={`${id}-${value}`}>{DEVICE_ACTION[value]}</Label>
              <Switch
                id={`${id}-${value}`}
                checked={policy.enabled.includes(value)}
                onCheckedChange={(enabled) =>
                  change({
                    enabled: enabled
                      ? [...policy.enabled, value]
                      : policy.enabled.filter((item) => item !== value),
                  })
                }
              />
            </div>
          ))}
        </div>
      </fieldset>
      {owner.computerApps?.length ? (
        <div className="space-y-2">
          <p className="text-label-md text-muted-foreground">本机允许操作的应用</p>
          <ul className="space-y-1 text-mono-md">
            {owner.computerApps.map((app) => (
              <li className="wrap-anywhere" key={app}>
                {app}
              </li>
            ))}
          </ul>
          <FieldHint>
            只有设备所有者可以在与 Bot 的直接对话中申请，每步还需在 Mac 弹窗里确认。
          </FieldHint>
        </div>
      ) : null}
      {changed && <FieldHint>保存策略会使这台设备的待确认请求和持续授权失效。</FieldHint>}
      {save.error && <FieldHint error>没有保存策略：{save.error}</FieldHint>}
      {save.done && !changed && <FieldHint>设备策略已保存。</FieldHint>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button disabled={!changed || save.pending} onClick={() => void save.run(policy)}>
          {save.pending ? "正在保存" : "保存策略"}
        </Button>
        <ConfirmDeviceAction
          label="解除配对"
          title={`解除「${device.name}」的配对？`}
          description="设备会断开连接，现有请求和持续授权将失效。再次接入需要新的配对码。"
          onConfirm={onUnpair}
        />
      </div>
    </Card>
  );
}

function personName(members: readonly Member[], id: string) {
  return members.find((member) => member.id === id)?.name ?? "已离开的成员";
}

function botName(bots: readonly Bot[], id: string) {
  return bots.find((bot) => bot.id === id)?.name ?? "已删除的 Bot";
}

function chatName(chats: readonly Chat[], bots: readonly Bot[], id: string) {
  const chat = chats.find((item) => item.id === id);
  if (!chat) return "已删除的对话";
  return chat.kind === "group" ? chat.name : botName(bots, chat.botId);
}

function GrantRow({
  grant,
  machine,
  bots,
  chats,
  members,
  routineNames,
  now,
  onRevoke,
}: {
  grant: DeviceGrant;
  machine: Machine | undefined;
  bots: readonly Bot[];
  chats: readonly Chat[];
  members: readonly Member[];
  routineNames: ReadonlyMap<string, string>;
  now: number;
  onRevoke: () => Promise<unknown>;
}) {
  const active = grant.active && grant.expiresAt > now;
  const member = grant.kind === "member" && members.find((item) => item.id === grant.memberId);
  return (
    <li className="min-w-0 space-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 text-title wrap-anywhere">
          {grant.kind === "member"
            ? personName(members, grant.memberId)
            : (routineNames.get(grant.routineId) ?? "例行任务")}
        </p>
        <Badge variant={active ? "success" : "default"}>{active ? "有效" : "已失效"}</Badge>
        {active && (
          <span className="ml-auto">
            <ConfirmDeviceAction
              label="撤销授权"
              title="撤销这条持续授权？"
              description="撤销会阻止继续用这条规则访问设备。已经交给团队的内容仍可能留在对话和任务中。"
              onConfirm={onRevoke}
            />
          </span>
        )}
      </div>
      <dl className="grid gap-1 text-label-md wrap-anywhere text-muted-foreground">
        {member && (
          <div>
            <dt className="inline">账号：</dt>
            <dd className="inline">
              <bdi>{member.email}</bdi>
            </dd>
          </div>
        )}
        <div>
          <dt className="inline">去向：</dt>
          <dd className="inline">
            「{chatName(chats, bots, grant.chatId)}」 · {botName(bots, grant.botId)} ·{" "}
            <code>{grant.model}</code>
          </dd>
        </div>
        <div>
          <dt className="inline">工作环境：</dt>
          <dd className="inline">
            {machine && <bdi>{machine.name} </bdi>}
            <code>{grant.machineId}</code>
          </dd>
        </div>
        <div>
          <dt className="inline">范围：</dt>
          <dd className="inline">
            {grant.kind === "member" ? (
              <>
                只读目录 <code>{grant.directory}</code>
              </>
            ) : (
              <>
                {DEVICE_TRIGGER[grant.via]} · 第 {grant.revision} 版 ·{" "}
                {DEVICE_ACTION[grant.operation.action]}
                {grant.operation.action === "read" && (
                  <>
                    {" "}
                    <code>{grant.operation.path}</code>
                  </>
                )}
              </>
            )}
          </dd>
        </div>
        <div>
          <dt className="inline">到期：</dt>
          <dd className="inline">{formatTime(grant.expiresAt, now)}</dd>
        </div>
      </dl>
    </li>
  );
}

const BASES = { once: "单次授权", grant: "持续授权", none: "无授权" } as const;
const FAILURES: Record<string, string> = {
  denied: "设备拒绝",
  changed: "目标或设备策略已变化",
  unavailable: "设备不可用",
  limit: "操作超出设备限制",
  expired: "已过期",
  cancelled: "已取消",
  invalid: "请求不再有效",
  failed: "设备执行出错",
};

function RecordRow({
  record,
  bots,
  members,
  routineNames,
  now,
}: {
  record: DeviceRecord;
  bots: readonly Bot[];
  members: readonly Member[];
  routineNames: ReadonlyMap<string, string>;
  now: number;
}) {
  const status = DEVICE_STATUS[record.status];
  const via = record.via && DEVICE_TRIGGER[record.via];
  const member = record.memberId && personName(members, record.memberId);
  const routine = record.routineId && (routineNames.get(record.routineId) ?? "例行任务");
  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="text-title">{DEVICE_ACTION[record.action]}</span>
        <Badge variant={status.variant}>{status.text}</Badge>
      </div>
      <p className="text-label-md wrap-anywhere text-muted-foreground">
        {[botName(bots, record.botId), member ?? routine, via, BASES[record.basis]]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <p className="text-label-sm wrap-anywhere text-muted-foreground">
        {formatTime(record.createdAt, now)}
        {record.endedAt && ` 至 ${formatTime(record.endedAt, now)}`}
        {record.decidedBy && ` · 决定人 ${personName(members, record.decidedBy)}`}
        {record.reason && Object.hasOwn(FAILURES, record.reason) && ` · ${FAILURES[record.reason]}`}
      </p>
    </li>
  );
}

function DataSection<T>({
  source,
  empty,
  children,
}: {
  source: Source<readonly T[]>;
  empty: string;
  children: (items: readonly T[]) => ReactNode;
}) {
  if (source.error) return <DeviceReadError error={source.error} onRetry={source.onRetry} />;
  if (!source.data) return <Loading />;
  if (source.data.length === 0)
    return <p className="text-body-sm text-muted-foreground">{empty}</p>;
  return children(source.data);
}

/** 策略、授权和记录的请求独立加载，修改完成后由外层同步。 */
export function DeviceManagement({
  device,
  grants,
  machines,
  records,
  bots,
  members,
  chats,
  routineNames,
  addGrant,
  onUpdate,
  onUnpair,
  onRevoke,
}: {
  device: OwnedDevice;
  grants: Source<readonly DeviceGrant[]>;
  machines: readonly Machine[];
  records: Source<readonly DeviceRecord[]>;
  bots: readonly Bot[];
  members: readonly Member[];
  chats: readonly Chat[];
  routineNames: ReadonlyMap<string, string>;
  addGrant: ReactNode;
  onUpdate: (policy: Policy) => Promise<unknown>;
  onUnpair: () => Promise<unknown>;
  onRevoke: (grantId: string) => Promise<unknown>;
}) {
  const now = useNow(Boolean(grants.data?.some((grant) => grant.active)));
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <PolicyCard device={device} onUpdate={onUpdate} onUnpair={onUnpair} />
      <Card>
        <CardHeader className="justify-between">
          <CardTitle>持续授权</CardTitle>
          {addGrant}
        </CardHeader>
        <DataSection source={grants} empty="还没有持续授权。">
          {(items) => (
            <ul className="divide-y">
              {items.map((grant) => (
                <GrantRow
                  key={grant.id}
                  grant={grant}
                  machine={machines.find((item) => item.id === grant.machineId)}
                  members={members}
                  bots={bots}
                  chats={chats}
                  routineNames={routineNames}
                  now={now}
                  onRevoke={() => onRevoke(grant.id)}
                />
              ))}
            </ul>
          )}
        </DataSection>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>操作记录</CardTitle>
        </CardHeader>
        <DataSection source={records} empty="这台设备还没有操作记录。">
          {(items) => (
            <ul className="divide-y">
              {items.map((record) => (
                <RecordRow
                  key={record.id}
                  record={record}
                  members={members}
                  bots={bots}
                  routineNames={routineNames}
                  now={now}
                />
              ))}
            </ul>
          )}
        </DataSection>
      </Card>
    </div>
  );
}
