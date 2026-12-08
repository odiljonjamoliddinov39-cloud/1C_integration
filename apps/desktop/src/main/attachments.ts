/**
 * Files attached to a question, turned into what the model reads. Images and PDFs go as they are
 * (the model sees the pages); spreadsheets, Word files and text files are read here and go as
 * text, so they cost fewer tokens and need no viewer on the server. Spreadsheets and CSV files are
 * also kept whole as tables (tables.ts): a large one goes as a summary, and the model reads the
 * rest with read_attachment.
 */
import type { AiContentBlock } from "@platform/shared";
import mammoth from "mammoth";
import readXlsxFile from "read-excel-file/node";

import type { AssistantFile, AttachmentInfo } from "../shared/ipc.js";
import { type DidoxDocument, batchOf, describeBatch, parseDidoxDocument } from "./didox/document.js";
import { type BankStatement, describeBankStatement, parseBankStatement } from "./bank/statement.js";
import { type GtdFile, gtdNote, isDeclaration, readPages } from "./gtd/pages.js";
import { readPdfPages } from "./gtd/pdf-text.js";
import { couldBeAPage } from "./invoice/image.js";
import type { Ocr } from "./invoice/ocr.js";
import { readInvoice } from "./invoice/read.js";
import { type TableFile, cellText, describeTable, parseCsv } from "./tables.js";
import { isRar, readRar } from "./rar.js";
import { type ZipEntry, ZipError, readZip } from "./zip.js";

/** The longest side the model looks at; larger photos are scaled down before they are sent. */
const IMAGE_SIDE = 1568;
/** The API refuses larger images. */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Text taken from one Word or text file. */
const MAX_TEXT_CHARS = 150_000;
/** Files read from one archive, and how much they may add up to once unpacked. */
const ATTACHMENT_FILE_BYTES = 10 * 1024 * 1024;
const MAX_ARCHIVE_FILES = 60;
/** The attached archive, and archives inside it, inside those. */
const MAX_ARCHIVE_DEPTH = 3;
const MAX_ARCHIVE_BYTES = 30 * 1024 * 1024;
/** What is read inside an archive (images are told by their extension here, not by content). */
const ARCHIVE_EXTENSIONS = new Set([
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".xlsx",
  ".xlsm",
  ".xltx",
  ".xltm",
  ".csv",
  ".tsv",
  ".docx",
  ".txt",
  ".xml",
  ".json",
  ".md",
]);

/** Scales a PNG or JPEG down and re-encodes it as JPEG; null when it cannot read the image. */
export type ShrinkImage = (data: Uint8Array, maxSide: number) => Uint8Array | null;

export class AttachmentError extends Error {
  constructor(
    readonly code: "FILE_TYPE" | "FILE_TOO_LARGE" | "FILE_UNREADABLE" | "AI_ABORTED",
    message: string,
  ) {
    super(message);
  }
}

export interface ReadAttachments {
  blocks: AiContentBlock[];
  info: AttachmentInfo[];
  /** Spreadsheets and CSV files, whole, for read_attachment. */
  tables: TableFile[];
  /** Didox documents read by the program, whole, for propose_didox_invoices. */
  didox: DidoxDocument[];
  /** Bank statements read by the program, whole, for propose_bank_payments. */
  bank: BankStatement[];
  /** Customs declarations (GTD) found among the PDFs: their footers and item texts, read by the program, for gtd_declaration. */
  gtd: GtdFile[];
}

export async function readAttachments(
  files: AssistantFile[],
  shrink?: ShrinkImage,
  ocr?: Ocr,
  signal?: AbortSignal,
): Promise<ReadAttachments> {
  const blocks: AiContentBlock[] = [];
  const info: AttachmentInfo[] = [];
  const tables: TableFile[] = [];
  const didox: DidoxDocument[] = [];
  const bank: BankStatement[] = [];
  const gtd: GtdFile[] = [];
  const budget: Budget = { sent: 0, invoices: 0, signal };
  // Reading a picture takes seconds: the first few loose pictures of a message are tried as invoices, the rest go to the model as
  // they are. The pictures in archives have a larger share, with a time limit.
  const tried = ocr && limited(ocr, OCR_PICTURES_PER_MESSAGE, Number.POSITIVE_INFINITY, signal);
  const triedInArchives = ocr && limited(ocr, OCR_PICTURES_IN_ARCHIVES, OCR_TIME_IN_ARCHIVES_MS, signal);
  for (const file of files) {
    if (signal?.aborted) throw new AttachmentError("AI_ABORTED", "Stopped");
    if (isArchiveName(file.name)) {
      const archive = await readArchive(file, budget, shrink, triedInArchives);
      blocks.push(...archive.blocks);
      info.push({ name: file.name, kind: "archive", size: file.data.byteLength });
      tables.push(...archive.tables);
      didox.push(...archive.didox);
      bank.push(...archive.tables.flatMap((table) => parseBankStatement(table) ?? []));
      gtd.push(...archive.gtd);
      continue;
    }
    const read = await readOne(file, shrink, tried);
    budget.sent += pagesSize(read.block);
    blocks.push(read.block);
    if (read.gtd) {
      blocks.push({ type: "text", text: gtdNote(read.gtd) });
      gtd.push(read.gtd);
    }
    info.push({ name: file.name, kind: read.kind, size: file.data.byteLength });
    if (read.table) tables.push(read.table);
    if (read.didox) {
      didox.push(read.didox);
      // An invoice the program read from a PDF or a picture is counted against the message's share (archives have the rest).
      if (read.kind === "pdf" || read.kind === "image") budget.invoices += 1;
    }
    if (read.bank) bank.push(read.bank);
  }
  return { blocks, info, tables, didox, bank, gtd };
}

async function readOne(
  { name, data }: AssistantFile,
  shrink?: ShrinkImage,
  ocr?: Ocr,
): Promise<{
  block: AiContentBlock;
  kind: AttachmentInfo["kind"];
  table?: TableFile;
  didox?: DidoxDocument;
  bank?: BankStatement;
  gtd?: GtdFile;
}> {
  const extension = extensionOf(name);
  const image = imageType(data);
  if (image) {
    // An invoice photographed or scanned: read by the program when it checks itself; else the model reads the picture.
    const doc = ocr && couldBeAPage(data) ? await invoiceFromPicture(data, name, ocr) : null;
    if (doc) return { block: didoxBlock(name, [doc]), kind: "image", didox: doc };
    return { block: imageBlock(data, image, shrink, name), kind: "image" };
  }
  if (extension === ".pdf" || startsWith(data, "%PDF-")) {
    if (!startsWith(data, "%PDF-")) throw unreadable(name);
    // A customs declaration has a clean footer on every page: the program reads that text, the model reads the form pages.
    const text = await readPdfPages(data);
    const pages = text ? readPages(text) : null;
    // An invoice with a text layer (Didox's printed form, a 1C print): the program reads it when it checks itself.
    if (text && !(pages && isDeclaration(pages))) {
      const got = readInvoice(
        text.flatMap((p) => p.lines),
        "pdf",
        name,
      );
      if (got.ok) return { block: didoxBlock(name, [got.document]), kind: "pdf", didox: got.document };
    }
    return {
      block: {
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: base64(data) },
        title: name,
      },
      kind: "pdf",
      ...(pages && isDeclaration(pages) ? { gtd: { fileName: name, pages } } : {}),
    };
  }
  if ([".xlsx", ".xlsm", ".xltx", ".xltm"].includes(extension)) {
    const table = await spreadsheet(data, name);
    const bank = parseBankStatement(table);
    return bank && isWorthSummarising(bank)
      ? { block: bankBlock(bank), kind: "spreadsheet", table, bank }
      : { block: tableBlock(table), kind: "spreadsheet", table };
  }
  if (extension === ".csv" || extension === ".tsv") {
    const table = { name, sheets: [{ name, rows: parseCsv(decodeText(data)) }] };
    const bank = parseBankStatement(table);
    return bank && isWorthSummarising(bank)
      ? { block: bankBlock(bank), kind: "text", table, bank }
      : { block: tableBlock(table), kind: "text", table };
  }
  if (extension === ".docx") {
    try {
      const { value } = await mammoth.extractRawText({ buffer: Buffer.from(data) });
      return { block: textBlock(name, value), kind: "document" };
    } catch {
      throw unreadable(name);
    }
  }
  if (extension === ".xml") {
    return { block: textBlock(name, minifyXml(decodeText(data))), kind: "text" };
  }
  if (extension === ".json") {
    const text = decodeText(data);
    const didox = didoxFromJson(text);
    if (didox) return { block: didoxBlock(name, [didox]), kind: "text", didox };
    return { block: textBlock(name, text), kind: "text" };
  }
  if ([".txt", ".md"].includes(extension)) {
    const text = decodeText(data);
    // A bank's text export (fields between ~ or | or ;, perhaps no headings): read as a statement.
    if (extension === ".txt") {
      const rows = parseCsv(text);
      if (rows.filter((row) => row.length >= 4).length >= 2) {
        const table = { name, sheets: [{ name, rows }] };
        const bank = parseBankStatement(table);
        if (bank && isWorthSummarising(bank)) return { block: bankBlock(bank), kind: "text", table, bank };
      }
    }
    return { block: textBlock(name, text), kind: "text" };
  }
  if (extension === ".xls" || extension === ".doc") {
    throw new AttachmentError(
      "FILE_TYPE",
      `${name}: old Office format; save it as ${extension === ".xls" ? ".xlsx" : ".docx"} or PDF and attach it again`,
    );
  }
  throw new AttachmentError(
    "FILE_TYPE",
    `${name}: this kind of file is not supported (PDF, images, Excel, Word and text files are)`,
  );
}

/**
 * An XML document with the indentation and line breaks between its tags taken out. Nothing that holds
 * data changes, but a pretty-printed ЭСФ is a third smaller, and every step of a question sends it again.
 */
export function minifyXml(xml: string): string {
  return xml.replace(/>\s+</g, "><").replace(/^\s+|\s+$/g, "");
}

const isArchiveName = (name: string) => [".zip", ".rar"].includes(extensionOf(name));

/** The entries of a .zip or a .rar, told by the first bytes (a renamed file is what its content says). */
async function readEntries(data: Uint8Array): Promise<ZipEntry[]> {
  return isRar(data) ? readRar(data) : readZip(data);
}

const extensionOf = (name: string) => name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";

/**
 * What goes to the model as pages and pictures (base64) in one question. The API refuses a request
 * of 32 MB, and the whole chat goes with every step, so a pile of scans must not fill it.
 */
interface Budget {
  sent: number;
  /** Invoices the program has read out of PDFs and pictures in this message, loose and in archives alike. */
  invoices: number;
  /** The user pressed Stop: the reading ends at once. */
  signal?: AbortSignal | undefined;
}
const MAX_PAGES_CHARS = 14_000_000;

const pagesSize = (block: AiContentBlock) => {
  const source = block.source as { type?: string; data?: string } | undefined;
  return source?.type === "base64" ? (source.data?.length ?? 0) : 0;
};

/**
 * What stays of earlier questions' pages and pictures once they were answered: their names. They
 * are the bulk of a chat, the model has already read them, and keeping them would stop a long
 * chat of scans after a few questions.
 */
export function dropPages<T extends { role: string; content: unknown }>(messages: T[]): T[] {
  return messages.map((message) => {
    if (message.role !== "user" || !Array.isArray(message.content)) return message;
    const blocks = message.content as AiContentBlock[];
    if (!blocks.some((block) => pagesSize(block) > 0)) return message;
    const content = blocks.map((block) =>
      pagesSize(block) > 0
        ? {
            type: "text",
            text: `[${typeof block.title === "string" ? block.title : "A picture"} was attached earlier; its pages are no longer kept in the chat. Attach it again to look at it again.]`,
          }
        : block,
    );
    return { ...message, content };
  });
}

/** A Didox document read from JSON text, or null when the text is some other JSON. */
function didoxFromJson(text: string): DidoxDocument | null {
  try {
    return parseDidoxDocument(JSON.parse(text));
  } catch {
    return null;
  }
}

/** The most the program waits for one picture to be read before the model is given the picture instead. */
const OCR_TIMEOUT_MS = 35_000;
/** How many loose pictures of one message are tried as invoices. */
const OCR_PICTURES_PER_MESSAGE = 3;
/** An archive of scanned invoices is attached to be read: more pictures, within a time all together. */
const OCR_PICTURES_IN_ARCHIVES = 40;
const OCR_TIME_IN_ARCHIVES_MS = 150_000;
/** Invoices the program reads out of archives in one message (they cost no model step). */
const MAX_ARCHIVE_INVOICES = 300;
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);

/**
 * The OCR given to a group of pictures: at most so many of them, and so much time all together (each attempt is held to what is
 * left, and what it took is charged whether it finished or not); the rest go to the model. A Stop ends it at once.
 */
function limited(ocr: Ocr, pictures: number, ms: number, signal?: AbortSignal): Ocr {
  let left = pictures;
  let spent = 0;
  return async (image) => {
    if (signal?.aborted) throw new AttachmentError("AI_ABORTED", "Stopped");
    const remaining = ms - spent;
    if (left-- <= 0 || remaining <= 0) return null;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const give = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), Math.min(remaining, OCR_TIMEOUT_MS));
    });
    const stopped = new Promise<never>((_, reject) => {
      signal?.addEventListener("abort", () => reject(new AttachmentError("AI_ABORTED", "Stopped")), {
        once: true,
      });
    });
    try {
      return await Promise.race([ocr(image), give, stopped]);
    } finally {
      clearTimeout(timer);
      spent += Date.now() - started;
    }
  };
}

async function invoiceFromPicture(data: Uint8Array, name: string, ocr: Ocr): Promise<DidoxDocument | null> {
  try {
    const read = await ocr(data);
    if (!read) return null;
    const got = readInvoice(read.lines, "ocr", name, read.unsureWords);
    return got.ok ? got.document : null;
  } catch (error) {
    // A Stop is the user's answer; any other failure is only the extra not working: the model gets the picture as before.
    if (error instanceof AttachmentError) throw error;
    return null;
  }
}

/** What the model reads in place of Didox's JSON and PDF: the documents, checked, in a few lines each. */
function didoxBlock(title: string, documents: DidoxDocument[]): AiContentBlock {
  return {
    type: "document",
    source: { type: "text", media_type: "text/plain", data: describeBatch(batchOf(documents)) },
    title: `${title} (Didox documents)`,
  };
}

/** The name of a document's files without the extension and Didox's "_original" suffix. */
const documentStem = (entryName: string) =>
  entryName
    .replace(/\.[^./]+$/, "")
    .replace(/-\d+$/, "")
    .replace(/_original$/i, "")
    .toLowerCase();

/** What is collected while an archive, and the archives inside it, are read. */
interface Walk {
  budget: Budget;
  blocks: AiContentBlock[];
  tables: TableFile[];
  /** Customs declarations among the PDFs. */
  gtd: GtdFile[];
  read: string[];
  /** Didox documents, read by the program: they go as one summary, not as files. */
  didox: DidoxDocument[];
  /** Pictures, signatures and notes that come with Didox documents and are not sent. */
  leftOut: number;
  skipped: string[];
  /** Bytes unpacked so far, files and archives inside archives alike. */
  total: number;
  /** Files of a supported kind that were found (not counting archives). */
  supported: number;
}

/**
 * A .zip is opened here and each file in it is read as if it had been attached by itself, named
 * "archive.zip/folder/file.xlsx". Archives inside it are opened too (Didox and similar services
 * pack every document into its own zip). A file in it that is not supported, or can not be read, is
 * left out and said so in a note at the start, so one odd file does not lose the rest.
 */
async function readArchive(
  { name, data }: AssistantFile,
  budget: Budget,
  shrink?: ShrinkImage,
  ocr?: Ocr,
): Promise<{ blocks: AiContentBlock[]; tables: TableFile[]; didox: DidoxDocument[]; gtd: GtdFile[] }> {
  const walk: Walk = {
    budget,
    blocks: [],
    tables: [],
    gtd: [],
    read: [],
    didox: [],
    leftOut: 0,
    skipped: [],
    total: 0,
    supported: 0,
  };
  await walkArchive(name, "", data, 1, walk, shrink, ocr);
  if (walk.read.length === 0 && walk.didox.length === 0) {
    const inside =
      walk.skipped.length > 0
        ? ` Found: ${walk.skipped.slice(0, 8).join("; ")}${walk.skipped.length > 8 ? "; …" : ""}.`
        : " The archive is empty.";
    throw walk.supported === 0
      ? new AttachmentError(
          "FILE_TYPE",
          `${name}: nothing in the archive can be read (PDF, images, Excel .xlsx/.xltx, Word .docx and text files can).${inside}`,
        )
      : new AttachmentError("FILE_UNREADABLE", `${name}: no file in the archive could be read.${inside}`);
  }
  const note = [
    walk.didox.length > 0
      ? `Archive ${name}: ${walk.didox.length} Didox document(s) read by the program${
          walk.leftOut > 0 ? ` (${walk.leftOut} PDF copies, signatures and notes with them are not sent)` : ""
        }${walk.read.length > 0 ? `; ${walk.read.length} other file(s) read: ${walk.read.join(", ")}` : ""}.`
      : `Archive ${name}: ${walk.read.length} file(s) read: ${walk.read.join(", ")}.`,
    walk.skipped.length > 0 ? `Not read: ${walk.skipped.join("; ")}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const didox = walk.didox.length > 0 ? [didoxBlock(name, walk.didox)] : [];
  return {
    blocks: [{ type: "text", text: note }, ...didox, ...walk.blocks],
    tables: walk.tables,
    didox: walk.didox,
    gtd: walk.gtd,
  };
}

async function walkArchive(
  top: string,
  inside: string,
  data: Uint8Array,
  depth: number,
  walk: Walk,
  shrink?: ShrinkImage,
  ocr?: Ocr,
): Promise<void> {
  let entries;
  try {
    entries = await readEntries(data);
  } catch (error) {
    // The attached archive itself can not be opened: that is the answer. One inside it is only skipped.
    if (depth === 1) throw archiveError(top, error);
    walk.skipped.push(
      `${inside.replace(/\/$/, "")} (${error instanceof ZipError ? error.message : "damaged"})`,
    );
    return;
  }
  // Didox's own JSON is read here, with no AI. Its PDF is the picture of the same document, and
  // its signatures and readme say nothing about the amounts, so none of them is sent.
  const didoxJson = new Map<string, DidoxDocument>();
  for (const entry of entries) {
    if (entry.directory || isNoise(entry.name) || extensionOf(entry.name) !== ".json") continue;
    if (entry.size > ATTACHMENT_FILE_BYTES) continue;
    try {
      const parsed = didoxFromJson(decodeText(entry.read()));
      if (parsed) didoxJson.set(entry.name, parsed);
    } catch {
      // not readable: it is reported below like any other file
    }
  }
  const didoxStems = new Set([...didoxJson.keys()].map(documentStem));

  // A document that comes both as XML and as PDF is read from the XML: it has all the data and is
  // small, while the PDF is only its picture.
  const stem = (entryName: string) => entryName.replace(/\.[^./]+$/, "").toLowerCase();
  const xml = entries.filter((e) => !e.directory && extensionOf(e.name) === ".xml");
  const pdf = entries.filter((e) => !e.directory && extensionOf(e.name) === ".pdf");
  const xmlStems = new Set(xml.map((e) => stem(e.name)));
  const pictureOfXml = (entryName: string) =>
    xmlStems.has(stem(entryName)) || (xml.length === 1 && pdf.length === 1);

  for (const entry of entries) {
    if (walk.budget.signal?.aborted) throw new AttachmentError("AI_ABORTED", "Stopped");
    if (entry.directory || isNoise(entry.name)) continue;
    const path = `${inside}${entry.name}`;
    const extension = extensionOf(entry.name);
    const parsed = didoxJson.get(entry.name);
    if (parsed) {
      walk.didox.push(parsed);
      walk.supported += 1;
      continue;
    }
    if (didoxJson.size > 0) {
      const picture = extension === ".pdf" && didoxStems.has(documentStem(entry.name));
      const signature = extension === ".p7s" || /(^|\/)readme\.txt$/i.test(entry.name);
      if (picture || signature) {
        walk.leftOut += 1;
        if (picture) walk.supported += 1;
        continue;
      }
    }
    // The PDF of a document that comes as XML too is only its picture. A name that says so settles it; one XML and one PDF with other
    // names are taken for a pair only when the PDF is no invoice of its own (it is tried below).
    const sameStem = xmlStems.has(stem(entry.name));
    const maybePicture = extension === ".pdf" && !sameStem && pictureOfXml(entry.name);
    if (extension === ".pdf" && sameStem) {
      walk.supported += 1;
      walk.skipped.push(`${path} (the XML of the same document is read instead)`);
      continue;
    }
    const nested = extension === ".zip" || extension === ".rar";
    if (!nested && !ARCHIVE_EXTENSIONS.has(extension)) {
      walk.skipped.push(`${path} (not a supported kind of file)`);
      continue;
    }
    if (nested && depth >= MAX_ARCHIVE_DEPTH) {
      walk.skipped.push(`${path} (archives are opened only ${MAX_ARCHIVE_DEPTH} levels deep)`);
      continue;
    }
    if (!nested) walk.supported += 1;
    // Past the share of invoices a message may have, a PDF or a picture is not even opened (it could only be one).
    if (
      !nested &&
      (extension === ".pdf" || IMAGE_EXTENSIONS.has(extension)) &&
      walk.budget.invoices >= MAX_ARCHIVE_INVOICES
    ) {
      walk.skipped.push(`${path} (more than ${MAX_ARCHIVE_INVOICES} invoices in one message)`);
      continue;
    }
    if (entry.size > ATTACHMENT_FILE_BYTES) {
      walk.skipped.push(`${path} (larger than 10 MB)`);
      continue;
    }
    if ((!nested && walk.read.length >= MAX_ARCHIVE_FILES) || walk.total + entry.size > MAX_ARCHIVE_BYTES) {
      walk.skipped.push(`${path} (the archive has more than is read at once)`);
      continue;
    }
    try {
      const bytes = entry.read();
      walk.total += entry.size;
      if (nested) {
        await walkArchive(top, `${path}/`, bytes, depth + 1, walk, shrink, ocr);
        continue;
      }
      const file = await readOne({ name: `${top}/${path}`, data: bytes }, shrink, ocr);
      // An invoice the program read (a PDF with a text layer, or a picture): it is one of the archive's documents, as Didox's own
      // JSON is, and the model gets the summary of all of them once, not the file.
      if (file.didox) {
        walk.budget.invoices += 1;
        walk.didox.push(file.didox);
        continue;
      }
      if (maybePicture) {
        walk.skipped.push(`${path} (the XML of the same document is read instead)`);
        continue;
      }
      const pages = pagesSize(file.block);
      if (pages > 0 && walk.budget.sent + pages > MAX_PAGES_CHARS) {
        walk.skipped.push(`${path} (too many pages and pictures for one question)`);
        continue;
      }
      walk.budget.sent += pages;
      walk.blocks.push(file.block);
      if (file.gtd) {
        walk.blocks.push({ type: "text", text: gtdNote(file.gtd) });
        walk.gtd.push(file.gtd);
      }
      if (file.table) walk.tables.push(file.table);
      walk.read.push(path);
    } catch (error) {
      // A Stop is not a file that could not be read: it ends the whole reading.
      if (error instanceof AttachmentError && error.code === "AI_ABORTED") throw error;
      const why =
        error instanceof ZipError && error.reason === "ENCRYPTED"
          ? "password-protected"
          : error instanceof AttachmentError && error.code === "FILE_TOO_LARGE"
            ? "too large"
            : "could not be read";
      walk.skipped.push(`${path} (${why})`);
    }
  }
}

/** Files that archivers and systems add themselves. */
const isNoise = (path: string) =>
  path.startsWith("__MACOSX/") || /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|~\$[^/]*)$/i.test(path);

function archiveError(name: string, error: unknown): AttachmentError {
  if (error instanceof ZipError) {
    if (error.reason === "ENCRYPTED") {
      return new AttachmentError(
        "FILE_UNREADABLE",
        `${name}: the archive is password-protected; unpack it and attach the files`,
      );
    }
    if (error.reason === "UNSUPPORTED") {
      return new AttachmentError(
        "FILE_UNREADABLE",
        `${name}: this kind of archive is not supported (${error.message}); attach the files themselves`,
      );
    }
    if (error.reason === "TOO_MANY") {
      return new AttachmentError("FILE_TOO_LARGE", `${name}: the archive has too many files`);
    }
  }
  return unreadable(name);
}

type ImageType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

/** By content, not by name: a renamed file would be refused by the API. */
function imageType(data: Uint8Array): ImageType | null {
  if (data[0] === 0x89 && startsWith(data.subarray(1), "PNG")) return "image/png";
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (startsWith(data, "GIF8")) return "image/gif";
  if (startsWith(data, "RIFF") && startsWith(data.subarray(8), "WEBP")) return "image/webp";
  return null;
}

function imageBlock(data: Uint8Array, type: ImageType, shrink: ShrinkImage | undefined, name: string) {
  let bytes = data;
  let mediaType: ImageType = type;
  // Photos of papers are often 4000 px and several MB; the model reads them as well at 1568 px.
  if (shrink && (type === "image/png" || type === "image/jpeg")) {
    let smaller: Uint8Array | null = null;
    try {
      smaller = shrink(data, IMAGE_SIDE);
    } catch {
      // sent as it is; the size check below still applies
    }
    if (smaller && smaller.byteLength < data.byteLength) {
      bytes = smaller;
      mediaType = "image/jpeg";
    }
  }
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new AttachmentError("FILE_TOO_LARGE", `${name}: the image is larger than 5 MB`);
  }
  return { type: "image", source: { type: "base64", media_type: mediaType, data: base64(bytes) } };
}

async function spreadsheet(data: Uint8Array, name: string): Promise<TableFile> {
  let sheets;
  try {
    sheets = await readXlsxFile(Buffer.from(data));
  } catch {
    throw unreadable(name);
  }
  return {
    name,
    sheets: sheets.map(({ sheet, data: rows }) => ({
      name: sheet,
      rows: rows.map((row) => row.map(cellText)),
    })),
  };
}

/**
 * A statement of a few payments is as cheap to send as it is to summarise: the model reads it whole. One that
 * names its own account is always read by the program: it is one account of a company's several, and the
 * others (which pass money through it, or take transfers from it) can only be told apart with it among them.
 */
const isWorthSummarising = (bank: BankStatement) =>
  bank.payments.length >= 5 || (bank.account !== "" && bank.payments.length >= 1);

/**
 * A bank statement the program has read: the model gets the totals and the exceptions, and enters
 * the payments with propose_bank_payments; the file itself stays on the PC for read_attachment.
 */
function bankBlock(bank: BankStatement): AiContentBlock {
  return {
    type: "document",
    source: {
      type: "text",
      media_type: "text/plain",
      data:
        `${describeBankStatement(bank)}\n` +
        `The rows are not sent. To enter the payments call propose_bank_payments (title only); ` +
        `to look at rows use read_attachment (file "${bank.fileName}", columns by letter).`,
    },
    title: bank.fileName,
  };
}

/** A table, whole when it is small, else its start and end and how to read the rest. */
function tableBlock(table: TableFile): AiContentBlock {
  return {
    type: "document",
    source: {
      type: "text",
      media_type: "text/plain",
      data: describeTable(table).text || "(the file is empty)",
    },
    title: table.name,
  };
}

/** UTF-8, or Windows-1251 as 1C and older Excel save CSV and text files in Uzbekistan. */
export function decodeText(data: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return new TextDecoder("windows-1251").decode(data);
  }
}

function textBlock(name: string, text: string): AiContentBlock {
  const cut =
    text.length > MAX_TEXT_CHARS
      ? `${text.slice(0, MAX_TEXT_CHARS)}\n… [cut: the file has ${text.length} characters; only the start is shown]`
      : text;
  return {
    type: "document",
    source: { type: "text", media_type: "text/plain", data: cut.trim() || "(the file is empty)" },
    title: name,
  };
}

function startsWith(data: Uint8Array, text: string): boolean {
  for (let i = 0; i < text.length; i++) if (data[i] !== text.charCodeAt(i)) return false;
  return true;
}

function base64(data: Uint8Array): string {
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("base64");
}

function unreadable(name: string): AttachmentError {
  return new AttachmentError("FILE_UNREADABLE", `${name}: the file could not be read; it may be damaged`);
}
