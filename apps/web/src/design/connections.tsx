/**
 * 设计稿里连接（D5）的假数据和组件一览：团队设置「连接」用的连接列表，以及对话里凭证卡片的几种样子、填完之后的那一行、
 * `mcp` 的事件行和连接工具的调用。填凭证是假的：等一会儿就算保存成功，卡片的样子不变。正式页面不引用这里。
 */
import { EventLine } from "#components/chat/parts.tsx";
import { WorkLog } from "#components/chat/work-log.tsx";
import { SecretCard, SecretFilledLine } from "#components/chat/secret-card.tsx";
import { Card } from "#components/ui/card.tsx";
import { connectionEventText } from "#lib/connections/connections.ts";
import type { Connection, Part } from "@minibot/protocol/api";

const HOUR = 3600_000;
const now = Date.now();

const tools = (names: [string, string][]) =>
  names.map(([name, description]) => ({ name, description, modelName: `mcp__x__${name}` }));

/** 团队设置「连接」的假数据：团队共享的两条（一条已连上、一条等待凭证），file-server 和活动策划 各自的几条。 */
export const DESIGN_CONNECTIONS: Connection[] = [
  {
    id: "cn-github",
    name: "github",
    owner: { kind: "team" },
    transport: {
      url: "https://api.githubcopilot.com/mcp/",
      headers: { Authorization: "Bearer ${secret:GITHUB_TOKEN}" },
    },
    enabled: true,
    status: "connected",
    secrets: [{ name: "GITHUB_TOKEN", filled: true, filledBy: "li", filledAt: now - 3 * HOUR }],
    tools: tools([
      ["create_issue", "在仓库里新建一个 issue"],
      ["list_pull_requests", "列出仓库的 pull request"],
      ["get_file_contents", "读取仓库里一个文件的内容"],
    ]),
    updatedAt: now - 3 * HOUR,
  },
  {
    id: "cn-grafana",
    name: "grafana",
    owner: { kind: "team" },
    transport: {
      url: "https://grafana.example.com/api/mcp",
      headers: { Authorization: "Bearer ${secret:GRAFANA_TOKEN}" },
    },
    enabled: true,
    status: "waiting",
    secrets: [{ name: "GRAFANA_TOKEN", filled: false }],
    tools: [],
    card: { chatId: "g-patrol", messageId: "m-none" },
    updatedAt: now - HOUR,
  },
  {
    id: "cn-fs",
    name: "files",
    owner: { kind: "bot", botId: "bot-fs-26" },
    transport: {
      url: "http://file-server.lan:8931/mcp",
      headers: {},
    },
    enabled: true,
    status: "error",
    error: "连接断开：连不上 file-server.lan:8931（拒绝连接）",
    secrets: [],
    tools: tools([["read_file", "读一个文件"]]),
    updatedAt: now - 5 * HOUR,
  },
  {
    id: "cn-pg",
    name: "postgres",
    owner: { kind: "bot", botId: "bot-db-4" },
    transport: {
      url: "https://pg-mcp.example.com/mcp",
      headers: { Authorization: "Bearer ${secret:PG_TOKEN}" },
    },
    enabled: false,
    status: "disabled",
    secrets: [{ name: "PG_TOKEN", filled: true, filledBy: "wang", filledAt: now - 30 * HOUR }],
    tools: tools([
      ["execute_sql", "执行一条只读的 SQL"],
      ["analyze_query_indexes", "分析查询用到的索引"],
    ]),
    updatedAt: now - 2 * HOUR,
  },
];

const card = (state: "waiting" | "filled" | "void"): Extract<Part, { kind: "secret" }> => ({
  kind: "secret",
  connectionId: "cn-github",
  connection: "github",
  name: "GITHUB_TOKEN",
  hint: "在 https://github.com/settings/tokens 生成一个 fine-grained token，要 Issues 和 Pull requests 的读写权限。",
  state,
  ...(state === "filled" && { filledBy: "li", filledAt: now - 600_000 }),
});

const added: Extract<Part, { kind: "tool" }> = {
  kind: "tool",
  id: "x1",
  tool: "mcp",
  target: "add github",
  state: "ok",
  output: "已添加团队共享的连接 github。",
  connection: { action: "add", name: "github", owner: { kind: "team" } },
};

/**
 * 设计稿里保存一条凭证：等一会儿就算成功。正式版保存后由 server 的事件把卡片改成「已填写」，设计稿里卡片不变。
 */
export const designFillSecret = () => new Promise<void>((resolve) => setTimeout(resolve, 400));

/**
 * 组件一览里「连接」一组：事件行、凭证卡片的几种样子（不再需要的分连接还在和已删除两种）、填完之后的那一行、连接工具的调用。
 */
export function ConnectionParts() {
  return (
    <Card className="gap-2">
      <EventLine icon="plug">{connectionEventText(added)}</EventLine>
      <SecretCard part={card("waiting")} onFill={designFillSecret} />
      <SecretCard part={card("filled")} filledBy="小李" onFill={designFillSecret} />
      <SecretCard part={card("void")} connectionExists onFill={designFillSecret} />
      <SecretCard part={card("void")} connectionExists={false} onFill={designFillSecret} />
      <SecretFilledLine
        part={{
          kind: "secret-filled",
          memberId: "li",
          connectionId: "cn-github",
          connection: "github",
          name: "GITHUB_TOKEN",
          result: { ok: true, tools: 12 },
        }}
        memberName="小李"
      />
      <SecretFilledLine
        part={{
          kind: "secret-filled",
          memberId: "li",
          connectionId: "cn-github",
          connection: "github",
          name: "GITHUB_TOKEN",
          result: { ok: false, error: "鉴权失败（HTTP 401）" },
        }}
        memberName="小李"
      />
      <WorkLog
        run={{ id: "connection-demo", status: "succeeded", startedAt: now - 48_000, endedAt: now }}
        steps={[
          {
            kind: "tool",
            id: "x2",
            tool: "mcp__github__create_issue",
            target:
              '{"owner":"acme","repo":"ops","title":"备份脚本在 2 号盘满时失败","body":"每晚 02:00 的备份在 /mnt/backup 写满后退出码 1……"}',
            mcp: { connectionId: "cn-github", connection: "github", tool: "create_issue" },
            state: "ok",
            output: "已创建 issue #128：https://github.com/acme/ops/issues/128",
          },
          {
            kind: "tool",
            id: "x3",
            tool: "mcp",
            target: "reconnect grafana",
            state: "ok",
            output: "已重新连接 grafana。连接 grafana 在等待凭证：GRAFANA_TOKEN。",
          },
        ]}
      />
    </Card>
  );
}
