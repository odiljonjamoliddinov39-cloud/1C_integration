/**
 * Reading the text of a picture (an invoice photographed or scanned) with Tesseract, on this PC, no model. The text is only the
 * first step: the invoice is taken from it only when it checks itself (parse.ts), and the words OCR was unsure of are counted so
 * that a garbled name or unit sends the picture to the model instead.
 */

export interface OcrRead {
  /** The text, one entry per line, columns kept apart by runs of spaces. */
  lines: string[];
  /** Words with letters that OCR itself was not sure of. */
  unsureWords: number;
}

export type Ocr = (image: Uint8Array) => Promise<OcrRead | null>;

export interface OcrSetup {
  /** The folder with rus.traineddata.gz and eng.traineddata.gz. */
  langPath: string;
  /** Where tesseract.js keeps its worker and its core when they are not where the package puts them (outside an asar). */
  workerPath?: string;
  corePath?: string;
  /** Scales a picture to a size OCR reads well (about 2000 px wide); null: leave it. */
  prepare?: (image: Uint8Array) => Uint8Array | null;
}

/** A word is unsure under this confidence (the clear words of a good scan are 85 and over). */
export const UNSURE_BELOW = 70;

interface Word {
  text: string;
  confidence: number;
}

/** How many words with letters OCR was not sure of. */
export function unsureWordsOf(words: Word[]): number {
  return words.filter((w) => /\p{L}/u.test(w.text) && w.confidence < UNSURE_BELOW).length;
}

/** The most one picture is given to be read before it goes to the model. */
export const OCR_DEADLINE_MS = 30_000;

/** What Tesseract's worker offers, as far as it is used here (and what a test stands in for). */
export interface OcrWorker {
  recognize(
    image: Buffer,
    options: object,
    output: { blocks: boolean },
  ): Promise<{
    data: { text: string; blocks: { paragraphs: { lines: { words: Word[] }[] }[] }[] | null };
  }>;
  terminate(): Promise<unknown>;
}

/** Tesseract on this PC; the worker is made when the first picture comes and kept for the next. */
export function tesseractOcr(
  setup: OcrSetup,
  deps: { start?: () => Promise<OcrWorker>; deadlineMs?: number } = {},
): Ocr {
  let worker: Promise<OcrWorker> | null = null;
  const start =
    deps.start ??
    (async () => {
      const { createWorker } = await import("tesseract.js");
      const w = await createWorker(["rus", "eng"], 1, {
        langPath: setup.langPath,
        gzip: true,
        cacheMethod: "none",
        ...(setup.workerPath ? { workerPath: setup.workerPath } : {}),
        ...(setup.corePath ? { corePath: setup.corePath } : {}),
      });
      // Blocks of text with the columns kept apart by spaces: a table is read row by row.
      await w.setParameters({ tessedit_pageseg_mode: "4" as never, preserve_interword_spaces: "1" });
      return w as unknown as OcrWorker;
    });
  /** A worker that failed or timed out is thrown away: the next picture gets a fresh one. */
  const discard = (broken: Promise<OcrWorker>) => {
    if (worker === broken) worker = null;
    void broken.then((w) => w.terminate()).catch(() => undefined);
  };
  return async (image) => {
    const current = (worker ??= start());
    try {
      const w = await current;
      const prepared = setup.prepare?.(image) ?? image;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("OCR deadline")), deps.deadlineMs ?? OCR_DEADLINE_MS);
      });
      try {
        const { data } = await Promise.race([
          w.recognize(Buffer.from(prepared), {}, { blocks: true }),
          deadline,
        ]);
        const words = (data.blocks ?? []).flatMap((b) =>
          b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)),
        );
        return {
          lines: data.text.split("\n").filter((l) => l.trim() !== ""),
          unsureWords: unsureWordsOf(words),
        };
      } finally {
        clearTimeout(timer);
      }
    } catch {
      discard(current);
      return null;
    }
  };
}
