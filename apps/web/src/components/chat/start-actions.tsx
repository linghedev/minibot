/**
 * 空状态中的快捷入口。Bot 详情直接回到对应的对话，团队页面先选 Bot。这里只预填草稿，文件由成员明确选择后才上传。
 */
import type { Bot, HostedApp } from "@minibot/protocol/api";
import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "#components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#components/ui/dropdown-menu.tsx";
import { usePaths } from "#lib/paths.ts";
import { cn } from "#lib/utils.ts";
import { useChatEntry } from "./session.tsx";

const actions = {
  apps: [["让 Bot 创建", "请帮我开发一个团队应用，先生成预览，等我确认后再发布。我想要"]],
  routines: [
    ["创建例行任务", "请创建一个例行任务，执行时间和内容是："],
    ["从模板开始", "每个工作日 9 点提醒我整理待办，并列出今天需要跟进的事项。"],
  ],
  deliverables: [
    ["生成第一份报告", "请根据这次对话整理一份报告，列出结论、待办和负责人，写成文件交给我。"],
    ["用附件生成报告", "请根据附件整理一份报告，写成文件交给我。"],
  ],
  skills: [
    ["安装技能", "请从以下地址安装技能："],
    ["从对话创建", "请把刚才的做法整理成一项可复用的技能并保存。"],
  ],
  connections: [["添加连接", "请帮我添加连接，需要凭证时请提供凭证卡片。要连接的服务是："]],
  memory: [["让 Bot 记住", "请记住以下内容："]],
  team: [["添加团队记忆", "请把以下内容写入团队记忆："]],
} as const;

/** 从团队页面进入时，多个 Bot 必须由成员选择。 */
export function StartActions({
  kind,
  bot,
  app,
}: {
  kind: keyof typeof actions;
  bot?: Bot | undefined;
  app?: Pick<HostedApp, "id" | "slug">;
}) {
  const { bots, onNewBot, upload, get } = useChatEntry();
  const paths = usePaths();
  const navigate = useNavigate();
  const picker = useRef<HTMLInputElement>(null);
  const target = useRef<Bot | undefined>(undefined);
  const [error, setError] = useState("");
  if (!bot && !bots) return null;
  if (!bot && !bots?.length)
    return (
      <div className={app ? "max-md:[&_button]:h-10" : "mt-3"}>
        <Button variant="outline" size="sm" onClick={onNewBot}>
          新建 Bot
        </Button>
      </div>
    );
  const start = (chosen: Bot, label: string, text: string, files?: File[]) => {
    if (label === actions.deliverables[1][0] && !files) {
      target.current = chosen;
      picker.current?.click();
      return;
    }
    const draft = get(chosen.chatId).draft;
    if (!draft.prepare(label, text)) {
      setError("这条对话正在发送消息，请稍后再试。");
      return;
    }
    if (files) draft.attach(files, upload);
    void navigate(paths.bot(chosen.id));
  };
  const current = bot ?? (bots?.length === 1 ? bots[0] : undefined);
  const choices = app
    ? [
        [
          "让 Bot 修改",
          `请先读取应用 ${app.slug}（ID ${app.id}），按以下要求修改并生成新预览，等我确认后再发布。我要修改`,
        ] as const,
      ]
    : actions[kind];
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-2 text-foreground in-[.text-center]:justify-center",
        !app && "mt-3",
        kind === "apps" && "max-md:[&_button]:h-10",
      )}
    >
      {choices.map(([label, text]) =>
        current ? (
          <Button
            key={label}
            size="sm"
            variant="outline"
            onClick={() => start(current, label, text)}
          >
            {label}
          </Button>
        ) : (
          <DropdownMenu key={label}>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline">
                {label}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent aria-label="选择 Bot">
              {bots?.map((b) => (
                <DropdownMenuItem key={b.id} onSelect={() => start(b, label, text)}>
                  {b.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      )}
      {kind === "deliverables" && (
        <input
          ref={picker}
          type="file"
          hidden
          multiple
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = "";
            if (target.current && files.length)
              start(target.current, ...actions.deliverables[1], files);
          }}
        />
      )}
      {error && (
        <p className="text-label-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
