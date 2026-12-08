import { readFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

import { describe, expect, it, vi } from "vitest";

import { AttachmentError, decodeText, dropPages, minifyXml, readAttachments } from "./attachments.js";
import { batchOf } from "./didox/document.js";
import { makePdf } from "./gtd/make-pdf.js";
import type { Ocr } from "./invoice/ocr.js";
import { samplePages } from "./gtd/fixture.js";
import { readTable } from "./tables.js";

const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, "fixtures", name)));
const bytes = (text: string) => new TextEncoder().encode(text);
const noteOf = (block: unknown) => (block as { text: string }).text;
const textOf = (block: unknown) => (block as { source: { data: string } }).source.data;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

interface ZipFile {
  /** A string is written as UTF-8; bytes are written as they are (a DOS code page name). */
  name: string | Uint8Array;
  data: Uint8Array;
  stored?: boolean;
  encrypted?: boolean;
  /** What the archive says the unpacked size is, when it is to be wrong. */
  declaredSize?: number;
}

/** Builds a .zip the way archivers do: local headers and data, then the central directory. */
function zip(files: ZipFile[]): Uint8Array<ArrayBuffer> {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = typeof file.name === "string" ? Buffer.from(file.name, "utf8") : Buffer.from(file.name);
    const utf8 = typeof file.name === "string" ? 0x800 : 0;
    const flags = utf8 | (file.encrypted ? 1 : 0);
    const packed = file.stored ? Buffer.from(file.data) : deflateRawSync(file.data);
    const method = file.stored ? 0 : 8;
    const size = file.declaredSize ?? file.data.byteLength;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(file.data), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, packed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(flags, 8);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(crc32(file.data), 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(size, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, directory, end]));
}

describe("attachments", () => {
  it("reads an Excel file as tab-separated text, one block per sheet", async () => {
    const { blocks, info } = await readAttachments([
      { name: "Выписка.xlsx", data: fixture("statement.xlsx") },
    ]);
    expect(info).toEqual([{ name: "Выписка.xlsx", kind: "spreadsheet", size: expect.any(Number) }]);
    expect(blocks[0]).toMatchObject({ type: "document", title: "Выписка.xlsx", source: { type: "text" } });
    const text = textOf(blocks[0]);
    expect(text).toBe(
      "### Выписка (3 rows, columns A–B)\nrow\tA\tB\n1\tКонтрагент\tСумма\n2\tООО Тест\t1500000\n3\tИП Каримов\t250000.5",
    );
  });

  it("reads the text of a Word file", async () => {
    const { blocks } = await readAttachments([{ name: "contract.docx", data: fixture("contract.docx") }]);
    const text = textOf(blocks[0]);
    expect(text).toContain("Договор поставки № 15");
    expect(text).toContain("Сумма договора: 12 000 000 сум");
  });

  it("reads a bank's text export (fields between ~, no headings) as a statement", async () => {
    const line = (i: number, credit: boolean) =>
      [
        `${String(10 + i)}.10.2026`,
        String(100 + i),
        credit ? "" : `${i * 1000},00`,
        `COMPANY ${i}`,
        `2020800090000000000${i}`,
        "00444",
        "20208000100438330001",
        "00014",
        "303212825",
        `${String(10 + i)}.10.2026`,
        credit ? `${i * 2000},50` : "",
        "Bank",
        `20000000${i}`,
        `Оплата по счету ${i} за товары и услуги`,
      ].join("~");
    const text = Array.from({ length: 6 }, (_, i) => line(i + 1, i % 2 === 0)).join("\r\n");
    const { blocks, info } = await readAttachments([{ name: "doc.txt", data: bytes(text) }]);
    expect(info[0]?.kind).toBe("text");
    const read = textOf(blocks[0]);
    expect(read).toContain("Bank statement doc.txt");
    expect(read).toContain("6 payments");
    expect(read).toContain("found by what the cells hold");
  });

  it("reads CSV files saved by 1C in Windows-1251 as well as UTF-8", async () => {
    // "Сумма;100" in Windows-1251
    const cp1251 = new Uint8Array([0xd1, 0xf3, 0xec, 0xec, 0xe0, 0x3b, 0x31, 0x30, 0x30]);
    expect(decodeText(cp1251)).toBe("Сумма;100");
    expect(decodeText(bytes("Сумма;100"))).toBe("Сумма;100");
    const { blocks, info } = await readAttachments([{ name: "oborot.csv", data: cp1251 }]);
    expect(info[0]?.kind).toBe("text");
    expect(blocks[0]).toMatchObject({
      source: {
        type: "text",
        media_type: "text/plain",
        data: "### oborot.csv (1 rows, columns A–B)\nrow\tA\tB\n1\tСумма\t100",
      },
    });
  });

  it("sends PDFs and images as they are, by their content rather than their name", async () => {
    const pdf = bytes("%PDF-1.7 test");
    const { blocks, info } = await readAttachments([
      { name: "invoice.pdf", data: pdf },
      { name: "photo.jpg", data: PNG }, // a PNG named .jpg
    ]);
    expect(blocks[0]).toEqual({
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: Buffer.from(pdf).toString("base64") },
      title: "invoice.pdf",
    });
    expect(blocks[1]).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/png" } });
    expect(info.map((f) => f.kind)).toEqual(["pdf", "image"]);
  });

  it("scales large photos down to JPEG, and keeps the original when that is not smaller", async () => {
    const calls: number[] = [];
    const small = new Uint8Array([0xff, 0xd8, 0xff, 9]);
    const shrunk = await readAttachments([{ name: "scan.png", data: PNG }], (_data, side) => {
      calls.push(side);
      return small;
    });
    expect(calls).toEqual([1568]);
    expect(shrunk.blocks[0]).toMatchObject({ source: { media_type: "image/jpeg", data: "/9j/CQ==" } });

    const kept = await readAttachments([{ name: "scan.png", data: PNG }], () => new Uint8Array(100));
    expect(kept.blocks[0]).toMatchObject({ source: { media_type: "image/png" } });
  });

  it("refuses files it cannot read, saying what to do", async () => {
    const refused = async (name: string, data = bytes("x")) => {
      const error = await readAttachments([{ name, data }]).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AttachmentError);
      return error as AttachmentError;
    };
    expect(await refused("old.xls")).toMatchObject({
      code: "FILE_TYPE",
      message: expect.stringContaining(".xlsx"),
    });
    expect(await refused("setup.exe")).toMatchObject({ code: "FILE_TYPE" });
    expect(await refused("fake.pdf")).toMatchObject({ code: "FILE_UNREADABLE" });
    expect(await refused("broken.xlsx")).toMatchObject({ code: "FILE_UNREADABLE" });
  });

  it("keeps only the names of pages and pictures from earlier questions", () => {
    const messages = [
      {
        role: "user",
        content: [
          {
            type: "document",
            title: "a.pdf",
            source: { type: "base64", media_type: "application/pdf", data: "AAAA" },
          },
          {
            type: "document",
            title: "t.xlsx",
            source: { type: "text", media_type: "text/plain", data: "table" },
          },
          { type: "image", source: { type: "base64", media_type: "image/png", data: "BBBB" } },
          { type: "text", text: "question" },
        ],
      },
      { role: "assistant", content: "answer" },
      { role: "user", content: "plain" },
    ];
    const kept = dropPages(messages);
    expect(kept[0]?.content).toEqual([
      { type: "text", text: expect.stringContaining("a.pdf was attached earlier") },
      {
        type: "document",
        title: "t.xlsx",
        source: { type: "text", media_type: "text/plain", data: "table" },
      },
      { type: "text", text: expect.stringContaining("A picture was attached earlier") },
      { type: "text", text: "question" },
    ]);
    expect(kept[1]).toBe(messages[1]);
    expect(kept[2]).toBe(messages[2]);
  });

  describe("zip archives", () => {
    it("reads each supported file in it, named after the archive, and notes what it skipped", async () => {
      const { blocks, info, tables } = await readAttachments([
        {
          name: "Документы.zip",
          data: zip([
            { name: "Выписка.xlsx", data: fixture("statement.xlsx") },
            { name: "акты/oborot.csv", data: bytes("Сумма;100") },
            { name: "акты/", data: new Uint8Array(), stored: true },
            { name: "readme.txt", data: bytes("Привет"), stored: true },
            { name: "__MACOSX/._readme.txt", data: bytes("x") },
            { name: "Thumbs.db", data: bytes("x") },
            { name: "setup.exe", data: bytes("MZ") },
          ]),
        },
      ]);
      expect(info).toEqual([{ name: "Документы.zip", kind: "archive", size: expect.any(Number) }]);
      expect(blocks).toHaveLength(4);
      expect(noteOf(blocks[0])).toBe(
        "Archive Документы.zip: 3 file(s) read: Выписка.xlsx, акты/oborot.csv, readme.txt.\n" +
          "Not read: setup.exe (not a supported kind of file).",
      );
      expect(blocks[1]).toMatchObject({ title: "Документы.zip/Выписка.xlsx" });
      expect(textOf(blocks[1])).toContain("ООО Тест");
      expect(textOf(blocks[2])).toContain("Сумма");
      expect(textOf(blocks[3])).toBe("Привет");
      // Spreadsheets in it can be read whole with read_attachment, by their name in the archive.
      expect(tables.map((t) => t.name)).toEqual([
        "Документы.zip/Выписка.xlsx",
        "Документы.zip/акты/oborot.csv",
      ]);
      expect(readTable(tables, { file: "документы.zip/акты/OBOROT.csv" })).toMatchObject({ ok: true });
    });

    it("opens archives inside the archive, as services that zip every document separately make them", async () => {
      const document = (n: number) =>
        zip([
          { name: `Счёт-${n}.xml`, data: bytes(`<doc>${n}</doc>`) },
          { name: `Счёт-${n}.pdf`, data: bytes("%PDF-1.7 x") },
          { name: `Счёт-${n}.p7s`, data: bytes("sig") },
        ]);
      const { blocks, tables } = await readAttachments([
        {
          name: "Архив.zip",
          data: zip([
            { name: "1.zip", data: document(1), stored: true },
            { name: "папка/2.zip", data: document(2), stored: true },
            { name: "broken.zip", data: bytes("PK nothing"), stored: true },
          ]),
        },
      ]);
      const note = noteOf(blocks[0]);
      expect(note).toContain("2 file(s) read: 1.zip/Счёт-1.xml, папка/2.zip/Счёт-2.xml.");
      expect(note).toContain("1.zip/Счёт-1.pdf (the XML of the same document is read instead)");
      expect(note).toContain("1.zip/Счёт-1.p7s (not a supported kind of file)");
      expect(note).toContain("broken.zip (the archive is damaged)");
      expect(blocks[1]).toMatchObject({ title: "Архив.zip/1.zip/Счёт-1.xml" });
      expect(textOf(blocks[1])).toBe("<doc>1</doc>");
      expect(tables).toHaveLength(0);
    });

    it("reads a PDF that has no XML, and keeps the pages of a question within what the API takes", async () => {
      const page = (n: number) => bytes(`%PDF-1.7 ${"x".repeat(4_000_000)}${n}`);
      const { blocks } = await readAttachments([
        {
          name: "scans.zip",
          data: zip([
            { name: "a.pdf", data: page(1) },
            { name: "b.pdf", data: page(2) },
            { name: "c.pdf", data: page(3) },
          ]),
        },
      ]);
      const note = noteOf(blocks[0]);
      expect(note).toContain("2 file(s) read: a.pdf, b.pdf.");
      expect(note).toContain("c.pdf (too many pages and pictures for one question)");
      expect(blocks).toHaveLength(3);
    });

    it("stops opening archives inside archives after three levels", async () => {
      const level4 = zip([{ name: "a.txt", data: bytes("deep") }]);
      const level3 = zip([
        { name: "d.zip", data: level4, stored: true },
        { name: "c.txt", data: bytes("ok") },
      ]);
      const level2 = zip([{ name: "c.zip", data: level3, stored: true }]);
      const { blocks } = await readAttachments([
        { name: "top.zip", data: zip([{ name: "b.zip", data: level2, stored: true }]) },
      ]);
      expect(noteOf(blocks[0])).toContain("b.zip/c.zip/c.txt");
      expect(noteOf(blocks[0])).toContain("b.zip/c.zip/d.zip (archives are opened only 3 levels deep)");
    });

    it("reads names written in the DOS Cyrillic code page", async () => {
      // "Акт.txt" in CP866
      const name = new Uint8Array([0x80, 0xaa, 0xe2, 0x2e, 0x74, 0x78, 0x74]);
      const { blocks } = await readAttachments([
        { name: "old.zip", data: zip([{ name, data: bytes("текст") }]) },
      ]);
      expect(noteOf(blocks[0])).toContain("Акт.txt");
      expect(blocks[1]).toMatchObject({ title: "old.zip/Акт.txt" });
    });

    it("keeps the rest when one file in it is damaged", async () => {
      const { blocks } = await readAttachments([
        {
          name: "mix.zip",
          data: zip([
            { name: "broken.xlsx", data: bytes("not a spreadsheet") },
            { name: "note.txt", data: bytes("ok") },
          ]),
        },
      ]);
      expect(noteOf(blocks[0])).toContain("Not read: broken.xlsx (could not be read)");
      expect(textOf(blocks[1])).toBe("ok");
    });

    it("refuses archives it can not use, saying why", async () => {
      const refused = async (data: Uint8Array<ArrayBuffer>) => {
        const error = await readAttachments([{ name: "a.zip", data }]).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AttachmentError);
        return error as AttachmentError;
      };
      expect(await refused(bytes("this is not a zip"))).toMatchObject({ code: "FILE_UNREADABLE" });
      expect(await refused(zip([]))).toMatchObject({ code: "FILE_TYPE" });
      expect(await refused(zip([{ name: "setup.exe", data: bytes("MZ") }]))).toMatchObject({
        code: "FILE_TYPE",
        message: expect.stringContaining("Found: setup.exe (not a supported kind of file)"),
      });
      expect(await refused(zip([{ name: "a.txt", data: bytes("x"), encrypted: true }]))).toMatchObject({
        code: "FILE_UNREADABLE",
        message: expect.stringContaining("password"),
      });
      // The end of a real archive cut off
      expect(await refused(zip([{ name: "a.txt", data: bytes("x") }]).subarray(0, 40))).toMatchObject({
        code: "FILE_UNREADABLE",
      });
    });

    it("does not unpack more than the archive declares", async () => {
      const bomb = zip([
        { name: "big.txt", data: new Uint8Array(5_000_000), declaredSize: 10 },
        { name: "ok.txt", data: bytes("ok") },
      ]);
      const { blocks } = await readAttachments([{ name: "bomb.zip", data: bomb }]);
      expect(noteOf(blocks[0])).toContain("Not read: big.txt (could not be read)");
      expect(textOf(blocks[1])).toBe("ok");
    });

    it("skips what is larger than a file may be, and what is past the limit of files", async () => {
      const many = Array.from({ length: 62 }, (_, i) => ({ name: `f${i}.txt`, data: bytes(`n${i}`) }));
      const { blocks } = await readAttachments([
        {
          name: "many.zip",
          data: zip([{ name: "huge.txt", data: bytes("x"), declaredSize: 11 * 1024 * 1024 }, ...many]),
        },
      ]);
      const note = noteOf(blocks[0]);
      expect(note).toContain("60 file(s) read");
      expect(note).toContain("huge.txt (larger than 10 MB)");
      expect(note).toContain("f61.txt (the archive has more than is read at once)");
      expect(blocks).toHaveLength(61);
    });
  });
});

describe("Didox archives", () => {
  const json = (value: unknown) => bytes(JSON.stringify(value));
  const line = (total: string) => ({
    ordno: 1,
    name: "Услуга",
    catalogcode: "10701001004000000",
    catalogname: "Аренда",
    packagename: "услуга (раз)",
    count: "1",
    summa: total,
    deliverysum: total,
    vatrate: 0,
    vatsum: 0,
    deliverysumwithvat: total,
  });
  const invoice = (number: string, total: string) => ({
    facturadoc: { facturano: number, facturadate: "2026-01-01" },
    sellertin: "312318957",
    seller: { name: "HYDRO DRILL" },
    buyertin: "311012912",
    buyer: { name: "TEXMASH IMPORT" },
    productlist: { products: [line(total)] },
  });
  const act = (number: string, total: string) => ({
    actdoc: { actno: number, actdate: "2026-01-01" },
    sellertin: "312318957",
    sellername: "HYDRO DRILL",
    buyertin: "311012912",
    buyername: "TEXMASH IMPORT",
    productlist: {
      products: [{ ...line(total), totalsumwithoutvat: total, totalsum: total }],
    },
  });
  /** What Didox's download gives for one document: the JSON, its PDF picture, signatures and a readme. */
  const download = (id: string, document: unknown) =>
    zip([
      { name: `${id}.json`, data: json(document) },
      { name: `${id}.pdf`, data: bytes("%PDF-1.7 picture") },
      { name: `${id}-2.p7s`, data: bytes("signature") },
      { name: "readme.txt", data: bytes("Данный архив был создан системой Didox") },
    ]);

  it("reads the JSON, drops the PDF, signatures and readme, and sends one summary", async () => {
    const { blocks, info } = await readAttachments([
      {
        name: "Didox.zip",
        data: zip([
          { name: "inv-24.zip", data: download("AAA", invoice("24", "1320000")) },
          { name: "act-24.zip", data: download("BBB", act("24", "1320000")) },
          { name: "inv-25.zip", data: download("CCC", invoice("25", "500")) },
        ]),
      },
    ]);
    expect(info).toEqual([{ name: "Didox.zip", kind: "archive", size: expect.any(Number) }]);
    expect(blocks).toHaveLength(2);
    expect(noteOf(blocks[0])).toBe(
      "Archive Didox.zip: 3 Didox document(s) read by the program (9 PDF copies, signatures and notes with them are not sent).",
    );
    const summary = textOf(blocks[1]);
    expect(summary).toContain("2 to post, 1 act(s) repeat an invoice and are left out");
    expect(summary).toContain("INVOICE 24 of 2026-01-01 [312318957/24]");
    expect(summary).toContain("INVOICE 25 of 2026-01-01 [312318957/25]");
    expect(summary).toContain("All 2 document(s) add up.");
    expect(summary).not.toContain("picture");
    expect(summary).not.toContain("Данный архив");
  });

  it("names the lines that do not add up", async () => {
    const wrong = invoice("24", "100");
    wrong.productlist.products[0]!.deliverysumwithvat = "130";
    const { blocks } = await readAttachments([
      { name: "Didox.zip", data: zip([{ name: "one.zip", data: download("AAA", wrong) }]) },
    ]);
    expect(textOf(blocks[1])).toContain("CHECK line 1: 100.00 + 0.00 = 100.00, the document says 130.00");
  });

  it("reads a Didox JSON that is attached by itself, and other JSON as text", async () => {
    const { blocks } = await readAttachments([
      { name: "inv.json", data: json(invoice("24", "100")) },
      { name: "package.json", data: json({ name: "x" }) },
    ]);
    expect(textOf(blocks[0])).toContain("INVOICE 24 of 2026-01-01 [312318957/24]");
    expect(textOf(blocks[1])).toBe('{"name":"x"}');
  });

  it("keeps reading other files of the archive next to the Didox ones", async () => {
    const { blocks } = await readAttachments([
      {
        name: "Mixed.zip",
        data: zip([
          { name: "one.zip", data: download("AAA", invoice("24", "100")) },
          { name: "notes.txt", data: bytes("hello") },
        ]),
      },
    ]);
    expect(noteOf(blocks[0])).toContain("1 Didox document(s) read by the program");
    expect(noteOf(blocks[0])).toContain("1 other file(s) read: notes.txt");
    expect(textOf(blocks[2])).toBe("hello");
  });
});

describe("minifyXml", () => {
  it("takes out the indentation between tags and nothing that holds data", () => {
    const xml =
      '<?xml version="1.0"?>\n<Factura>\n  <No>12</No>\n  <Note>two  words\n  here</Note>\n</Factura>\n';
    expect(minifyXml(xml)).toBe(
      '<?xml version="1.0"?><Factura><No>12</No><Note>two  words\n  here</Note></Factura>',
    );
  });
});

describe("a customs declaration among the PDFs", () => {
  const declaration = () => makePdf(samplePages().map((p) => p.lines));

  it("is told by its footer: the program keeps the sheets and the item texts, and the model is told so", async () => {
    const read = await readAttachments([{ name: "gtd.pdf", data: declaration() }]);
    expect(read.gtd).toHaveLength(1);
    const pages = read.gtd[0]?.pages;
    expect(pages?.footer?.declarationNo).toBe("26003/04.11.2025/0090704");
    expect(pages?.present).toHaveLength(12);
    expect(pages?.items).toHaveLength(32);
    // The PDF itself still goes to the model (it reads the form pages), with a note after it.
    expect(read.blocks).toHaveLength(2);
    expect(read.blocks[0]).toMatchObject({ type: "document" });
    expect(noteOf(read.blocks[1])).toMatch(
      /customs declaration \(GTD\) 26003\/04\.11\.2025\/0090704: 12 of 12 sheets found/,
    );
    expect(noteOf(read.blocks[1])).toMatch(/gtd_declaration/);
  });

  it("a declaration with a sheet missing says which", async () => {
    const read = await readAttachments([
      { name: "gtd.pdf", data: makePdf(samplePages([7]).map((p) => p.lines)) },
    ]);
    expect(noteOf(read.blocks[1])).toMatch(/11 of 12 sheets found \(sheet 7 missing\)/);
  });

  it("is found inside an archive too", async () => {
    const read = await readAttachments([
      { name: "papers.zip", data: zip([{ name: "gtd.pdf", data: declaration() }]) },
    ]);
    expect(read.gtd).toHaveLength(1);
    expect(read.gtd[0]?.fileName).toBe("papers.zip/gtd.pdf");
  });

  it("another PDF is not one", async () => {
    const read = await readAttachments([{ name: "letter.pdf", data: makePdf([["Dear Sir", "Regards"]]) }]);
    expect(read.gtd).toEqual([]);
    expect(read.blocks).toHaveLength(1);
  });
});

describe("invoices inside archives", () => {
  /** An invoice page (Uzbek Latin, ASCII: the test PDFs are) with its own number. */
  const page = (number: string, seller = "301234567", total = "224 000,00") => [
    `Hisob-faktura No ${number} dan 15.03.2024`,
    `Sotuvchi: ALFA ${seller} MChJ STIR ${seller}`,
    "Xaridor: BETA SERVIS MChJ STIR 307654321",
    "T/r Mahsulot nomi O'lchov birligi Miqdori Narxi Yetkazib berish qiymati QQS stavkasi QQS summasi Jami",
    "1 Suv ichimlik dona 100 2 000,00 200 000,00 12 24 000,00 224 000,00",
    `Jami 200 000,00 24 000,00 ${total}`,
  ];
  const pdfOf = (number: string) => makePdf([page(number)]);

  it("are read by the program: documents of the chat, one summary for the model, no file sent", async () => {
    const read = await readAttachments([
      {
        name: "fakturalar.zip",
        data: zip([
          { name: "1.pdf", data: pdfOf("101") },
          { name: "papka/2.pdf", data: pdfOf("102") },
          { name: "3.pdf", data: pdfOf("103") },
        ]),
      },
    ]);
    expect(read.didox.map((d) => d.number)).toEqual(["101", "102", "103"]);
    expect(read.didox[1]?.fileName).toBe("fakturalar.zip/papka/2.pdf");
    expect(read.didox.every((d) => d.issues.length === 0)).toBe(true);
    // The note, and the one summary of all three; the files themselves are not sent.
    expect(read.blocks).toHaveLength(2);
    expect(noteOf(read.blocks[0])).toContain("3 Didox document(s) read by the program");
    expect(JSON.stringify(read.blocks)).not.toContain("application/pdf");
    expect(read.info).toEqual([expect.objectContaining({ name: "fakturalar.zip", kind: "archive" })]);
  });

  it("leave a PDF that is no invoice, or does not check itself, to the model as a file", async () => {
    const broken = makePdf([page("104", "301234567", "999 999,00")]);
    const read = await readAttachments([
      {
        name: "mix.zip",
        data: zip([
          { name: "ok.pdf", data: pdfOf("101") },
          { name: "letter.pdf", data: makePdf([["Dear Sir", "Regards"]]) },
          { name: "broken.pdf", data: broken },
        ]),
      },
    ]);
    expect(read.didox.map((d) => d.number)).toEqual(["101"]);
    const files = read.blocks.filter(
      (b) => b.type === "document" && (b as { source?: { type?: string } }).source?.type === "base64",
    );
    expect(files.map((b) => (b as { title?: string }).title)).toEqual([
      "mix.zip/letter.pdf",
      "mix.zip/broken.pdf",
    ]);
  });

  it("are the same document as the Didox JSON of the one invoice, whichever is read", async () => {
    const json = new TextEncoder().encode(
      JSON.stringify({
        facturaid: "didox-101",
        facturadoc: { facturano: "101", facturadate: "2024-03-15" },
        sellertin: "301234567",
        seller: { name: "ALFA" },
        buyertin: "307654321",
        buyer: { name: "BETA" },
        productlist: {
          products: [
            {
              ordno: 1,
              name: "Suv ichimlik",
              count: 100,
              summa: 2000,
              deliverysum: 200000,
              vatrate: 12,
              vatsum: 24000,
              deliverysumwithvat: 224000,
            },
          ],
        },
      }),
    );
    const read = await readAttachments([
      {
        name: "ikkisi.zip",
        data: zip([
          { name: "hujjat.json", data: json },
          { name: "boshqa-nom.pdf", data: pdfOf("101") },
        ]),
      },
    ]);
    expect(read.didox).toHaveLength(2);
    expect(batchOf(read.didox).postable).toHaveLength(1);
  });

  it("go through the same limits as the rest: many are read, a hundred scanned pictures are not all tried", async () => {
    const lines = page("201");
    let tried = 0;
    const ocr: Ocr = async () => {
      tried += 1;
      return { lines, unsureWords: 0 };
    };
    // A PNG header of a page-sized picture, enough for the size check.
    const png = new Uint8Array(40);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    new DataView(png.buffer).setUint32(16, 1600);
    new DataView(png.buffer).setUint32(20, 1200);
    const read = await readAttachments(
      [
        {
          name: "scans.zip",
          data: zip(Array.from({ length: 45 }, (_, i) => ({ name: `s${i}.png`, data: png, stored: true }))),
        },
      ],
      undefined,
      ocr,
    );
    expect(tried).toBe(40);
    // The same invoice 40 times is one document in the batch; the other five pictures go to the model.
    expect(read.didox).toHaveLength(40);
    expect(batchOf(read.didox).postable).toHaveLength(1);
    expect(read.blocks.filter((b) => b.type === "image")).toHaveLength(5);
  });

  it("the pictures of a message are tried within the time given to archives, the rest go to the model", async () => {
    vi.useFakeTimers();
    try {
      let tried = 0;
      const ocr: Ocr = async () => {
        tried += 1;
        vi.advanceTimersByTime(60_000);
        return null;
      };
      const png = new Uint8Array(40);
      png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
      new DataView(png.buffer).setUint32(16, 1600);
      new DataView(png.buffer).setUint32(20, 1200);
      const read = await readAttachments(
        [
          {
            name: "slow.zip",
            data: zip(Array.from({ length: 6 }, (_, i) => ({ name: `s${i}.png`, data: png, stored: true }))),
          },
        ],
        undefined,
        ocr,
      );
      // 60 s each: after three (180 s) the 150 s of the archive's share is spent.
      expect(tried).toBe(3);
      expect(read.blocks.filter((b) => b.type === "image")).toHaveLength(6);
    } finally {
      vi.useRealTimers();
    }
  });

  const png = () => {
    const bytes = new Uint8Array(40);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    new DataView(bytes.buffer).setUint32(16, 1600);
    new DataView(bytes.buffer).setUint32(20, 1200);
    return bytes;
  };

  it("an OCR that hangs is let go after its time, and is charged for it: the share of the archive does not stretch", async () => {
    vi.useFakeTimers();
    try {
      let started = 0;
      const ocr: Ocr = () => {
        started += 1;
        return new Promise(() => undefined);
      };
      const reading = readAttachments(
        [
          {
            name: "hang.zip",
            data: zip(
              Array.from({ length: 12 }, (_, i) => ({ name: `s${i}.png`, data: png(), stored: true })),
            ),
          },
        ],
        undefined,
        ocr,
      );
      await vi.advanceTimersByTimeAsync(400_000);
      const read = await reading;
      // 35 s each: four of them, then 10 s of the 150 are left for a fifth; no sixth is started.
      expect(started).toBe(5);
      expect(read.blocks.filter((b) => b.type === "image")).toHaveLength(12);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Stop ends the reading at once, even in the middle of a picture", async () => {
    const stop = new AbortController();
    const ocr: Ocr = () => new Promise(() => undefined);
    const reading = readAttachments(
      [{ name: "p.zip", data: zip([{ name: "s.png", data: png(), stored: true }]) }],
      undefined,
      ocr,
      stop.signal,
    );
    setTimeout(() => stop.abort(), 10);
    await expect(reading).rejects.toMatchObject({ code: "AI_ABORTED" });
    // Already stopped before it starts.
    await expect(
      readAttachments(
        [{ name: "a.txt", data: new TextEncoder().encode("x") }],
        undefined,
        undefined,
        stop.signal,
      ),
    ).rejects.toMatchObject({ code: "AI_ABORTED" });
  });

  it("a PDF beside one XML is its picture only when it is no invoice of its own", async () => {
    const xml = new TextEncoder().encode("<doc>1</doc>");
    // Same name: the picture of that XML, left out.
    const same = await readAttachments([
      {
        name: "a.zip",
        data: zip([
          { name: "x.xml", data: xml },
          { name: "x.pdf", data: pdfOf("301") },
        ]),
      },
    ]);
    expect(same.didox).toHaveLength(0);
    // Other names, and it is an invoice that checks itself: read.
    const other = await readAttachments([
      {
        name: "b.zip",
        data: zip([
          { name: "x.xml", data: xml },
          { name: "y.pdf", data: pdfOf("302") },
        ]),
      },
    ]);
    expect(other.didox.map((d) => d.number)).toEqual(["302"]);
    // Other names, and no invoice: taken for the picture of the XML, as before.
    const picture = await readAttachments([
      {
        name: "c.zip",
        data: zip([
          { name: "x.xml", data: xml },
          { name: "y.pdf", data: makePdf([["Dear Sir", "Regards"]]) },
        ]),
      },
    ]);
    expect(JSON.stringify(picture.blocks)).toContain("the XML of the same document is read instead");
    expect(JSON.stringify(picture.blocks)).not.toContain("application/pdf");
  });

  it("the share of invoices is one for the whole message, and a file past it is not even opened", async () => {
    const batch = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        name: `f${from + i}.pdf`,
        data: pdfOf(String(5000 + from + i)),
      }));
    const read = await readAttachments([
      { name: "one.zip", data: zip(batch(0, 180)) },
      {
        name: "two.zip",
        data: zip([
          ...batch(180, 140),
          { name: "broken.pdf", data: new TextEncoder().encode("%PDF-1.4 junk") },
        ]),
      },
    ]);
    expect(read.didox).toHaveLength(300);
    const said = JSON.stringify(read.blocks);
    expect(said).toContain("(more than 300 invoices in one message)");
    // The broken one came after the share was used: named as past it, not as unreadable.
    expect(said).toContain("broken.pdf (more than 300 invoices in one message)");
    expect(said).not.toContain("broken.pdf (could not be read)");
  }, 120_000);

  it("are limited in number: past three hundred, the rest are named as not read", async () => {
    const files = Array.from({ length: 305 }, (_, i) => ({
      name: `f${i}.pdf`,
      data: pdfOf(String(1000 + i)),
    }));
    const read = await readAttachments([{ name: "many.zip", data: zip(files) }]);
    expect(read.didox).toHaveLength(300);
    expect(JSON.stringify(read.blocks)).toContain("more than 300 invoices in one message");
  }, 120_000);
});
