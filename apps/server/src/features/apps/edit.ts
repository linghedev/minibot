/**
 * 将 Bot 发来的文件和替换应用到同一份源码。整次更新在内存中完成，
 * 有歧义、过期或超出项目限额时不写入草稿。
 */
import { appFilesSchema, type AppArgs, type AppProject } from "@minibot/protocol";
import { AppError } from "#core/errors.ts";

/** edit 只改提到的文件，preview 替换整个项目。省略工具清单时沿用原清单，传空数组可以清除。 */
export function editProject(
  current: AppProject & { version: number },
  input: Extract<AppArgs, { action: "edit" | "preview" }>,
): AppProject {
  if (input.baseVersion !== undefined && input.baseVersion !== current.version)
    throw new AppError("conflict", "应用已有新版本，请先读取最新源码");
  const files = new Map(
    input.action === "preview" ? [] : current.files.map((file) => [file.path, file.content]),
  );
  for (const file of input.files ?? []) files.set(file.path, file.content);
  if (input.action === "edit") {
    for (const name of input.remove ?? []) {
      if (!files.delete(name)) throw new AppError("invalid", "要移除的文件不存在：" + name);
    }
    for (const { path, before, after } of input.changes ?? []) {
      const text = files.get(path);
      if (text === undefined) throw new AppError("invalid", "要修改的文件不存在：" + path);
      const start = text.indexOf(before);
      if (start < 0 || start !== text.lastIndexOf(before))
        throw new AppError("conflict", path + " 中没有唯一匹配的内容，请读取文件并补充上下文");
      if (text.length - before.length + after.length > 256 * 1024)
        throw new AppError("too-large", "单个文件不能超过 256 K 字符");
      files.set(path, text.slice(0, start) + after + text.slice(start + before.length));
    }
  }
  const checked = appFilesSchema.safeParse(
    Array.from(files, ([path, content]) => ({ path, content })),
  );
  if (!checked.success)
    throw new AppError("invalid", checked.error.issues[0]?.message ?? "请检查项目文件");
  return {
    files: checked.data,
    tools: input.tools ?? current.tools,
    summary: input.summary || "更新应用",
  };
}
