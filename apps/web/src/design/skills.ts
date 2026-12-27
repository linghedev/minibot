/**
 * 设计稿里技能（D4）的假数据：几条团队共享的和 Bot 自己的技能、它们的详情和文本文件的内容。
 * 团队设置「技能」和 Bot 详情「自己的技能」由 `app.tsx` 从这里取出要显示的那部分，交给和正式版同一套界面。
 */
import type { Skill, SkillDetail, SkillFileContent } from "@minibot/protocol/api";

const hour = 3600_000;

const PG_MD = `# 查 PostgreSQL 的慢查询

1. 确认 \`pg_stat_statements\` 已经启用：\`psql -c "select * from pg_extension"\`。
2. 运行 \`scripts/top-queries.sh\`，列出总耗时最长的 20 条。
3. 对排在前面的语句 \`explain (analyze, buffers)\`，看是不是缺索引。
4. 结论写成报告，用 deliver 交付；回复里只说最慢的是哪几条、建议怎么改。

需要调参数时先读 [references/tuning.md](references/tuning.md)。
`;

const TOP_SH = `#!/bin/sh
# 列出总耗时最长的 20 条语句
psql -X -c "select round(total_exec_time) as ms, calls, left(query, 120) as query
  from pg_stat_statements order by total_exec_time desc limit 20"
`;

function skill(
  id: string,
  name: string,
  description: string,
  owner: Skill["owner"],
  files: [string, number, boolean][],
  updatedBy: string,
  ago: number,
): Skill {
  return {
    id,
    name,
    description,
    owner,
    files: files.map(([path, size, text]) => ({ path, size, text })),
    size: files.reduce((sum, [, size]) => sum + size, 0),
    updatedAt: Date.now() - ago,
    updatedBy,
  };
}

function fixtures(): {
  list: Skill[];
  details: SkillDetail[];
  files: { id: string; content: SkillFileContent }[];
} {
  const list: Skill[] = [
    skill(
      "s-pg",
      "pg-slow-query",
      "查 PostgreSQL 的慢查询并给出索引建议。数据库变慢、接口超时、CPU 被 postgres 占满时用。",
      { kind: "team" },
      [
        ["SKILL.md", 612, true],
        ["references/tuning.md", 4_210, true],
        ["scripts/top-queries.sh", 178, true],
        ["assets/report-template.xlsx", 14_002, false],
      ],
      "bot-db-4",
      26 * hour,
    ),
    skill(
      "s-log",
      "log-tail",
      "按服务名找到日志并看最近的报错。",
      { kind: "team" },
      [
        ["SKILL.md", 402, true],
        ["scripts/tail.sh", 96, true],
      ],
      "bot-fs-26",
      3 * hour,
    ),
    skill(
      "s-disk",
      "disk-top",
      "列出一个目录下最大的文件和目录，磁盘快满时用。",
      { kind: "bot", botId: "bot-fs-26" },
      [
        ["SKILL.md", 380, true],
        ["scripts/top.sh", 120, true],
      ],
      "bot-fs-26",
      0.5 * hour,
    ),
    skill(
      "s-backup",
      "backup-verify",
      "检查昨晚的备份是否完整：文件数、大小和校验和都和清单对得上，对不上时找出是哪一份。",
      { kind: "bot", botId: "bot-backup-23" },
      [["SKILL.md", 820, true]],
      "bot-backup-23",
      50 * hour,
    ),
  ];
  const details: SkillDetail[] = list.map((s) => ({
    ...s,
    frontmatter:
      s.id === "s-pg"
        ? `name: pg-slow-query\ndescription: >\n  ${s.description}\nlicense: Apache-2.0\ncompatibility: 需要 psql 和 pg_stat_statements\nmetadata:\n  author: ops\n  version: "1.2"`
        : `name: ${s.name}\ndescription: ${s.description}`,
    body: s.id === "s-pg" ? PG_MD : `# ${s.name}\n\n${s.description}\n`,
  }));
  const known: Record<string, string> = {
    "scripts/top-queries.sh": TOP_SH,
    "references/tuning.md":
      "# 调参数\n\n- shared_buffers：内存的 1/4\n- work_mem：先看排序是不是落盘\n",
  };
  // 每个文件都放一份内容，设计稿里点开哪一行都不用请求 server。
  const files = list.flatMap((s) =>
    s.files.map((f) => {
      const md = details.find((d) => d.id === s.id)!;
      const text =
        f.path === "SKILL.md"
          ? `---\n${md.frontmatter}\n---\n${md.body}`
          : (known[f.path] ?? "#!/bin/sh\necho 示例\n");
      const content: SkillFileContent = f.text
        ? { path: f.path, size: f.size, text }
        : { path: f.path, size: f.size };
      return { id: s.id, content };
    }),
  );
  return { list, details, files };
}

/**
 * 设计稿里的全部技能（`list`）、每条的详情（`details`），以及每条技能里每个文件的内容（`files`，按技能 id 和路径找）。
 * 时间按打开设计稿的时刻往前推。
 */
export const DESIGN_SKILLS = fixtures();
