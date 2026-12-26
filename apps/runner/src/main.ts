/**
 * runner 进程的入口：解析命令行参数，处理 `pi`、`--version` 和 `--install-service`，读出这台机器的机器 id 和机器凭证，
 * 建好和 server 的连接（`connection/`）、处理任务的部分（`jobs/`），开始连接。
 * 收到终止信号时先停掉执行中的任务再退出。
 */
import { hostname } from "node:os";
import { parseArgs } from "node:util";
// 版本号取自本包的 package.json：Node 直接读它，tsdown 和 bun build 在构建时把它打进产物，三种运行方式得到同一个值。
import pkg from "#package.json" with { type: "json" };
import { runnerArgs } from "#cli/launch.ts";
import { missingKeyHint } from "#cli/reject.ts";
import { installRunnerService, REJECTED_EXIT_CODE } from "#cli/service.ts";
import { createConnection } from "#connection/connection.ts";
import { loadPiResources, managePiPackages } from "#jobs/pi.ts";
import { createJobs } from "#jobs/jobs.ts";
import { loadMachine, machineFile } from "#machine/home.ts";

const args = runnerArgs();
if (args[0] === "pi") {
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
    // 注册成服务后，加入密钥来自环境变量文件，不出现在启动命令里。
    key: { type: "string", default: process.env.MINIBOT_JOIN_KEY ?? "" },
    name: { type: "string", default: hostname() },
    host: { type: "boolean", default: false },
    "install-service": { type: "boolean", default: false },
    "service-user": { type: "string" },
    version: { type: "boolean", default: false },
  },
});
if (values.version) {
  console.log(pkg.version);
  process.exit(0);
}
if (!values.server) {
  console.error(
    "缺少 --server。用法：--server URL --key 加入密钥 [--name 机器名] [--install-service]，加入密钥也可以用环境变量 MINIBOT_JOIN_KEY 给。",
  );
  process.exit(1);
}
const serverUrl = values.server.replace(/\/+$/, "");
if (values["install-service"]) {
  const named = tokens.some((t) => t.kind === "option" && t.name === "name");
  process.exit(
    await installRunnerService({
      serverUrl,
      key: values.key,
      name: named ? values.name : undefined,
      user: values["service-user"],
    }),
  );
}
// 密钥读进来以后从环境里去掉，Bot 用 bash 执行的命令不会继承到它。
delete process.env.MINIBOT_JOIN_KEY;
const machine = await loadMachine();
if (!machine.credential && !values.key) {
  console.error(`runner: ${missingKeyHint(machineFile)}`);
  process.exit(REJECTED_EXIT_CODE);
}

const pi = await loadPiResources();
const connection = createConnection({
  pi: pi.catalog,
  serverUrl,
  machineId: machine.id,
  credential: machine.credential,
  joinKey: values.key,
  name: values.name,
  host: values.host,
  version: pkg.version,
});
const jobs = createJobs({
  pi,
  serverUrl,
  machineName: values.name,
  send: connection.send,
  call: connection.calls.request,
});

// 收到终止信号时先停掉执行中的任务。bash 工具启动的命令各自成一个进程组，不会随 runner 退出而结束：
// 不停掉的话，正在执行的命令会留在机器上，输出没有人读，任务在 server 那边也已经算失败了。
// 已经返回的命令留在后台的进程不受影响。
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    jobs.stop();
    // 结束进程组的信号在上面已经发出。留一点时间让它生效、让任务的结束状态发给 server 再退出；
    // 没来得及发出去也不要紧，runner 再连上时 server 会把它不再报告的任务标成失败。
    setTimeout(() => process.exit(0), 500);
  });

connection.connect(jobs);
