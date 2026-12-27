/** Office 工具把模型的结构化参数交给当前任务的能力，并按模型支持情况转交渲染图片。 */
import { officeArgsSchema, officeToolParameters } from "@minibot/protocol";
import type { Feature } from "./features.ts";

/** 有 Office 实例时才登记工具。工具按序执行，任务恢复时不得重放。 */
export const officeFeature: Feature = {
  tools(ctx) {
    const office = ctx.capabilities?.office;
    if (!office) return [];
    const seesImages = ctx.job.model.input?.includes("image") ?? false;
    return [
      {
        name: "office",
        policy: { execution: "sequential", replay: "never", visibility: "summary" },
        description:
          "处理 DOCX、XLSX、PPTX。capabilities 查看可用格式和操作。read 读取段落、幻灯片或单元格。create 新建，edit 给现有文件生成修改副本，changes 指定段落、单元格公式或幻灯片操作。convert 转为 PDF 或对应的 OpenDocument 格式。render 用 pages 选页，XLSX 用 sheet 和 range 选区。recalculate 重算 XLSX 公式，之后可用 read 和 cached 查看结果。成果用返回的 path 调 deliver 交付。",
        parameters: officeToolParameters,
        async execute(input, signal) {
          const args = officeArgsSchema.safeParse(input);
          if (!args.success)
            throw new Error(
              `Office 参数无效，${args.error.issues[0]?.message ?? "请检查操作和字段"}`,
            );
          const result = await office.execute(args.data, signal);
          return seesImages ? result : result.text;
        },
      },
    ];
  },
};
