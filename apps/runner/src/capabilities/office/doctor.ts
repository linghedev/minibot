/** 用固定的合成数据验证 Office 适配器。所有输入和成果都留在隔离调用的临时目录。 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { officeFormats, type OfficeFormat } from "@minibot/protocol";
import { inspectOfficeArchive, readOfficeOutput } from "./files.ts";
import { officeFixture, zipOfficeFixture } from "./fixture.ts";
import type { OfficeDocuments, OfficeLayout } from "./ports.ts";
import type { OfficeScratch } from "./sandbox.ts";

const sample = "Minibot Office";
const sheet = "Sheet";
const sourceName = (scratch: OfficeScratch, format: OfficeFormat) =>
  join(scratch.incoming, `source.${format}`);

const roundTrips = {
  docx: {
    changes: [{ kind: "appendParagraph", text: sample }],
    field: "paragraphs",
    expected: [{ paragraph: 1, text: sample }],
  },
  xlsx: {
    changes: [
      { kind: "setCell", sheet, cell: "A1", value: 21 },
      { kind: "setCell", sheet, cell: "B1", formula: "=A1*2" },
    ],
    field: "cells",
    expected: [
      { cell: "A1", value: 21 },
      { cell: "B1", formula: "=A1*2" },
    ],
  },
  pptx: {
    changes: [{ kind: "addSlide", title: sample }],
    field: "slides",
    expected: [{ slide: 1, text: [sample] }],
  },
} satisfies Record<
  OfficeFormat,
  {
    changes: Parameters<OfficeDocuments["write"]>[0]["changes"];
    field: string;
    expected: unknown[];
  }
>;

function verify(result: unknown, field: string, expected: unknown): void {
  if (
    !result ||
    typeof result !== "object" ||
    !isDeepStrictEqual((result as Record<string, unknown>)[field], expected)
  )
    throw new Error("Office 自检读回的内容不符");
}

/** 创建并读回三种文件。校验过的成果复制到只读输入目录，供版面引擎使用。 */
export async function checkDocuments(
  office: OfficeDocuments,
  scratch: OfficeScratch,
  signal?: AbortSignal,
): Promise<void> {
  const formats = await office.formats(scratch, signal);
  if (!officeFormats.every((format) => formats.includes(format)))
    throw new Error("Office 自检需要三种读写格式");
  for (const format of officeFormats) {
    const { changes, field, expected } = roundTrips[format];
    const output = join(scratch.outgoing, `sample.${format}`);
    const input = sourceName(scratch, format);
    await office.write({ scratch, format, output, input: undefined, changes, signal });
    await writeFile(input, await readOfficeOutput(output), { flag: "wx", mode: 0o400, signal });
    await inspectOfficeArchive(scratch, { path: input, format }, signal);
    const selection = format === "xlsx" ? { sheet, range: "A1:B1" } : {};
    verify(await office.read({ scratch, input, format, selection, signal }), field, expected);
  }
}

/** 编辑引擎缺席或自检失败时，使用内置的合成文档验证版面引擎。 */
export async function checkRendering(
  layout: OfficeLayout,
  scratch: OfficeScratch,
  documentsPassed: boolean,
  signal?: AbortSignal,
): Promise<void> {
  const { render } = await layout.support(scratch, signal);
  const format = documentsPassed ? render[0] : "docx";
  if (!format || !render.includes(format)) throw new Error("Office 自检没有可渲染的格式");
  const input = documentsPassed
    ? sourceName(scratch, format)
    : join(scratch.incoming, "render.docx");
  if (!documentsPassed) {
    await writeFile(input, zipOfficeFixture(officeFixture), { flag: "wx", mode: 0o400, signal });
    await inspectOfficeArchive(scratch, { path: input, format }, signal);
  }
  const selection = format === "xlsx" ? { sheet, range: "A1:B1" } : { pages: [1] };
  await layout.render({ scratch, input, selection, signal });
}

/** 读取重算成果的缓存值，确认版面引擎实际计算了合成工作簿里的公式。 */
export async function checkRecalculation(
  office: OfficeDocuments,
  layout: OfficeLayout,
  scratch: OfficeScratch,
  signal?: AbortSignal,
): Promise<void> {
  if (!(await layout.support(scratch, signal)).recalculate)
    throw new Error("Office 自检需要公式重算");
  const format = "xlsx";
  const output = join(scratch.outgoing, "recalculated.xlsx");
  const input = join(scratch.incoming, "recalculated.xlsx");
  await layout.write({
    scratch,
    input: sourceName(scratch, format),
    output,
    op: "recalculate",
    signal,
  });
  await writeFile(input, await readOfficeOutput(output), { flag: "wx", mode: 0o400, signal });
  await inspectOfficeArchive(scratch, { path: input, format }, signal);
  const selection = { sheet, range: "B1", cached: true };
  verify(await office.read({ scratch, input, format, selection, signal }), "cells", [
    { cell: "B1", value: 42 },
  ]);
}
