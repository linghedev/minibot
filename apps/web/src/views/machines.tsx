/**
 * 机器页（PRD P-3、N-1 ~ N-3、L-4、D-5）：机器列表、选中机器的台账和上面的 Bot、加机器的命令。
 * 选中哪台机器、哪个弹窗开着是本地状态；改名、移除、新建 Bot 交给外层。改名和移除的结果在各自的弹窗里显示。
 */
import { type SubmitEvent, useState } from "react";
import { Link } from "react-router";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { CopyField } from "#components/copy-field.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Page } from "#components/layout/layout.tsx";
import { Markdown } from "#components/markdown.tsx";
import { OnlineBadge, RunBadge } from "#components/status.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "#components/ui/alert-dialog.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardHeader, CardTitle } from "#components/ui/card.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#components/ui/dialog.tsx";
import { FieldHint, Input, Label } from "#components/ui/input.tsx";
import { schemaProblem } from "#lib/form.ts";
import type { AddCommands } from "#lib/machines/commands.ts";
import { formatTime } from "#lib/text/format.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { cn } from "#lib/utils.ts";
import { type Bot, type Machine, renameMachineBodySchema } from "@minibot/protocol/api";
import { zh } from "#lib/text/spacing.ts";

/** 「加一台机器」弹窗。复制命令到要加入的机器上执行即可。 */
function AddMachineDialog({
  commands,
  open,
  onOpenChange,
}: {
  commands: AddCommands;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>加一台机器</DialogTitle>
          <DialogDescription>
            在要加入的机器上执行下面的命令：下载这台机器对应的 runner
            可执行文件（单个文件，机器上不用装 Node），并把它注册成系统服务。只支持用 systemd 的
            Linux。
          </DialogDescription>
        </DialogHeader>
        <CopyField value={commands.binary} multiline />
        <div className="flex flex-col gap-1.5">
          <span className="text-label-md text-muted-foreground">
            已经装了 Node 22.19+ 的机器也可以用 npm，跑的是同一份代码：
          </span>
          <CopyField value={commands.npm} multiline />
        </div>
        <p className="text-body-sm text-muted-foreground">
          加入后它出现在机器列表里。上面还没有 Bot，在这一页给它新建一个。runner
          以执行命令的系统用户身份操作这台机器。
        </p>
      </DialogContent>
    </Dialog>
  );
}

function RenameDialog({
  machine,
  onRename,
  onClose,
}: {
  machine: Machine;
  onRename: (name: string) => Promise<unknown> | void;
  onClose: () => void;
}) {
  const [name, setName] = useState(machine.name);
  const rename = useAction(onRename);
  const problem = schemaProblem(renameMachineBodySchema.shape.name, name);
  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    if (problem || rename.pending) return;
    if (await rename.run(name.trim())) onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>给机器改名</DialogTitle>
            <DialogDescription>
              只改在 minibot 里显示的名字，不改这台机器的主机名。
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="machine-name">名称</Label>
            <Input
              id="machine-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={Boolean(problem)}
            />
            {problem && <FieldHint error>{problem}</FieldHint>}
            {rename.error && <FieldHint error>没有改名：{rename.error}</FieldHint>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" disabled={Boolean(problem) || rename.pending}>
              保存
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// 移除确认里的说明（PRD N-1、DESIGN.md「移除机器的确认」）：上面的 Bot 会变成没有机器、什么会保留；
// 在线的机器会被断开、runner 退出，执行中的任务记为失败；它的机器凭证作废，删掉 machine.json 再用加入密钥启动才能重新加入。
function RemoveText({ machine, bots }: { machine: Machine; bots: readonly Bot[] }) {
  return (
    <AlertDialogDescription>
      {bots.length > 0
        ? `它上面的 ${bots.length} 个 Bot（${bots.map((b) => `「${b.name}」`).join("")}）会变成「没有机器」，对话、记忆、例行任务、技能、连接、成果都保留，之后可以在它们的「设置」里换到别的机器。`
        : "它上面没有 Bot。"}
      {machine.online &&
        "它现在在线：server 会断开它，那台机器上的 runner 随即退出，正在执行的任务记为失败。"}
      机器本地的台账和工作日志不受影响。它的机器凭证随即作废；要让那台机器重新加入，在那台机器上删掉数据目录里的{" "}
      <code className="font-mono">machine.json</code>，再用加入密钥启动 runner，它会作为一台没有 Bot
      的新机器加入。
    </AlertDialogDescription>
  );
}

const botMood = (machine: Machine, bot: Bot) =>
  !machine.online ? "offline" : bot.running ? "working" : "idle";

/**
 * @param props.addCommands 加机器的两种命令
 * @param props.onRename 给机器改名。返回 Promise 时等它结束才关弹窗，被拒绝时在弹窗里显示它的原因
 * @param props.onRemove 移除机器，约定同 `onRename`
 * @param props.onNewBot 在某台机器上新建 Bot，参数是机器 id
 */
export function MachinesView({
  machines,
  bots,
  addCommands,
  now,
  onRename,
  onRemove,
  onNewBot,
}: {
  machines: readonly Machine[];
  bots: readonly Bot[];
  addCommands: AddCommands;
  now: number;
  onRename: (machineId: string, name: string) => Promise<unknown> | void;
  onRemove: (machineId: string) => Promise<unknown> | void;
  onNewBot: (machineId: string) => void;
}) {
  const paths = usePaths();
  const [selectedId, setSelectedId] = useState(machines[0]?.id);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<Machine>();
  const [removing, setRemoving] = useState<Machine>();
  const remove = useAction(onRemove);
  const selected = machines.find((m) => m.id === selectedId) ?? machines[0];
  const botsOn = (machineId: string) => bots.filter((b) => b.machineId === machineId);

  return (
    <Page
      title="机器"
      actions={
        <Button onClick={() => setAdding(true)}>
          <Icon name="plus" />
          加一台机器
        </Button>
      }
    >
      {/* relative：表头里 sr-only 的「操作」是绝对定位的，没有它会以页面为准撑出横向滚动条。 */}
      <Card className="relative overflow-x-auto p-1">
        {/* border-separate 才能让单元格的圆角生效，分隔线因此改画在单元格上。 */}
        <table className="w-full min-w-180 border-separate border-spacing-0 text-body-sm whitespace-nowrap">
          <thead>
            <tr className="text-left text-label-md text-muted-foreground">
              <th className="border-b px-3 py-2 font-normal">机器</th>
              <th className="border-b px-3 py-2 font-normal">状态</th>
              <th className="border-b px-3 py-2 font-normal">系统</th>
              <th className="border-b px-3 py-2 font-normal">上面的 Bot</th>
              <th className="border-b px-3 py-2 font-normal">最近任务</th>
              <th className="border-b px-3 py-2">
                <span className="sr-only">操作</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {machines.map((m) => {
              const last = m.lastRun;
              const selectedRow = m.id === selected?.id;
              // 行底色放在单元格上，首尾单元格带圆角，和卡片内圆角对齐。
              const cell = cn(
                "border-b px-3 py-2.5 first:rounded-l-lg last:rounded-r-lg",
                selectedRow ? "bg-accent" : "group-hover:bg-accent",
              );
              return (
                <tr
                  key={m.id}
                  onClick={() => setSelectedId(m.id)}
                  aria-selected={selectedRow}
                  className="group cursor-pointer last:*:border-0"
                >
                  <td className={cell}>
                    <span className="font-medium">{m.name}</span>
                    {m.isHost && (
                      <span className="ml-2 text-label-sm text-muted-foreground">server 自带</span>
                    )}
                  </td>
                  <td className={cell}>
                    <OnlineBadge online={m.online} />
                    {!m.online && (
                      <span className="ml-2 text-label-sm text-muted-foreground">
                        最后在线 {formatTime(m.lastSeenAt, now)}
                      </span>
                    )}
                  </td>
                  <td className={cell}>
                    {m.os}
                    <span className="block text-label-sm text-muted-foreground">
                      {m.arch} · runner {m.runnerVersion}
                    </span>
                  </td>
                  <td className={cell}>
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      {botsOn(m.id).map((b) => (
                        <Link
                          key={b.id}
                          to={paths.bot(b.id)}
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1.5 hover:underline"
                        >
                          <BotAvatar id={b.id} size={20} mood={botMood(m, b)} />
                          {b.name}
                        </Link>
                      ))}
                    </div>
                  </td>
                  <td className={cell}>
                    {last ? (
                      <span className="flex items-center gap-2">
                        <RunBadge status={last.status} />
                        <span className="text-label-sm text-muted-foreground">
                          {formatTime(last.at, now)}
                        </span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">还没有</span>
                    )}
                    {m.running > 0 && (
                      <span className="block text-label-sm text-muted-foreground">
                        {m.running} 个任务执行中
                      </span>
                    )}
                  </td>
                  <td className={cell}>
                    <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                      <Button variant="ghost" size="sm" onClick={() => onNewBot(m.id)}>
                        <Icon name="plus" />
                        新建 Bot
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setRenaming(m)}>
                        改名
                      </Button>
                      {!m.isHost && (
                        <Button variant="destructive" size="sm" onClick={() => setRemoving(m)}>
                          移除
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      {selected && (
        // 窄屏时只有一列：写成 `grid-cols-1`（`minmax(0,1fr)`），否则台账里的长行会把这一列撑得比屏幕还宽。
        <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Card>
            <CardHeader>
              <CardTitle>{zh`${selected.name}的台账`}</CardTitle>
              <span className="ml-auto text-label-sm text-muted-foreground">
                {selected.ledgerSyncedAt
                  ? `同步于 ${formatTime(selected.ledgerSyncedAt, now)}`
                  : "还没有同步"}
              </span>
            </CardHeader>
            <p className="text-label-sm text-muted-foreground">Bot 装软件或改配置后会更新它。</p>
            {selected.ledger.trim() ? (
              <Markdown text={selected.ledger} className="text-body-sm" />
            ) : (
              <p className="text-body-sm text-muted-foreground">
                还没有内容。这台机器上的 Bot 第一次执行任务时会写下初稿，之后同步到这里。
              </p>
            )}
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>这台机器上的 Bot</CardTitle>
              <Button
                variant="outline"
                size="sm"
                className="ml-auto"
                onClick={() => onNewBot(selected.id)}
              >
                <Icon name="plus" />
                在这台机器上新建 Bot
              </Button>
            </CardHeader>
            {botsOn(selected.id).length === 0 && (
              <p className="text-body-sm text-muted-foreground">
                这台机器上还没有 Bot 在干活。在这里新建一个，或者在别的 Bot 的「设置」里把它换过来。
              </p>
            )}
            <ul className="flex flex-col">
              {botsOn(selected.id).map((b) => (
                <li key={b.id}>
                  <Link
                    to={paths.bot(b.id)}
                    className="flex items-center gap-3 rounded-lg p-2 hover:bg-accent"
                  >
                    <BotAvatar id={b.id} size={36} mood={botMood(selected, b)} />
                    <span className="min-w-0">
                      <span className="block text-label-lg">{b.name}</span>
                      <span className="block truncate text-label-sm text-muted-foreground">
                        {b.prompt || "没有写职责说明"}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      <AddMachineDialog commands={addCommands} open={adding} onOpenChange={setAdding} />
      {renaming && (
        <RenameDialog
          key={renaming.id}
          machine={renaming}
          onRename={(name) => onRename(renaming.id, name)}
          onClose={() => setRenaming(undefined)}
        />
      )}
      <AlertDialog
        open={Boolean(removing)}
        onOpenChange={(open) => {
          if (open) return;
          setRemoving(undefined);
          remove.reset();
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>移除「{removing?.name}」？</AlertDialogTitle>
          {removing && <RemoveText machine={removing} bots={botsOn(removing.id)} />}
          {remove.error && <FieldHint error>没有移除：{remove.error}</FieldHint>}
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={remove.pending}
              onClick={async (e) => {
                // 等移除有了结果再关：失败时原因要显示在这个弹窗里。
                e.preventDefault();
                if (removing && (await remove.run(removing.id))) setRemoving(undefined);
              }}
            >
              移除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  );
}
