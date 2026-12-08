import { copyFileSync, mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { readAttachments } from "../attachments.js";
import { type Ocr, type OcrWorker, tesseractOcr, unsureWordsOf } from "./ocr.js";
import { readInvoice } from "./read.js";

const require = createRequire(import.meta.url);

/** The language files as the installer puts them: both in one folder. */
function langFolder(): string {
  const dir = mkdtempSync(join(tmpdir(), "ocr-"));
  for (const lang of ["rus", "eng"]) {
    const from = join(dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`)), "4.0.0_best_int");
    copyFileSync(join(from, `${lang}.traineddata.gz`), join(dir, `${lang}.traineddata.gz`));
  }
  return dir;
}

const picture = (name: string) => new Uint8Array(readFileSync(join(__dirname, "fixtures", name)));

describe("words OCR is unsure of", () => {
  it("are those with letters under the confidence of a clear scan", () => {
    expect(
      unsureWordsOf([
        { text: "[Boga", confidence: 19 },
        { text: "Булут", confidence: 93 },
        { text: "224", confidence: 30 },
        { text: "|", confidence: 10 },
        { text: "wT", confidence: 69 },
        // A one-letter unit (л, м, т) that OCR is unsure of counts too.
        { text: "л", confidence: 40 },
      ]),
    ).toBe(3);
  });
});

// These run the real Tesseract (a second or two for the first picture): the check that the whole way from a picture to a
// checked document works, and that a picture OCR is not sure of is refused.
describe("an invoice picture read by Tesseract, on this PC", () => {
  const ocr: Ocr = tesseractOcr({ langPath: langFolder() });
  afterAll(() => undefined);

  it("a clear scan becomes the checked document, with the unit OCR drew in Latin letters put right", async () => {
    const read = await ocr(picture("invoice-clean.png"));
    expect(read).not.toBeNull();
    if (!read) return;
    const got = readInvoice(read.lines, "ocr", "scan.png", read.unsureWords);
    expect(got.ok).toBe(true);
    if (!got.ok) return;
    expect(got.document).toMatchObject({
      number: "0000123",
      date: "2024-03-15",
      seller: { tin: "301234567" },
      buyer: { tin: "307654321" },
      totals: { total: 44800000 },
      issues: [],
    });
    expect(got.document.lines.map((l) => [l.name, l.unit, l.qty])).toEqual([
      ["Вода питьевая Булут 0.5 л", "шт", 100],
      ["Салфетки влажные био", "уп", 40],
    ]);
  }, 60_000);

  it("a scan with a garbled word and a border read as a digit is refused, and the model gets the picture", async () => {
    const read = await ocr(picture("invoice-garbled.png"));
    expect(read).not.toBeNull();
    if (!read) return;
    expect(read.unsureWords).toBeGreaterThan(0);
    expect(readInvoice(read.lines, "ocr", "foto.png", read.unsureWords).ok).toBe(false);
  }, 60_000);

  it("is used by the attachments: the clear scan is a Didox-style document in the chat, the other stays a picture", async () => {
    const files = [
      { name: "scan.png", data: picture("invoice-clean.png") },
      { name: "foto.png", data: picture("invoice-garbled.png") },
    ];
    const got = await readAttachments(files, undefined, ocr);
    expect(got.didox).toHaveLength(1);
    expect(got.didox[0]).toMatchObject({ number: "0000123", fileName: "scan.png" });
    expect(got.blocks[0]).toMatchObject({ type: "document", title: expect.stringContaining("Didox") });
    expect(got.blocks[1]).toMatchObject({ type: "image" });
    expect(got.info.map((i) => i.kind)).toEqual(["image", "image"]);
  }, 90_000);

  it("never fails an attachment: an OCR that breaks, or answers nothing, leaves the picture for the model", async () => {
    const broken: Ocr = async () => {
      throw new Error("worker died");
    };
    const empty: Ocr = async () => null;
    for (const bad of [broken, empty]) {
      const got = await readAttachments(
        [{ name: "scan.png", data: picture("invoice-clean.png") }],
        undefined,
        bad,
      );
      expect(got.didox).toHaveLength(0);
      expect(got.blocks[0]).toMatchObject({ type: "image" });
    }
  });
});

describe("the OCR worker", () => {
  const page = { data: { text: "line one\n\nline two", blocks: [] } };
  const worker = (recognize: OcrWorker["recognize"]): OcrWorker & { ended: boolean } => {
    const w = {
      ended: false,
      recognize,
      terminate: async () => {
        w.ended = true;
      },
    };
    return w;
  };

  it("is thrown away when a recognition fails, and the next picture gets a fresh one", async () => {
    const made: ReturnType<typeof worker>[] = [];
    const ocr = tesseractOcr(
      { langPath: "x" },
      {
        start: async () => {
          const w = worker(async () => {
            if (made.length === 1) throw new Error("worker died");
            return page;
          });
          made.push(w);
          return w;
        },
      },
    );
    expect(await ocr(new Uint8Array([1]))).toBeNull();
    expect(made[0]?.ended).toBe(true);
    expect(await ocr(new Uint8Array([1]))).toEqual({ lines: ["line one", "line two"], unsureWords: 0 });
    expect(made).toHaveLength(2);
    // A worker that works is kept for the next picture.
    expect(await ocr(new Uint8Array([1]))).not.toBeNull();
    expect(made).toHaveLength(2);
  });

  it("gives a picture only so long: a read that hangs is dropped and the worker replaced", async () => {
    let made = 0;
    const ocr = tesseractOcr(
      { langPath: "x" },
      {
        deadlineMs: 20,
        start: async () => {
          made += 1;
          return worker(made === 1 ? () => new Promise(() => undefined) : async () => page);
        },
      },
    );
    expect(await ocr(new Uint8Array([1]))).toBeNull();
    expect(await ocr(new Uint8Array([1]))).not.toBeNull();
    expect(made).toBe(2);
  });

  it("is null, not an error, when the worker cannot be started at all", async () => {
    const ocr = tesseractOcr(
      { langPath: "x" },
      {
        start: async () => {
          throw new Error("no language files");
        },
      },
    );
    expect(await ocr(new Uint8Array([1]))).toBeNull();
  });
});
