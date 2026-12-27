/** 本机自检只在部署者点名时运行。Office 复用工作环境的选择规则，电脑自检只读取本机权限，授权操作须另行调用。 */
import { componentConfiguration } from "./component-state.ts";

async function officeReport(dataDir: string, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  const { environment, reports } = await componentConfiguration(dataDir, env);
  const failures = reports
    .filter(
      ({ name, configured, issues }) =>
        (name === "office" || name === "office-render") && configured && issues.length,
    )
    .map(({ name, issues }) => `${name} 当前不可用（${issues.join("，")}）。`);
  const python = environment.MINIBOT_OFFICE_PYTHON;
  const dsoffice = environment.MINIBOT_DSOFFICE;
  if (!python && !dsoffice && failures.length) return { ok: false, lines: failures };
  const { checkOffice } = await import("#capabilities/office/index.ts");
  const report = await checkOffice(
    { python, dsoffice, node: environment.MINIBOT_CAPABILITY_NODE },
    signal,
  );
  // 一项配置无效时仍验证另一项，不能因为另一项通过就报告整体可用。
  return { ok: report.ok && !failures.length, lines: [...failures, ...report.lines] };
}

async function computerReport(dataDir: string, signal: AbortSignal, requestPermissions: boolean) {
  const { computerForDiagnostics } = await import("./computer-component.ts");
  const result = await computerForDiagnostics(dataDir, signal);
  if (!result.executable) return { ok: false, lines: [result.message] };

  const { checkComputer, requestComputerPermissions } =
    await import("#capabilities/computer/index.ts");
  return requestPermissions
    ? requestComputerPermissions(result.executable, signal)
    : checkComputer(result.executable, signal);
}

/** 退出码 0 表示所选项目通过，1 表示缺失或失败，取消时先等各驱动清理临时资源。 */
export async function runComponentDoctor(
  name: "office" | "computer",
  dataDir: string,
  env: NodeJS.ProcessEnv,
  requestPermissions = false,
): Promise<number> {
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const report =
      name === "office"
        ? await officeReport(dataDir, env, abort.signal)
        : await computerReport(dataDir, abort.signal, requestPermissions);
    if (abort.signal.aborted) {
      console.error("组件自检已取消。");
      return 130;
    }
    console.log(report.lines.join("\n"));
    return report.ok ? 0 : 1;
  } catch {
    // 第三方引擎或系统异常可能带凭证、绝对路径或子进程输出。
    console.error(
      abort.signal.aborted ? "组件自检已取消。" : "无法完成组件自检，请核对安装和本机权限。",
    );
    return abort.signal.aborted ? 130 : 1;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
