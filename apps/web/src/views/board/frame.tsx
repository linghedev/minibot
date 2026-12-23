/**
 * 看板（D6）的外框：标题和四个标签（记忆 / 技能 / 连接 / 成果）。没有新建、修改的按钮，不用再写一句「只能看」。
 * 四个标签是四个地址，和 Bot 页的标签一样用 NavLink。每个标签的内容在同目录各自的文件里。
 */
import type { ReactNode } from "react";
import { NavLink } from "react-router";
import { Page } from "#components/layout/layout.tsx";
import { type BoardTab, usePaths } from "#lib/paths.ts";

const TABS: { tab: BoardTab; label: string }[] = [
  { tab: "memory", label: "记忆" },
  { tab: "skills", label: "技能" },
  { tab: "connections", label: "连接" },
  { tab: "deliverables", label: "成果" },
];

const tabClass =
  "inline-flex h-7 items-center rounded-full px-3 text-label-md font-medium whitespace-nowrap text-muted-foreground hover:text-foreground aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:ring-1 aria-[current=page]:ring-border";

/**
 * 看板的一页：外框加当前标签的内容。
 * @param props.children 当前标签的内容
 */
export function BoardFrame({ children }: { children: ReactNode }) {
  const paths = usePaths();
  return (
    <Page title="看板">
      {/* 标题下面是分段控件（DESIGN.md「看板」）。窄屏下横向滚动，不换行。 */}
      <div className="-mt-2 max-w-full overflow-x-auto">
        <nav aria-label="看板" className="flex w-fit gap-0.5 rounded-full bg-muted p-0.75">
          {TABS.map(({ tab, label }) => (
            <NavLink key={tab} end={tab === "memory"} to={paths.board(tab)} className={tabClass}>
              {label}
            </NavLink>
          ))}
        </nav>
      </div>
      {children}
    </Page>
  );
}
