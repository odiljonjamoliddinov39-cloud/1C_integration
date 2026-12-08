import { describe, expect, it } from "vitest";

import { dateIn, parseInvoice, readFigures } from "./parse.js";
import { readInvoice } from "./read.js";

/** The printed form, as the text layer of a PDF gives it: one line per row, single spaces. */
const PDF = [
  "Счёт-фактура № 0000123 от 15.03.2024",
  "К договору № 45 от 10.01.2024",
  'Поставщик: ООО "ALFA TRADE" ИНН 301234567',
  'Покупатель: ООО "BETA SERVIS" ИНН 307654321',
  "№ Наименование товаров (услуг) Ед. изм. Кол-во Цена Стоимость поставки НДС % Сумма НДС Всего с НДС",
  "1 Вода питьевая Булут 0.5 л шт 100 2 000,00 200 000,00 12 24 000,00 224 000,00",
  "2 Салфетки влажные био уп 40 5 000,00 200 000,00 12 24 000,00 224 000,00",
  "Итого 400 000,00 48 000,00 448 000,00",
];

/** What OCR (psm 4, scaled twice) made of the same picture: columns kept by wide gaps, a word and a unit garbled. */
const OCR = [
  "Счёт-фактура № 0000123 от 15.03.2024",
  "К договору № 45 от 10.01.2024",
  'Поставщик: ООО "ALFA TRADE" ИНН 301234567',
  'Покупатель: ООО "BETA SERVIS" ИНН 307654321',
  "№      Наименование товаров (услуг)       Ед. изм. | Кол-во      Цена       Стоимость поставки      НДС % | Сумма НДС     Всего с НДС",
  "1 [Boga питьевая Булут 0.5 л                  wT            100        2 000,00 |200 000,00                      12          24 000,00        224 000,00",
  "2 | Салфетки влажные био                     уп            40          5 000,00 1200 000,00                     12          24 000,00        224 000,00",
  "Итого                                                                                     400 000,00                                  48 000,00        448 000,00",
];

describe("an invoice read from the text of a PDF", () => {
  it("is every field of the form, checked", () => {
    const got = parseInvoice(PDF);
    expect(got.ok).toBe(true);
    if (!got.ok) return;
    expect(got.invoice).toMatchObject({
      number: "0000123",
      date: "2024-03-15",
      seller: { tin: "301234567", name: 'ООО "ALFA TRADE"' },
      buyer: { tin: "307654321", name: 'ООО "BETA SERVIS"' },
      contract: { number: "45", date: "2024-01-10" },
    });
    expect(got.invoice.lines).toEqual([
      expect.objectContaining({
        name: "Вода питьевая Булут 0.5 л",
        unit: "шт",
        unitKnown: true,
        qty: 100,
        price: 2000,
        amount: 200000,
        vatRate: 12,
        vat: 24000,
        total: 224000,
      }),
      expect.objectContaining({ name: "Салфетки влажные био", unit: "уп", qty: 40, price: 5000 }),
    ]);
  });

  it("settles the space between thousands and the space between columns by the sums", () => {
    // "100 200 000,00" could be one number; only qty 100 × price 2 000 = amount 200 000 makes a line.
    const rows = PDF.map((l) => l.replace("100 2 000,00 200 000,00", "100 2 000,00 200 000,00"));
    expect(parseInvoice(rows).ok).toBe(true);
    expect(
      readFigures(["100", "2", "000,00", "200", "000,00", "12", "24", "000,00", "224", "000,00"], true)
        ?.fields,
    ).toEqual({
      qty: 100,
      price: 2000,
      amount: 200000,
      rate: 12,
      vat: 24000,
      total: 224000,
    });
  });

  it("takes a row with no VAT column, a name over two lines, a catalogue code and a rate of 15", () => {
    const text = [
      "Ҳисоб-фактура № А-17/24 от 3 мая 2024",
      'Сотувчи: "ALFA" МЧЖ СТИР 301234567',
      'Харидор: "BETA" МЧЖ СТИР: 307654321',
      "Т/р Номи Ўлчов бирлиги Миқдори Нархи Етказиб бериш қиймати ҚҚС ставкаси ҚҚС суммаси Жами",
      "1 Қоғоз А4 офис учун 03802001001000000 дона 10 20 000,00 200 000,00 15 30 000,00 230 000,00",
      "2 Тўлдиргич қалам",
      "қизил дона 5 1 000,00 5 000,00 15 750,00 5 750,00",
      "Жами 205 000,00 30 750,00 235 750,00",
    ];
    const got = parseInvoice(text);
    expect(got.ok).toBe(true);
    if (!got.ok) return;
    expect(got.invoice.number).toBe("А-17/24");
    expect(got.invoice.date).toBe("2024-05-03");
    expect(got.invoice.lines[0]).toMatchObject({
      catalogCode: "03802001001000000",
      unit: "дона",
      vatRate: 15,
    });
    expect(got.invoice.lines[1]).toMatchObject({ name: "Тўлдиргич қалам қизил", unit: "дона", total: 5750 });
  });

  it("takes the form where the INN is on a line of its own below the name", () => {
    const text = [
      "Электронный счет-фактура № 0000123 от 15.03.2024",
      'Поставщик: ООО "ALFA TRADE"',
      "Идентификационный номер поставщика (ИНН): 301234567",
      'Покупатель: ООО "BETA SERVIS"',
      "Идентификационный номер покупателя (ИНН): 307654321",
      ...PDF.slice(4),
    ];
    const got = parseInvoice(text);
    expect(got.ok && got.invoice.seller).toEqual({ tin: "301234567", name: 'ООО "ALFA TRADE"' });
    expect(got.ok && got.invoice.buyer).toEqual({ tin: "307654321", name: 'ООО "BETA SERVIS"' });
  });

  it("takes a form with the VAT amount but no rate column, and works the rate out", () => {
    const text = PDF.map((l) => l.replace(" НДС %", "").replace(/ 12 24 000,00/, " 24 000,00"));
    const got = parseInvoice(text);
    expect(got.ok && got.invoice.lines.map((l) => l.vatRate)).toEqual([12, 12]);
  });
});

describe("what is refused, with the reason", () => {
  const refused = (lines: string[]) => {
    const got = parseInvoice(lines);
    return got.ok ? null : got.reason;
  };

  it("a row dropped from the table: the running numbers and the total show it", () => {
    expect(refused(PDF.filter((l) => !l.startsWith("2 ")))).toMatch(/do not add up/);
    const gap = [PDF[0], PDF[1], PDF[2], PDF[3], PDF[4], PDF[6], ...PDF.slice(7)] as string[];
    expect(refused(gap)).toMatch(/row 2 follows row 0/);
  });

  it("a figure misread: the line no longer checks", () => {
    // The last row's total misread: that row is the one that cannot be read.
    expect(refused(PDF.map((l) => (l.startsWith("2 ") ? l.replace("224 000,00", "224 800,00") : l)))).toMatch(
      /1 row\(s\) of the table could not be read/,
    );
    // A total that does not follow from its parts is no total.
    expect(refused(PDF.map((l) => l.replace("Итого 400 000,00", "Итого 400 900,00")))).toMatch(
      /total row|add up/,
    );
    // A printed total that differs from the lines by a sum is refused.
    expect(
      refused(
        PDF.map((l) =>
          l.replace("Итого 400 000,00 48 000,00 448 000,00", "Итого 200 000,00 24 000,00 224 000,00"),
        ),
      ),
    ).toMatch(/do not add up/);
  });

  it("a file with more than one invoice, or the same one on every page: the rest would be lost", () => {
    const second = ["Счёт-фактура № 0000124 от 16.03.2024", ...PDF.slice(1)];
    expect(refused([...PDF, ...second])).toMatch(/more than one invoice/);
    expect(refused([...PDF, ...PDF])).toMatch(/more than one invoice/);
    // A mention of another invoice that has no number and date of its own is not a second invoice.
    expect(parseInvoice([...PDF.slice(0, 4), "см. также счёт-фактуру", ...PDF.slice(4)]).ok).toBe(true);
  });

  it("a missing total row, party, INN, number or table", () => {
    expect(refused(PDF.slice(0, -1))).toMatch(/no total row/);
    expect(refused(PDF.filter((l) => !l.startsWith("Покупатель")))).toMatch(/no buyer/);
    expect(refused(PDF.map((l) => l.replace("ИНН 301234567", "")))).toMatch(/seller/);
    expect(refused(PDF.map((l) => l.replace("№ 0000123", "")))).toMatch(/number/);
    expect(refused(PDF.map((l) => l.replace("15.03.2024", "")))).toMatch(/date/);
    expect(refused(PDF.map((l) => l.replace("ИНН 307654321", "ИНН 30765432")))).toMatch(/buyer/);
    expect(refused(PDF.filter((l) => !l.startsWith("№ Наим")))).toMatch(/no table/);
    expect(refused(["Акт сверки", "ничего", "нет", "тут", "совсем"])).toMatch(/not say it is an invoice/);
  });

  it("a read with two answers is no answer", () => {
    // Quantity 1, price 2, amount 2 or quantity 1, price 2 000?: both lines check, so the text means two things.
    expect(readFigures(["1", "000", "1", "000", "1", "000", "0", "1", "000"], false)).toBeNull();
  });
});

describe("dates", () => {
  it("are read in the usual forms and only if real", () => {
    expect(dateIn("от 15.03.2024")).toBe("2024-03-15");
    expect(dateIn("15/3/2024")).toBe("2024-03-15");
    expect(dateIn("2024-03-15")).toBe("2024-03-15");
    expect(dateIn("15 марта 2024 г.")).toBe("2024-03-15");
    expect(dateIn("15 mart 2024")).toBe("2024-03-15");
    expect(dateIn("31.02.2024")).toBeNull();
    expect(dateIn("без даты")).toBeNull();
  });
});

describe("an invoice as the program's own document", () => {
  it("is the same kind of document as Didox's, checked by Didox's own checks, with a stable id", () => {
    const got = readInvoice(PDF, "pdf", "faktura.pdf");
    expect(got.ok).toBe(true);
    if (!got.ok) return;
    expect(got.document).toMatchObject({
      kind: "invoice",
      number: "0000123",
      date: "2024-03-15",
      seller: { tin: "301234567" },
      buyer: { tin: "307654321" },
      contract: { number: "45", date: "2024-01-10" },
      totals: { amount: 40000000, vat: 4800000, total: 44800000 },
      issues: [],
      fileName: "faktura.pdf",
    });
    expect(got.document.lines[0]).toMatchObject({ qty: 100, price: 200000, vatRate: 12, unit: "шт" });
    expect(got.document.id).toMatch(/^scan:[0-9a-f]{16}$/);
    const again = readInvoice(PDF, "pdf", "copy.pdf");
    expect(again.ok && again.document.id).toBe(got.document.id);
    expect(got.document.notes.join(" ")).toContain("PDF");
  });

  it("from a picture is taken only when the words and the units are sure", () => {
    // OCR read the table border before "200 000,00" of the second row as a digit: that row no longer checks, so the picture is refused.
    expect(
      readInvoice(
        OCR.map((l) => l.replace("[Boga", "Вода").replace("wT", "шт")),
        "ocr",
        "foto.png",
        0,
      ),
    ).toMatchObject({
      ok: false,
      reason: expect.stringContaining("could not be read"),
    });
    const sure = readInvoice(
      OCR.map((l) => l.replace("[Boga", "Вода").replace("wT", "шт").replace("1200 000,00", "200 000,00")),
      "ocr",
      "foto.png",
      0,
    );
    expect(sure.ok).toBe(true);
    expect(sure.ok && sure.document.notes.join(" ")).toContain("picture");
    // The same picture with its unit garbled, or with words OCR was unsure of, goes to the model.
    const cleaned = OCR.map((l) => l.replace("1200 000,00", "200 000,00"));
    // "wT" is "шт" drawn in Latin letters and is put right; a unit that is nothing usual is not guessed.
    expect(readInvoice(cleaned, "ocr", "foto.png", 0)).toMatchObject({ ok: true });
    expect(
      readInvoice(
        cleaned.map((l) => l.replace("wT", "zQ")),
        "ocr",
        "foto.png",
        0,
      ),
    ).toMatchObject({
      ok: false,
      reason: expect.stringContaining("“zQ”"),
    });
    expect(
      readInvoice(
        cleaned.map((l) => l.replace("wT", "шт")),
        "ocr",
        "foto.png",
        3,
      ),
    ).toMatchObject({
      ok: false,
      reason: expect.stringContaining("3 unclear words"),
    });
    // A picture with no unit on a line is refused too: the unit is never a guess. A PDF's text may have none.
    const noUnit = cleaned.map((l) => l.replace(/ +wT /, " ").replace(/ +уп /, " "));
    expect(readInvoice(noUnit, "ocr", "foto.png", 0)).toMatchObject({
      ok: false,
      reason: expect.stringContaining("no unit"),
    });
    // A PDF's text is exact: the same unit is not a reason there.
    expect(readInvoice(cleaned, "pdf", "x.pdf").ok).toBe(true);
  });
});
