import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ServiceSpec,
  checkHost,
  envFileKeys,
  mergeEnvFile,
  renderUnit,
  sudoCommand,
} from "./index.ts";

const spec: ServiceSpec = {
  name: "minibot-runner",
  description: "minibot runner",
  exec: ["/usr/local/bin/minibot-runner", "--server", "http://10.0.0.2:3000"],
  user: "deploy",
  keepChildren: true,
  env: { MINIBOT_JOIN_KEY: "k1", MINIBOT_HOME: undefined },
  required: { MINIBOT_JOIN_KEY: "缺少加入密钥" },
  rerun: ["/home/deploy/minibot-runner", "--server", "http://10.0.0.2:3000", "--install-service"],
};

test("unit 文件的完整内容", () => {
  assert.equal(
    renderUnit(spec),
    `# 由 --install-service 生成，重新安装时会被覆盖。环境变量在 /etc/minibot/minibot-runner.env。
[Unit]
Description=minibot runner
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=deploy
WorkingDirectory=~
EnvironmentFile=/etc/minibot/minibot-runner.env
ExecStart=/usr/local/bin/minibot-runner --server http://10.0.0.2:3000
Restart=always
RestartSec=5
KillMode=process

[Install]
WantedBy=multi-user.target
`,
  );
});

test("unit 文件：额外的 After，不留子进程时不写 KillMode", () => {
  const unit = renderUnit({ ...spec, after: ["postgresql.service"], keepChildren: false });
  assert.match(unit, /^After=network-online\.target postgresql\.service$/m);
  assert.doesNotMatch(unit, /KillMode/);
});

test("unit 文件：指定了不再重启的退出码时写 RestartPreventExitStatus，没指定时不写", () => {
  assert.doesNotMatch(renderUnit(spec), /RestartPreventExitStatus/);
  const unit = renderUnit({ ...spec, noRestartExitCodes: [78, 2] });
  assert.match(unit, /^RestartSec=5\nRestartPreventExitStatus=78 2$/m);
});

test("启动命令里的特殊字符", () => {
  const unit = renderUnit({
    ...spec,
    exec: ["/opt/my node/bin/node", "--name", "机房 1 号", "100%", "a$b", 'say "hi"', ""],
  });
  assert.match(
    unit,
    /^ExecStart="\/opt\/my node\/bin\/node" --name "机房 1 号" 100%% a\$\$b "say \\"hi\\"" ""$/m,
  );
});

test("启动命令的程序不是绝对路径时抛错", () => {
  assert.throws(() => renderUnit({ ...spec, exec: ["minibot-runner"] }), /绝对路径/);
  assert.throws(() => renderUnit({ ...spec, exec: ["/bin/x", "a\nb"] }), /换行/);
});

test("环境变量文件：第一次生成", () => {
  const text = mergeEnvFile("", {
    DATABASE_URL: "postgres://u:p@ss@db:5432/minibot?sslmode=require",
    PORT: "3000",
    MINIBOT_HOME: undefined,
    EMPTY: "",
  });
  const lines = text.split("\n");
  // split 的结果至少有一项。
  assert.match(lines[0]!, /^# /);
  assert.deepEqual(lines.slice(1), [
    "DATABASE_URL='postgres://u:p@ss@db:5432/minibot?sslmode=require'",
    "PORT=3000",
    "",
  ]);
});

test("环境变量文件：重新安装时替换同名的、保留其他行", () => {
  const before =
    "# 我的备注\nMINIBOT_JOIN_KEY=old\nOPENCODE_API_KEY=sk-1\nMINIBOT_JOIN_KEY=older\n";
  const after = mergeEnvFile(before, { MINIBOT_JOIN_KEY: "new", MINIBOT_HOME: "/data/minibot" });
  assert.equal(
    after,
    "# 我的备注\nMINIBOT_JOIN_KEY=new\nOPENCODE_API_KEY=sk-1\nMINIBOT_HOME=/data/minibot\n",
  );
});

test("环境变量文件：这次没给的变量沿用文件里的", () => {
  const before = "DATABASE_URL=postgres://db/minibot\n";
  const after = mergeEnvFile(before, { DATABASE_URL: undefined, PORT: "8080" });
  assert.equal(after, "DATABASE_URL=postgres://db/minibot\nPORT=8080\n");
  assert.deepEqual([...envFileKeys(after)], ["DATABASE_URL", "PORT"]);
});

test("环境变量的值：引号和换行", () => {
  assert.equal(mergeEnvFile("X=1\n", { X: "a b" }), "X='a b'\n");
  assert.equal(mergeEnvFile("X=1\n", { X: `it's "$5"` }), `X="it's \\"\\$5\\""\n`);
  assert.throws(() => mergeEnvFile("", { X: "a\nb" }), /换行/);
});

test("不是 Linux、没有 systemd、不是 root 时给出原因", () => {
  const sudo = "sudo /x --install-service";
  assert.match(checkHost({ platform: "darwin", systemd: false, uid: 0 }, sudo)!, /只支持 Linux/);
  assert.match(checkHost({ platform: "linux", systemd: false, uid: 0 }, sudo)!, /没有运行 systemd/);
  const noRoot = checkHost({ platform: "linux", systemd: true, uid: 1000 }, sudo)!;
  assert.match(noRoot, /需要 root 权限/);
  assert.ok(noRoot.endsWith(sudo));
  assert.equal(checkHost({ platform: "linux", systemd: true, uid: 0 }, sudo), undefined);
});

test("sudo 提示：带上来自当前环境的变量，不带值", () => {
  const withEnv = {
    ...spec,
    env: { MINIBOT_JOIN_KEY: "k1", MINIBOT_HOME: "/data/my bot", MINIBOT_WORKSPACE_KEY: "private" },
  };
  assert.equal(
    sudoCommand(withEnv, {
      MINIBOT_HOME: "/data/my bot",
      MINIBOT_WORKSPACE_KEY: "private",
      UNRELATED: "ignore",
    }),
    "sudo --preserve-env=MINIBOT_HOME,MINIBOT_WORKSPACE_KEY /home/deploy/minibot-runner --server http://10.0.0.2:3000 --install-service",
  );
  const spaced = { ...spec, rerun: ["/opt/my node/node", "cli.mjs", "it's"] };
  assert.equal(sudoCommand(spaced, {}), "sudo '/opt/my node/node' cli.mjs 'it'\\''s'");
});
