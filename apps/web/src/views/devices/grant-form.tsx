/**
 * 持续授权独立于单次批准。成员权限只读目录，网站只读限本人单聊，例行任务绑定当前版本和单个触发方式。
 * 表单用协议校验请求体，外层提供成员、对话、模型及例行任务的当前数据。
 */
import {
  deviceGrantSchema,
  type Bot,
  type Chat,
  type DeviceGrantBody,
  type Machine,
  type Member,
  type Routine,
} from "@minibot/protocol/api";
import { useId, useState } from "react";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#components/ui/dialog.tsx";
import { FieldHint, Input, Label } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import {
  DEVICE_TRIGGER,
  MAX_GRANT_DAYS,
  deviceReadNotice,
  grantDestinationKey,
  routineDeviceTriggers,
} from "#lib/devices/devices.ts";
import { scheduleText } from "#lib/routines/routines.ts";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { DeviceReadError } from "./index.tsx";
import type { OwnedDevice } from "./manage.tsx";

type Option = { value: string; label: string };
type Via = Extract<DeviceGrantBody, { kind: "routine" }>["via"];
type GrantKind = DeviceGrantBody["kind"];
type RoutineAction = Extract<DeviceGrantBody, { kind: "routine" }>["operation"]["action"];

/** 选定 Bot 后才能载入其例行任务，错误在对应字段旁显示。 */
export type GrantChoices = {
  bots: readonly Bot[];
  machines: readonly Machine[];
  members: readonly Member[];
  ownerId: string;
  chats: readonly Chat[];
  defaultModel?: string | undefined;
  routines: {
    data?: readonly Routine[] | undefined;
    error?: string | undefined;
    onRetry: () => void;
  };
};

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly Option[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange} disabled={options.length === 0}>
        <SelectTrigger id={id}>
          <SelectValue placeholder={options.length ? "请选择" : "没有可选项"} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function routineKey(routine: Routine) {
  return `${routine.id}:${routine.revision}`;
}

function allowedChats(chats: readonly Chat[], botId: string): Option[] {
  return chats.flatMap((chat) => {
    if (chat.kind === "bot")
      return chat.botId === botId ? [{ value: chat.id, label: "Bot 自己的对话" }] : [];
    return chat.memberBotIds === undefined || chat.memberBotIds.includes(botId)
      ? [{ value: chat.id, label: chat.name }]
      : [];
  });
}

function GrantFields({
  device,
  choices,
  onBot,
  onGrant,
  close,
}: {
  device: OwnedDevice;
  choices: GrantChoices;
  onBot: (botId: string) => void;
  onGrant: (body: DeviceGrantBody) => Promise<unknown>;
  close: () => void;
}) {
  const fieldPrefix = useId();
  const read = device.owner.enabled.includes("read");
  const disk = device.owner.enabled.includes("disk");
  const sites = device.owner.enabled.includes("browser") ? (device.owner.browserSites ?? []) : [];
  const kinds: { value: GrantKind; label: string }[] = [];
  if (read) kinds.push({ value: "member", label: "读取目录 · 指定成员" });
  if (sites.length) kinds.push({ value: "browser", label: "读取网站 · 仅自己" });
  if (read || disk) kinds.push({ value: "routine", label: "指定例行任务" });
  const [kind, setKind] = useState<GrantKind>(
    read ? "member" : sites.length ? "browser" : "routine",
  );
  const [site, setSite] = useState("");
  const [destination, setDestination] = useState("");
  const [memberId, setMemberId] = useState("");
  const [chatId, setChatId] = useState("");
  const [directory, setDirectory] = useState("");
  const [routineId, setRoutineId] = useState("");
  const [via, setVia] = useState<Via>();
  const [operation, setOperation] = useState<RoutineAction>(read ? "read" : "disk");
  const [filePath, setFilePath] = useState("");
  const [days, setDays] = useState("7");
  const recipients = choices.bots.filter(
    (item) =>
      item.machineId &&
      (item.workspace?.status === "ready" || item.workspace?.status === "offline"),
  );
  const keyFor = (item: Bot) => grantDestinationKey(item, choices.defaultModel);
  const bot = recipients.find((item) => keyFor(item) === destination);
  const botId = bot?.id ?? "";
  const machine = choices.machines.find((item) => item.id === bot?.machineId);
  const members = choices.members.filter(
    (member) => device.shared || member.id === choices.ownerId,
  );
  const model = bot?.model ?? (bot && choices.defaultModel);
  const chatChoices = allowedChats(choices.chats, botId);
  const routines =
    choices.routines.data?.filter(
      (routine) =>
        routine.botId === botId &&
        routine.revision &&
        chatChoices.some(({ value }) => value === routine.chatId),
    ) ?? [];
  const routine = routines.find((item) => routineKey(item) === routineId);
  const duration = Number(days);
  const validDays = Number.isInteger(duration) && duration > 0 && duration <= MAX_GRANT_DAYS;
  const root = (
    <FieldHint>
      设备根目录<code className="block text-mono-md wrap-anywhere">{device.owner.root}</code>
    </FieldHint>
  );
  const validTarget =
    kind === "member"
      ? read &&
        members.some((item) => item.id === memberId) &&
        chatChoices.some(({ value }) => value === chatId) &&
        directory
      : kind === "browser"
        ? sites.includes(site) && !!bot?.chatId
        : routine?.revision &&
          !routine.document?.paused &&
          via &&
          routineDeviceTriggers(routine).includes(via) &&
          (operation === "read" ? read && filePath : disk);
  const act = useAction(async () => {
    if (!bot?.machineId || !model || !validTarget || !validDays) return;
    const scope = {
      version: device.owner.version,
      machineId: bot.machineId,
      botId,
      model,
      expiresAt: Date.now() + duration * 24 * 60 * 60 * 1000,
    };
    let body: DeviceGrantBody;
    if (kind === "member") body = { ...scope, kind, chatId, memberId, directory };
    else if (kind === "browser")
      body = { ...scope, kind, memberId: choices.ownerId, chatId: bot.chatId, site };
    else {
      if (!routine?.revision || !via) return;
      body = {
        ...scope,
        kind,
        chatId: routine.chatId,
        routineId: routine.id,
        revision: routine.revision,
        via,
        operation: operation === "read" ? { action: "read", path: filePath } : { action: "disk" },
      };
    }
    const problem = schemaProblem(deviceGrantSchema, body);
    if (problem) throw new Error(problem);
    await onGrant(body);
  });
  const setBot = (selected: string) => {
    setDestination(selected);
    setChatId("");
    setSite("");
    setRoutineId("");
    setVia(undefined);
    onBot(recipients.find((item) => keyFor(item) === selected)?.id ?? "");
  };

  return (
    <form
      className="min-w-0 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (bot?.machineId && model && validDays && validTarget && !act.pending)
          void act.run().then((ok) => {
            if (ok) close();
          });
      }}
    >
      <fieldset className="min-w-0 space-y-3" disabled={act.pending}>
        <Choice
          label="授权范围"
          value={kind}
          options={kinds}
          onChange={(value) => setKind(value as GrantKind)}
        />
        {kind === "member" && (
          <Choice
            label="成员"
            value={memberId}
            options={members.map(({ id, name, email }) => ({
              value: id,
              label: name + " · " + email,
            }))}
            onChange={setMemberId}
          />
        )}
        <Choice
          label="Bot"
          value={bot ? destination : ""}
          options={recipients.map((item) => ({ value: keyFor(item), label: item.name }))}
          onChange={setBot}
        />
        {destination && !bot && (
          <FieldHint error>Bot 的工作环境或模型已变化，请重新选择。</FieldHint>
        )}
        {bot && (
          <div className="space-y-1.5">
            <p className="text-label-md text-muted-foreground">当前模型</p>
            <code className="block text-mono-md wrap-anywhere">{model ?? "未设置模型"}</code>
            <FieldHint>
              工作环境
              {machine && (
                <>
                  「<bdi>{machine.name}</bdi>」
                </>
              )}{" "}
              <code className="wrap-anywhere">{bot.machineId}</code>
              。更换工作环境或模型后需要重新授权。
            </FieldHint>
          </div>
        )}
        {kind === "browser" ? (
          <>
            <Choice
              label="只读网站"
              value={sites.includes(site) ? site : ""}
              options={sites.map((value) => ({ value, label: value }))}
              onChange={setSite}
            />
            <FieldHint>
              仅限你与所选 Bot 单聊。授权覆盖这个 HTTPS
              站点内的所有页面，包括登录后可见的内容。其他域名或端口需单独授权。
            </FieldHint>
          </>
        ) : kind === "member" ? (
          <>
            <Choice
              label="结果接收对话"
              value={chatId}
              options={chatChoices}
              onChange={setChatId}
            />
            <div className="space-y-1.5">
              <Label htmlFor={`${fieldPrefix}-directory`}>只读目录（相对于设备根目录）</Label>
              <Input
                id={`${fieldPrefix}-directory`}
                value={directory}
                required
                placeholder="例如 reports，根目录填 ."
                onChange={(event) => setDirectory(event.target.value)}
              />
              {root}
              <FieldHint>
                授权包括所选目录及其子目录中的全部文件。
                {directory === "." && "当前选择了整个设备根目录。"}
              </FieldHint>
            </div>
          </>
        ) : (
          <>
            <Choice
              label="例行任务当前版本"
              value={routine ? routineId : ""}
              options={routines.map((item) => ({
                value: routineKey(item),
                label: `${item.name} · 第 ${item.revision} 版`,
              }))}
              onChange={(selected) => {
                setRoutineId(selected);
                setVia(undefined);
              }}
            />
            {choices.routines.error ? (
              <DeviceReadError error={choices.routines.error} onRetry={choices.routines.onRetry} />
            ) : bot && !choices.routines.data ? (
              <FieldHint>正在读取例行任务。</FieldHint>
            ) : bot && routines.length === 0 ? (
              <FieldHint>这个 Bot 没有可授权的当前版本。</FieldHint>
            ) : routineId && !routine ? (
              <FieldHint error>例行任务已变化，请重新选择当前版本。</FieldHint>
            ) : undefined}
            {routine && (
              <>
                <div className="space-y-1 wrap-anywhere text-body-sm">
                  <p className="text-label-md text-muted-foreground">任务指令</p>
                  <p className="max-h-28 overflow-y-auto whitespace-pre-wrap">
                    {routine.instruction}
                  </p>
                  <p>
                    结果发到「{chatChoices.find((item) => item.value === routine.chatId)?.label}」
                  </p>
                  {routine.document && (
                    <p>
                      维护文档「{routine.document.title}」
                      {routine.document.id && (
                        <code className="block text-mono-md">{routine.document.id}</code>
                      )}
                    </p>
                  )}
                  {routine.document?.paused && (
                    <FieldHint error>文档已移除，无法执行这条任务。</FieldHint>
                  )}
                </div>
                <Choice
                  label="触发方式"
                  value={via ?? ""}
                  options={routineDeviceTriggers(routine).map((value) => ({
                    value,
                    label: DEVICE_TRIGGER[value],
                  }))}
                  onChange={(value) => setVia(value as Via)}
                />
                {via === "schedule" && <FieldHint>{scheduleText(routine)}</FieldHint>}
                {via === "manual" && (
                  <FieldHint>团队成员手动触发这条任务时都可使用这份授权。</FieldHint>
                )}
                {via === "webhook" && (
                  <FieldHint>持有 webhook 链接的人都能触发这条任务，使用这份授权。</FieldHint>
                )}
              </>
            )}
            <Choice
              label="允许的操作"
              value={operation}
              options={[
                ...(read ? [{ value: "read", label: "读取一个固定文件" }] : []),
                ...(disk ? [{ value: "disk", label: "检查磁盘容量" }] : []),
              ]}
              onChange={(value) => setOperation(value as RoutineAction)}
            />
            {operation === "read" && (
              <div className="space-y-1.5">
                <Label htmlFor={`${fieldPrefix}-file`}>文件路径（相对于设备根目录）</Label>
                <Input
                  id={`${fieldPrefix}-file`}
                  required
                  value={filePath}
                  onChange={(event) => setFilePath(event.target.value)}
                />
                {root}
              </div>
            )}
          </>
        )}
        <div className="space-y-1.5">
          <Label htmlFor={`${fieldPrefix}-days`}>有效期（天，最多 {MAX_GRANT_DAYS} 天）</Label>
          <Input
            id={`${fieldPrefix}-days`}
            type="number"
            min={1}
            max={MAX_GRANT_DAYS}
            step={1}
            required
            value={days}
            onChange={(event) => setDays(event.target.value)}
          />
        </div>
      </fieldset>
      <p className="text-body-sm text-muted-foreground">
        {deviceReadNotice(
          kind === "routine" ? operation : kind === "member" ? "read" : "browser",
          "grant",
        )}
      </p>
      {act.error && <FieldHint error>没有添加授权：{act.error}</FieldHint>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={act.pending} onClick={close}>
          取消
        </Button>
        <Button
          type="submit"
          disabled={!bot || !model || !validDays || !validTarget || act.pending}
        >
          {act.pending ? "正在授权" : "授予持续权限"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** 设备至少开放一项支持持续授权的操作，才能添加授权。 */
export function DeviceGrantDialog({
  device,
  choices,
  onBot,
  onGrant,
}: {
  device: OwnedDevice;
  choices: { data?: GrantChoices | undefined; error?: string | undefined; onRetry: () => void };
  onBot: (botId: string) => void;
  onGrant: (body: DeviceGrantBody) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  if (
    device.paused ||
    !device.owner.enabled.some(
      (action) =>
        action === "read" ||
        action === "disk" ||
        (action === "browser" && device.owner.browserSites?.length),
    )
  )
    return null;
  const close = () => {
    setOpen(false);
    onBot("");
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setOpen(true);
        else close();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          添加授权
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>添加持续授权</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            选择「<bdi>{device.name}</bdi>」上的操作范围和结果去向。
          </DialogDescription>
        </DialogHeader>
        {choices.error ? (
          <DeviceReadError error={choices.error} onRetry={choices.onRetry} />
        ) : choices.data ? (
          <GrantFields
            key={device.owner.version}
            device={device}
            choices={choices.data}
            onBot={onBot}
            onGrant={onGrant}
            close={close}
          />
        ) : (
          <FieldHint>正在读取授权对象。</FieldHint>
        )}
      </DialogContent>
    </Dialog>
  );
}
