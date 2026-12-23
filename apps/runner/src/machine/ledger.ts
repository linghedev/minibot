/**
 * 机器台账 `<数据目录>/ledger.md`：这台机器现在是什么样。runner 首次启动时生成初稿，之后由 Bot 自己维护，
 * runner 只负责读出来放进提示词、在内容变化时上报给 server。
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { arch, cpus, hostname, release, totalmem, type } from "node:os";
import { join } from "node:path";
import { dataDir } from "./home.ts";

/** 台账文件的路径。 */
export const ledgerPath = join(dataDir, "ledger.md");

/** 读台账全文。文件不存在时返回空字符串。 */
export function readLedger(): Promise<string> {
  return readFile(ledgerPath, "utf8").catch(() => "");
}

/** 台账不存在时生成初稿：只写主机名、系统、CPU、内存这些不常变的。已存在时不动。 */
export async function ensureLedger() {
  if (await readLedger()) return;
  const cpu = cpus();
  const text = `# 机器台账

## 系统

- 主机名：${hostname()}
- 系统：${type()} ${release()}（${arch()}）
- CPU：${cpu[0]?.model ?? "未知"} × ${cpu.length}
- 内存：${(totalmem() / 2 ** 30).toFixed(1)} GB

## 服务与配置

（还没有记录）
`;
  await mkdir(dataDir, { recursive: true });
  await writeFile(ledgerPath, text);
}
