/** 用于自检的最小合成 OOXML 文档，不依赖 Python 或磁盘上的样本。 */
import { crc32, deflateRawSync } from "node:zlib";

/** 只用于组装代码中固定的合成 OOXML 部件。 */
export function zipOfficeFixture(parts: Record<string, string>): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, contents] of Object.entries(parts)) {
    const raw = Buffer.from(contents);
    const entry = Buffer.from(name);
    const packed = deflateRawSync(raw);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(8, 8);
    header.writeUInt32LE(crc32(raw), 14);
    header.writeUInt32LE(packed.length, 18);
    header.writeUInt32LE(raw.length, 22);
    header.writeUInt16LE(entry.length, 26);
    const info = Buffer.alloc(46);
    info.writeUInt32LE(0x02014b50);
    header.copy(info, 6, 4, 28);
    info.writeUInt32LE(offset, 42);
    local.push(header, entry, packed);
    central.push(info, entry);
    offset += header.length + entry.length + packed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(
    central.reduce((size, entry) => size + entry.length, 0),
    12,
  );
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

const ooxml = "http://schemas.openxmlformats.org";
/** 一页合成文档，用于独立验证渲染和归档检查。 */
export const officeFixture = {
  "[Content_Types].xml": `<Types xmlns="${ooxml}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  "_rels/.rels": `<Relationships xmlns="${ooxml}/package/2006/relationships"><Relationship Id="rId1" Type="${ooxml}/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  "word/document.xml": `<w:document xmlns:w="${ooxml}/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Minibot Office</w:t></w:r></w:p></w:body></w:document>`,
};
