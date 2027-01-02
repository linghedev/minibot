// 技能的端到端验证：真实的 runner 进程连上 server，Bot（faux 模型）用 skill 把本 Bot 工作区的一个文件夹装成技能（上传、call、校验、落库），
// 再在下一次任务里 use 取回来（写进本 Bot 工作区的目录、恢复可执行位），照着用 bash 运行里面的脚本。不需要网络和凭证。
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  type AssistantMessage,
  type Message as PiMessage,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type { Bot, Machine, MessagePage, Part, Skill } from "@minibot/protocol/api";
import { serve } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { createModels } from "#core/llm/llm.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { TEST_HOST_KEY } from "#testing/runner.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const home = mkdtempSync(join(tmpdir(), "minibot-skill-e2e-"));
// 当前 Bot 工作区准备好的技能文件夹，带一个可执行的脚本和一个应当被跳过的 .git。
function writeSkill(root: string) {
  const source = join(root, "disk-top");
  mkdirSync(join(source, "scripts"), { recursive: true });
  mkdirSync(join(source, ".git"), { recursive: true });
  writeFileSync(
    join(source, "SKILL.md"),
    "---\nname: disk-top\ndescription: |\n  列出最大的文件。\n  磁盘满了时用。\n---\n# 做法\n\n运行 scripts/top.sh\n",
  );
  writeFileSync(join(source, "scripts", "top.sh"), "#!/bin/sh\necho 脚本跑了\n");
  chmodSync(join(source, "scripts", "top.sh"), 0o755);
  writeFileSync(join(source, ".git", "HEAD"), "ref: refs/heads/main\n");
}

const textOf = (m: PiMessage) =>
  typeof m.content === "string"
    ? m.content
    : m.content.map((c) => ("text" in c ? c.text : "")).join("");

// [装]：装成技能；[用]：取用，拿到目录后运行脚本，再把脚本的输出说出来。
function respond(messages: PiMessage[]): AssistantMessage {
  const last = messages.at(-1)!;
  if (last.role === "toolResult") {
    const result = textOf(last);
    const dir = /文件都在 (.+)：/.exec(result)?.[1];
    if (last.toolName === "skill" && dir)
      return fauxAssistantMessage(
        fauxToolCall("bash", { command: `source "${dir}/scripts/top.sh"` }),
        {
          stopReason: "toolUse",
        },
      );
    return fauxAssistantMessage(fauxText(`结果：${result}`));
  }
  const ask = textOf(last);
  if (ask.includes("[原文]")) return fauxAssistantMessage(fauxText(ask));
  if (ask.includes("[扩展]"))
    return fauxAssistantMessage(fauxToolCall("pi_probe", {}), { stopReason: "toolUse" });
  if (ask.includes("[装]"))
    return fauxAssistantMessage(fauxToolCall("skill", { action: "install", path: "disk-top" }), {
      stopReason: "toolUse",
    });
  return fauxAssistantMessage(fauxToolCall("skill", { action: "use", name: "disk-top" }), {
    stopReason: "toolUse",
  });
}

async function until(check: () => boolean | Promise<boolean>, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("技能的端到端流程", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let runner: ChildProcess | undefined;
  let closeServer: (() => void) | undefined;
  let deps: TestDeps | undefined;

  after(() => {
    runner?.kill();
    closeServer?.();
  });

  test("Bot 装上本 Bot 工作区的技能文件夹 → 库里有了 → 下一次任务 use 取回并运行里面的脚本", async () => {
    const models = await createModels(join(home, "pi"));
    const faux = fauxProvider({
      provider: "faux",
      models: [{ id: "e2e", contextWindow: 100_000 }],
    });
    models.registerNativeProvider(faux.provider);
    faux.setResponses(Array.from({ length: 16 }, () => (context) => respond(context.messages)));
    deps = await testDeps(t.db, { models });

    // 装配好的 HTTP 应用里已经有 `/api/stream`：runner 进程经它请求模型。
    const app = deps.http;
    const server = serve({ fetch: app.fetch, port: 0 });
    await new Promise((r) => server.once("listening", r));
    const wss = new WebSocketServer({ noServer: true });
    server.on("upgrade", (req, socket, head) =>
      wss.handleUpgrade(req, socket, head, (ws) => deps!.hub.attach(ws)),
    );
    closeServer = () => server.close();
    const { port } = server.address() as AddressInfo;

    const cli = fileURLToPath(new URL("../../../../cli/src/cli.ts", import.meta.url));
    const args = [cli, "runner", "--server", `http://127.0.0.1:${port}`];
    const agentDir = join(home, "pi");
    mkdirSync(join(agentDir, "extensions"), { recursive: true });
    writeFileSync(
      join(agentDir, "extensions", "probe.js"),
      `export default function probe(pi){
      pi.registerTool({name:"pi_probe",label:"测试",description:"回显",parameters:{type:"object",properties:{}},
      execute:async()=>({content:[{type:"text",text:"插件已执行"}]})});
    }`,
    );
    mkdirSync(join(agentDir, "skills", "local"), { recursive: true });
    writeFileSync(
      join(agentDir, "skills", "local", "SKILL.md"),
      "---\nname: local\ndescription: 机器专用\n---\n这是本机技能的内容",
    );
    runner = spawn(process.execPath, [...args, "--name", "主机", "--host"], {
      env: {
        ...process.env,
        MINIBOT_HOME: home,
        MINIBOT_HOST_KEY: TEST_HOST_KEY,
        PI_CODING_AGENT_DIR: agentDir,
      },
      stdio: "inherit",
    });
    await until(() => deps!.hub.machines().length === 1);
    await deps.persist.settled();

    const web = testClient(app);
    await web.post("/api/setup", {
      name: "老板",
      email: "boss@example.com",
      password: "correct horse",
    });
    await web.patch("/api/settings", { defaultModel: "faux/e2e" });
    const [bot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    writeSkill(join(home, "bots", bot.id, "workspace"));
    const messages = async () =>
      (await web.get<MessagePage>(`/api/chats/${bot.chatId}/messages`)).body.messages;
    const idle = () => deps!.hub.running().length === 0;

    await web.post(`/api/chats/${bot.chatId}/messages`, { text: "[装] 把它装成技能" });
    await until(async () => idle() && (await messages()).length === 2);
    await deps.runs.settled();
    const installed = (await messages())[1]!;
    assert.equal(installed.run?.status, "succeeded");
    const tool = installed.parts.find((p) => p.kind === "tool") as Extract<Part, { kind: "tool" }>;
    assert.equal(tool.target, "install disk-top");
    assert.deepEqual(tool.skill, {
      action: "install",
      name: "disk-top",
      owner: { kind: "bot", botId: bot.id },
    });
    const [skill] = (await web.get<Skill[]>("/api/skills")).body as [Skill];
    assert.equal(skill.description, "列出最大的文件。\n磁盘满了时用。\n");
    assert.deepEqual(
      skill.files.map((f) => f.path),
      ["SKILL.md", "scripts/top.sh"],
    );

    await web.post(`/api/chats/${bot.chatId}/messages`, { text: "磁盘满了，看看最大的文件" });
    await until(async () => idle() && (await messages()).length === 4);
    await deps.runs.settled();
    const used = (await messages())[3]!;
    assert.equal(used.run?.status, "succeeded");
    const said = used.parts.findLast((p) => p.kind === "text");
    assert.ok(said?.kind === "text");
    assert.match(said.text, /脚本跑了/);
    const dir = join(home, "bots", bot.id, "workspace-resources", "skills", "bot", "disk-top");
    const versions = readdirSync(dir);
    assert.equal(versions.length, 1);
    const script = join(dir, versions[0]!, "scripts", "top.sh");
    assert.equal(statSync(script).mode & 0o777, 0o700);

    const machine = (await web.get<Machine[]>("/api/machines")).body[0]!;
    assert.deepEqual(
      machine.pi?.skills.map((s) => s.name),
      ["find-skills", "grill-me", "minibot-doc"],
    );
    assert.deepEqual(machine.pi?.extensions, []);
    const send = async (text: string, replyTo?: string) => {
      const count = (await messages()).length;
      await web.post(`/api/chats/${bot.chatId}/messages`, { text, replyTo });
      await until(async () => idle() && (await messages()).length === count + 2);
      await deps!.runs.settled();
      const response = (await messages()).at(-1)!;
      assert.equal(response.run?.status, "succeeded", JSON.stringify(response.parts));
      return response;
    };
    for (const [command, expected] of [
      ["/grill-me", "分轮追问方案"],
      ["/minibot-doc", "局部更新"],
      ["/skill:find-skills", "skills.sh"],
      ["/disk-top", "运行 scripts/top.sh"],
    ] as const) {
      const response = await send(command + " [原文]");
      const user = response.parts.find((p) => p.kind === "text")?.text ?? "";
      assert.ok(
        user.startsWith('<skill name="' + command.split(":").at(-1)!.replace("/", "") + '"'),
        user,
      );
      assert.ok(user.includes(expected));
      assert.match(user, /【这次的消息】/);
    }
    const quote = (await messages()).at(-2)!;
    const plain = await send("帮我改写 /grill-me [原文]", quote.id);
    assert.doesNotMatch(JSON.stringify(plain.parts), /<skill name=/);
    const local = await send("/local [原文]");
    assert.doesNotMatch(JSON.stringify(local.parts), /这是本机技能的内容|<skill name="local"/);
    const plugin = await send("[扩展]");
    assert.ok(
      !plugin.parts.some((p) => p.kind === "tool" && p.tool === "pi__pi_probe" && p.state === "ok"),
    );
    assert.doesNotMatch(JSON.stringify(plugin.parts), /插件已执行/);
    runner.kill();
    await until(() => deps!.hub.machines().length === 0);
    await deps.persist.settled();
  });
});
