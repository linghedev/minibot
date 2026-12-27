/**
 * runner 进程的入口：解析命令行参数，处理 `pi`、`--version` 和 `--install-service`，读出这台机器的机器 id 和机器凭证，
 * 建好和 server 的连接（`connection/`）、处理任务的部分（`jobs/`），开始连接。
 * 收到终止信号时先停掉执行中的任务再退出。
 */
import { hostname } from "node:os";
import { parseArgs } from "node:util";
// 版本号取自本包的 package.json：Node 直接读它，tsdown 和 bun build 在构建时把它打进产物，三种运行方式得到同一个值。
import pkg from "#package.json" with { type: "json" };
import { workspaceServerUrl } from "#cli/workspace-url.ts";
import { runnerArgs } from "#cli/launch.ts";
import { missingKeyHint } from "#cli/reject.ts";
import { installRunnerService, REJECTED_EXIT_CODE } from "#cli/service.ts";
import { createConnection } from "#connection/connection.ts";
import { loadPiResources, managePiPackages } from "#jobs/pi.ts";
import { createJobs } from "#jobs/jobs.ts";
import { openRecovery } from "#jobs/recovery.ts";
import { dataDir, loadMachine, machineFile } from "#machine/home.ts";

const args = runnerArgs();
const workspaceKey = process.env.MINIBOT_WORKSPACE_KEY || undefined;
if (args[0] === "pi") {
  delete process.env.MINIBOT_WORKSPACE_KEY;
  delete process.env.MINIBOT_JOIN_KEY;
  try {
    console.log(await managePiPackages(args.slice(1)));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  process.exit(0);
}
const { values, tokens } = parseArgs({
  args,
  tokens: true,
  options: {
    server: { type: "string" },
    // 兼容旧命令行，额外工作环境不会用团队密钥取得授权。
    key: { type: "string" },
    name: { type: "string", default: hostname() },
    host: { type: "boolean", default: false },
    "install-service": { type: "boolean", default: false },
    "service-user": { type: "string" },
    version: { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});
if (values.help) {
  console.log(
    "工作环境：minibot runner --server URL [--name 名称] [--install-service]。首次登记请配置 MINIBOT_WORKSPACE_KEY。\n设备配对：minibot runner device --help",
  );
  process.exit(0);
}
if (values.version) {
  console.log(pkg.version);
  process.exit(0);
}
if (!values.server) {
  console.error(
    "缺少 --server。用法：--server URL [--name 工作环境名] [--install-service]，额外工作环境请配置 MINIBOT_WORKSPACE_KEY。",
  );
  process.exit(1);
}
let serverUrl: string;
try {
  serverUrl = workspaceServerUrl(values.server, values.host);
} catch (error) {
  console.error("runner:", (error as Error).message);
  process.exit(REJECTED_EXIT_CODE);
}
if (values["install-service"]) {
  if (values.host || values.key !== undefined) {
    console.error("工作环境服务不接受 --host 或 --key。首次登记请设置 MINIBOT_WORKSPACE_KEY。");
    process.exit(REJECTED_EXIT_CODE);
  }
  const named = tokens.some((t) => t.kind === "option" && t.name === "name");
  process.exit(
    await installRunnerService({
      serverUrl,
      workspaceKey,
      name: named ? values.name : undefined,
      user: values["service-user"],
    }),
  );
}
const joinKey = values.key ?? (values.host ? (process.env.MINIBOT_JOIN_KEY ?? "") : "");
delete process.env.MINIBOT_WORKSPACE_KEY;
delete process.env.MINIBOT_JOIN_KEY;
const site = values.host ? "host" : serverUrl;
const machine = await loadMachine(site).catch(() => {
  console.error(
    `runner: 无法使用 ${machineFile}。请检查 Server 地址、文件权限和工作环境身份，必要时恢复原数据目录。`,
  );
  process.exit(REJECTED_EXIT_CODE);
});
if (machine.unbound && !values.host && !workspaceKey) {
  console.error(
    "runner: 旧工作环境升级需要核对 Server 地址，并由部署者配置 MINIBOT_WORKSPACE_KEY。",
  );
  process.exit(REJECTED_EXIT_CODE);
}
if (!machine.credential && !joinKey && !workspaceKey) {
  console.error(`runner: ${missingKeyHint(machineFile)}`);
  process.exit(REJECTED_EXIT_CODE);
}

const pi = await loadPiResources();
const recovery = openRecovery(dataDir, serverUrl, machine.id);
const connection = createConnection({
  pi: pi.catalog,
  serverUrl,
  machineId: machine.id,
  site,
  unbound: machine.unbound,
  credential: machine.credential,
  joinKey,
  workspaceKey: machine.credential && !machine.unbound ? undefined : workspaceKey,
  name: values.name,
  host: values.host,
  version: pkg.version,
});
const jobs = createJobs({
  pi,
  recovery,
  serverUrl,
  machineName: values.name,
  send: connection.send,
  call: connection.calls.request,
});

// 收到终止信号时先停掉执行中的任务。bash 工具启动的命令各自成一个进程组，不会随 runner 退出而结束：
// 不停掉的话，正在执行的命令会留在机器上，输出没有人读，任务在 server 那边也已经算失败了。
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    jobs.stop();
    // 结束进程组的信号在上面已经发出。留一点时间让它生效、让任务的结束状态发给 server 再退出；
    // 未结束任务的恢复日志已在 stop 中停用。若没来得及发出结束消息，server 会在下一次握手把这些任务标成失败。
    setTimeout(() => process.exit(0), 500);
  });

connection.connect(jobs);
