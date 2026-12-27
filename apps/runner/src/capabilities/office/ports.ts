/** 文档编辑与版面引擎的接口。适配器只拿到已检查的临时输入和预定的输出位置。 */
import type { OfficeArgs, OfficeFormat } from "@minibot/protocol";
import type { OfficeScratch } from "./sandbox.ts";

/** 读操作的分页或选区参数。工作区路径在进入适配器前移除。 */
type ReadSelection = Omit<Extract<OfficeArgs, { op: "read" }>, "op" | "path">;

/** 创建或编辑在一个临时副本上按顺序应用这些修改。 */
type OfficeChanges = NonNullable<Extract<OfficeArgs, { op: "create" }>["changes"]>;

/** 固定脚本能编辑的格式可分别探测，输出由调用方校验和导入。 */
export type OfficeDocuments = {
  formats(scratch: OfficeScratch, signal?: AbortSignal): Promise<OfficeFormat[]>;
  read(options: {
    scratch: OfficeScratch;
    input: string;
    format: OfficeFormat;
    selection: ReadSelection;
    signal?: AbortSignal | undefined;
  }): Promise<unknown>;
  write(options: {
    scratch: OfficeScratch;
    input: string | undefined;
    output: string;
    format: OfficeFormat;
    changes: OfficeChanges;
    signal?: AbortSignal | undefined;
  }): Promise<void>;
};

/** CLI 报告的转换目标、PNG 输入和可重算的格式。空列表表示引擎不支持该操作。 */
export type LayoutSupport = {
  convert: Partial<Record<OfficeFormat, readonly string[]>>;
  render: readonly OfficeFormat[];
  recalculate: boolean;
};

/** 从引擎的渲染结果取出的单张 PNG。尺寸已核对，文件名为适配器验证过的临时文件名。 */
export type LayoutImage = { file: string; label: string; bytes: Buffer };

/** 版面操作由可单独部署的 CLI 执行；文件操作和图片数量都受调用方的上限约束。 */
export type OfficeLayout = {
  support(scratch: OfficeScratch, signal?: AbortSignal): Promise<LayoutSupport>;
  write(options: {
    scratch: OfficeScratch;
    input: string;
    output: string;
    op: "convert" | "recalculate";
    signal?: AbortSignal | undefined;
  }): Promise<void>;
  render(options: {
    scratch: OfficeScratch;
    input: string;
    selection: { pages: readonly number[] } | { sheet: string; range: string };
    signal?: AbortSignal | undefined;
  }): Promise<LayoutImage[]>;
};
