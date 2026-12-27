/** 启动打包的独立设备入口。系统环境由本机应用固定，团队页面无法发起进程。 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { app, utilityProcess } from "electron";
import { workerReplySchema, type WorkerReply, type WorkerRequest } from "./device-contract.ts";

type Reply = Extract<WorkerReply, { kind: "done" }>;

/** 返回的完成承诺在进程退出后才兑现。停止先给设备机会取消任务，再结束进程。 */
export function startDeviceWorker(
  request: WorkerRequest,
  handle: (message: Exclude<WorkerReply, Reply>) => void,
) {
  const home = app.getPath("home");
  const browser = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ].find(existsSync);
  const process = utilityProcess.fork(join(app.getAppPath(), "device-worker.mjs"), [], {
    cwd: "/",
    env: {
      HOME: home,
      PATH: "/usr/bin:/bin",
      TMPDIR: app.getPath("temp"),
      LANG: "en_US.UTF-8",
      MINIBOT_HOME: join(home, ".minibot-desktop-components"),
      ...(browser && { MINIBOT_BROWSER_EXECUTABLE: browser }),
    },
    stdio: "ignore",
    serviceName: "minibot 本机设备",
  });
  const post = process.postMessage.bind(process);
  let last: Reply = { kind: "done", result: "offline" };
  let stopping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let exited = false;
  function limit() {
    timer ??= setTimeout(() => process.kill(), stopping ? 8000 : 2500);
  }
  const done = new Promise<Reply>((resolve) => {
    process.once("exit", () => {
      exited = true;
      clearTimeout(timer);
      resolve(last);
    });
    process.once("spawn", () => {
      if (stopping) process.kill();
      else post(request);
    });
    process.on("message", (raw: unknown) => {
      const reply = workerReplySchema.safeParse(raw);
      if (!reply.success) {
        last = { kind: "done", result: "invalid" };
        process.kill();
      } else if (reply.data.kind === "done") {
        last = reply.data;
        post("finish");
        limit();
      } else if (!stopping) handle(reply.data);
    });
  });
  return {
    done,
    decide(requestId: string, approved: boolean) {
      if (!exited && !stopping) post({ kind: "decision", requestId, approved });
    },
    confirm(accepted: boolean) {
      if (!exited && !stopping) post(accepted ? "confirm" : "decline");
    },
    stop() {
      if (!exited && !stopping) {
        stopping = true;
        last = { kind: "done", result: "stopped" };
        post("stop");
        limit();
      }
      return done;
    },
  };
}
