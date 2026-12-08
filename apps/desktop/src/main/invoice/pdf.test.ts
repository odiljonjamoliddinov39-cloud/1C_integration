import { describe, expect, it } from "vitest";

import { readAttachments } from "../attachments.js";
import { makePdf } from "../gtd/make-pdf.js";

/** An invoice in Uzbek (Latin), as a PDF with a text layer: Didox's printed form, or a 1C print. */
const PAGE = [
  "Hisob-faktura No 123 dan 15.03.2024",
  "Shartnoma No 45 dan 10.01.2024",
  "Sotuvchi: ALFA TRADE MChJ STIR 301234567",
  "Xaridor: BETA SERVIS MChJ STIR 307654321",
  "T/r Mahsulot nomi O'lchov birligi Miqdori Narxi Yetkazib berish qiymati QQS stavkasi QQS summasi Jami",
  "1 Suv ichimlik dona 100 2 000,00 200 000,00 12 24 000,00 224 000,00",
  "2 Salfetka nam quti 40 5 000,00 200 000,00 12 24 000,00 224 000,00",
  "Jami 400 000,00 48 000,00 448 000,00",
];

describe("an invoice PDF with a text layer", () => {
  it("is read by the program into the chat's Didox documents, and the model is sent the short summary, not the file", async () => {
    const got = await readAttachments([{ name: "faktura.pdf", data: makePdf([PAGE]) }]);
    expect(got.didox).toHaveLength(1);
    expect(got.didox[0]).toMatchObject({
      kind: "invoice",
      number: "123",
      date: "2024-03-15",
      seller: { tin: "301234567" },
      buyer: { tin: "307654321" },
      issues: [],
    });
    expect(got.didox[0]?.lines.map((l) => [l.name, l.unit, l.qty])).toEqual([
      ["Suv ichimlik", "dona", 100],
      ["Salfetka nam", "quti", 40],
    ]);
    expect(got.blocks[0]).toMatchObject({ type: "document", source: { type: "text" } });
    expect(JSON.stringify(got.blocks)).not.toContain("application/pdf");
    expect(got.info).toEqual([expect.objectContaining({ name: "faktura.pdf", kind: "pdf" })]);
  });

  it("goes to the model as the file when it does not check itself, or is no invoice", async () => {
    const broken = PAGE.map((l) => l.replace("Jami 400 000,00", "Jami 400 500,00"));
    for (const page of [broken, ["Akt sverki", "bir", "ikki", "uch", "to'rt"]]) {
      const got = await readAttachments([{ name: "x.pdf", data: makePdf([page]) }]);
      expect(got.didox).toHaveLength(0);
      expect(got.blocks[0]).toMatchObject({
        type: "document",
        source: { type: "base64", media_type: "application/pdf" },
      });
    }
  });

  it("is entered once however many times it is attached", async () => {
    const files = [
      { name: "a.pdf", data: makePdf([PAGE]) },
      { name: "b.pdf", data: makePdf([PAGE]) },
    ];
    const got = await readAttachments(files);
    expect(got.didox).toHaveLength(2);
    expect(got.didox[0]?.id).toBe(got.didox[1]?.id);
  });
});
