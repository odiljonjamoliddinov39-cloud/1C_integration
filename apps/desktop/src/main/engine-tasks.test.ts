import { describe, expect, it } from "vitest";

import {
  amountIn,
  balancesText,
  batchText,
  calcText,
  periodIn,
  ratesText,
  periodAnswer,
  readEngineTask,
  revaluationText,
  taskFromRoute,
} from "./engine-tasks.js";

const ctx = { hasBank: true, today: "2026-10-21T10:00:00Z" };
const noBank = { hasBank: false, today: "2026-10-21T10:00:00Z" };

describe("the jobs the program does by itself", () => {
  it("reads a period from two dates or a year, in any of the languages", () => {
    expect(periodIn("01.01.2024 31.12.2024 йилдагиларни кирит")).toEqual({
      from: "2024-01-01",
      to: "2024-12-31",
    });
    expect(periodIn("2024 йил банк выпискасини")).toEqual({ from: "2024-01-01", to: "2024-12-31" });
    expect(periodIn("введи выписку за 2023")).toEqual({ from: "2023-01-01", to: "2023-12-31" });
    expect(periodIn("2024-03-05 dan 2024-02-01 gacha")).toEqual({ from: "2024-02-01", to: "2024-03-05" });
    expect(periodIn("hammasini kirit")).toBeNull();
  });

  it("knows a statement to enter (with a statement in the chat), in Uzbek, Russian and English", () => {
    for (const text of [
      "Vypiskani kirit",
      "2024 йил банк выпискасини кирит",
      "введи выписку за 2024",
      "enter the statement",
    ]) {
      expect(readEngineTask(text, ctx)?.kind).toBe("bank");
      expect(readEngineTask(text, noBank)?.kind ?? "model").not.toBe("bank");
    }
    expect(readEngineTask("2024 йил банк кўчирмасини кирит 01.01.2024 31.12.2024", ctx)).toEqual({
      kind: "bank",
      from: "2024-01-01",
      to: "2024-12-31",
    });
  });

  it("knows Didox receipts and sales, rates, balances and revaluation", () => {
    expect(readEngineTask("Дидокдаги 2024 йилги ҳисоб-фактураларни кирит", ctx)).toEqual({
      kind: "didox_in",
      from: "2024-01-01",
      to: "2024-12-31",
    });
    expect(readEngineTask("Didox sotuvlarini 2024 yil kirit", noBank)).toMatchObject({ kind: "didox_sales" });
    // "Issued", "outgoing" and the sale as the accountants spell them (no accents, a typo) are the company's own documents.
    for (const text of [
      "2020 йил чикарилган фактураларни дидоксдан кирит",
      "Didoxdan oktyabrdagi chiqarilgan fakturalarni kirit",
      "2024 йил чикувчи хужжатларни дидоксдан кирит",
      "2020 йилдаги реалиця хужжатларини 1 с га кирит дидокдан",
    ])
      expect(readEngineTask(text, noBank)).toMatchObject({ kind: "didox_sales" });
    // No period in the message and none read before: the program asks, it does not take the year so far.
    for (const text of [
      "чикарилган фактураларни дидоксдан кирит",
      "Didoxdan chiqarilgan fakturalarni kirit",
      "Didoxdan fakturalarni kirit",
    ])
      expect(readEngineTask(text, noBank)).toMatchObject({ kind: "ask_period" });
    expect(readEngineTask("Didoxdan fakturalarni kirit", noBank)).toEqual({
      kind: "ask_period",
      job: "didox_in",
    });
    expect(readEngineTask("Didoxdan chiqarilgan fakturalarni kirit", noBank)).toEqual({
      kind: "ask_period",
      job: "didox_sales",
    });
    // No period in the message: the one of the last Didox read in this chat; a period named wins.
    expect(
      readEngineTask("чикарилган фактураларни дидоксдан кирит", {
        ...noBank,
        lastDidox: { from: "2020-01-01", to: "2020-12-31" },
      }),
    ).toEqual({ kind: "didox_sales", from: "2020-01-01", to: "2020-12-31" });
    expect(
      readEngineTask("2024 йил чикарилган фактураларни дидоксдан кирит", {
        ...noBank,
        lastDidox: { from: "2020-01-01", to: "2020-12-31" },
      }),
    ).toEqual({ kind: "didox_sales", from: "2024-01-01", to: "2024-12-31" });
    expect(readEngineTask("USD va RUB kurslarini 2024 yil yukla", noBank)).toEqual({
      kind: "rates",
      from: "2024-01-01",
      to: "2024-12-31",
      currencies: ["USD", "RUB"],
    });
    expect(readEngineTask("Qoldiqlarni tekshir", noBank)).toEqual({ kind: "balances", date: "2026-10-21" });
    expect(readEngineTask("проверь остатки на 31.12.2024 и 01.01.2024", noBank)).toMatchObject({
      kind: "balances",
      date: "2024-12-31",
    });
    expect(readEngineTask("Qayta baholashni tekshir 2024 yil", noBank)).toEqual({
      kind: "revaluation",
      from: "2024-01-01",
      to: "2024-12-31",
    });
  });

  it("leaves everything else to the model: questions, analysis, long texts", () => {
    for (const text of [
      "Qarzdorlar ro'yxati qanday?",
      "vypiska bo'yicha jami nechta to'lov bor",
      "Didox hujjatlari haqida gapirib ber",
      "Nega 5710 hisobida qoldiq bor?",
      "x".repeat(500) + " kirit",
    ])
      expect(readEngineTask(text, ctx)).toBeNull();
  });

  it("writes what was done in the accountant's language, with the failures and what is left", () => {
    const data = {
      status: "done",
      applied: Array.from({ length: 40 }, () => ({})),
      failed: [{ n: 41, error: "WRITE_FAILED", message: "Не заполнено поле «Договор»" }],
      alreadyIn1c: { count: 3 },
      transfersEntered: { documents: 4 },
      createdInThisRun: ["A", "B"],
      needsAttention: { count: 7, problems: [{ rows: [1, 2, 3], message: "no earlier payment to copy" }] },
      notes: ["x"],
      ratesNotLoaded: "USD: the bank did not answer",
    };
    const uz = batchText(data, "uz");
    for (const part of [
      "Kiritilgan hujjatlar: 40",
      "1C qabul qilmadi: 1",
      "Не заполнено поле «Договор»",
      "avvaldan bor: 3",
      "o'tkazmalar: 4",
      "Dastur hal qila olmagan: 7",
      "no earlier payment to copy (3)",
      "kurslari yuklanmadi",
      "modelsiz",
    ])
      expect(uz).toContain(part);
    expect(batchText(data, "ru")).toContain("Введено документов: 40");
    expect(batchText({ status: "nothing_to_enter" }, "en")).toContain("Nothing to enter");
    const withRead = batchText(
      {
        status: "all_entered",
        didoxRead: {
          seen: 712,
          read: 2,
          ofThisCompany: 2,
          byKind: "invoice:2",
          outsidePeriod: 5,
          entryFields: ["id", "doctype", "updated"],
          audit: {
            seenByYear: "2020:2, ~2026:700",
            byDoctype: "002:700, 000:12",
            byStatus: "3:712",
            readAt: "2026-11-11T10:15:00.000Z",
          },
        },
      },
      "en",
    );
    expect(withRead).toContain(
      "Didox: 712 entries in the list, 2 documents read, 2 of this company. By year: 2020:2, ~2026:700 (read 2026-11-11 10:15).",
    );
    expect(withRead).toContain(
      "types 002:700, 000:12; statuses 3:712; read as invoice:2; outside the period 5; list fields id,doctype,updated.",
    );
    expect(batchText({ status: "declined_by_user" }, "uz")).toContain("rad etildi");
  });

  it("writes the balance, revaluation and rate answers", () => {
    const b = balancesText(
      {
        date: "2024-12-31",
        findings: [{ account: "57xx", name: "t", balance: -5_921_430.48, why: "transit does not close" }],
        exchangeDifferences: { income: 10, expense: 5 },
      },
      "en",
    );
    expect(b).toContain("57xx -5 921 430.48: transit does not close");
    expect(b).toContain("Exchange differences");
    const r = revaluationText(
      {
        differences: 2,
        totals: { gain: 10_000, loss: 0 },
        noRate: ["EUR"],
        findings: [
          {
            month: "2024-12",
            account: "5210",
            currency: "USD",
            adjustment: 10_000,
            entry: "Дт 5210 / Кт 9540 10000",
          },
        ],
      },
      "ru",
    );
    expect(r).toContain("Нет курса на дату — загрузите курсы: EUR");
    expect(r).toContain("2024-12 Дт 5210");
    expect(ratesText({ status: "already_exists" }, "uz")).toContain("1C da bor");
    expect(
      ratesText(
        {
          applied: [
            { object: { presentation: "USD: 249 rates written" } },
            { object: { presentation: "RUB: 248 rates written, 2 already there" } },
          ],
        },
        "uz",
      ),
    ).toContain("yozildi: 497 ta");
  });

  it("reads an amount: with spaces, commas, a fraction, a unit; and not a percent or a year", () => {
    expect(amountIn("1 000 000 so'm QQS")).toBe(1_000_000);
    expect(amountIn("1,250,000.50 dan")).toBe(1_250_000.5);
    expect(amountIn("12 млн сумма")).toBe(12_000_000);
    expect(amountIn("1250,5 so'm")).toBe(1250.5);
    expect(amountIn("12% QQS 800000")).toBe(800_000);
    expect(amountIn("qanday hisoblanadi")).toBeNull();
  });

  it("knows a VAT and a pay-roll sum to work out", () => {
    expect(readEngineTask("1 000 000 so'm dan QQS hisobla", noBank)).toEqual({
      kind: "calc",
      input: { op: "vat", amount: 1_000_000, mode: "exclusive" },
    });
    expect(readEngineTask("1 120 000 so'm QQS ichida, 12% QQS qancha", noBank)).toEqual({
      kind: "calc",
      input: { op: "vat", amount: 1_120_000, rate: 12, mode: "inclusive" },
    });
    expect(readEngineTask("oylik 10 000 000 JShDS va INPS", noBank)).toEqual({
      kind: "calc",
      input: { op: "payroll", gross: 10_000_000 },
    });
    expect(readEngineTask("на руки 8 млн зарплата", noBank)).toEqual({
      kind: "calc",
      input: { op: "payroll", net: 8_000_000 },
    });
    expect(readEngineTask("QQS nima?", noBank)).toBeNull();
    expect(calcText("vat", { vat: 120_000, total: 1_120_000 }, "uz")).toContain("vat: 120 000");
  });

  it("knows the other reports: what moved the result, aging, taxes, the calendar, the registers, the bank", () => {
    const kind = (text: string, ctx = noBank) => {
      const t = readEngineTask(text, ctx);
      return t && t.kind === "report" ? t.report : (t?.kind ?? null);
    };
    expect(kind("2025 yil foyda nega kamaydi")).toBe("result_explain");
    expect(kind("объясни финансовый результат за 2025 год")).toBe("result_explain");
    expect(kind("2025 yil foydasi")).toBe("result");
    expect(kind("muddati o'tgan debitorlik qarzlari")).toBe("aging_receivables");
    expect(kind("просроченная кредиторка по срокам")).toBe("aging_payables");
    expect(kind("debitorlik qarzlari")).toBe("receivables");
    expect(kind("soliqlarni hisobla 2026 yil")).toBe("tax_accrual");
    expect(kind("сколько налога начислить за 2026 год")).toBe("tax_accrual");
    expect(kind("soliq kalendari")).toBe("tax_calendar");
    expect(kind("когда сдавать налоговую отчётность")).toBe("tax_calendar");
    expect(kind("Didox bilan 1C ni solishtir 2026 yil")).toBe("tax_registers");
    expect(kind("книга покупок и продаж")).toBe("tax_registers");
    expect(kind("ko'chirma qoldig'ini 1C bilan solishtir", ctx)).toBe("bank_reconcile");
    // Without a statement attached the bank wording is not a reconciliation.
    expect(kind("ko'chirma qoldig'ini 1C bilan solishtir")).not.toBe("bank_reconcile");
    // A sum of VAT is still the calculator's.
    expect(kind("1 000 000 so'm dan QQS hisobla")).toBe("calc");
  });

  it("the calendar looks ahead from today unless a period is named", () => {
    expect(readEngineTask("soliq kalendari", noBank)).toEqual({
      kind: "report",
      report: "tax_calendar",
      from: "2026-10-21",
      to: "2026-12-05",
    });
    expect(readEngineTask("soliq kalendari 01.01.2027 31.01.2027", noBank)).toMatchObject({
      from: "2027-01-01",
      to: "2027-01-31",
    });
  });
});

describe("the job the router named, checked", () => {
  const here = { hasBank: true, today: "2026-12-08T10:00:00.000Z" };
  const none = { hasBank: false, today: "2026-12-08T10:00:00.000Z" };

  it("does the statements it can, with the period named or the year so far", () => {
    expect(taskFromRoute({ task: "report", report: "receivables" }, here)).toEqual({
      kind: "report",
      report: "receivables",
      from: "2026-01-01",
      to: "2026-12-08",
    });
    expect(
      taskFromRoute({ task: "report", report: "result", from: "2024-01-01", to: "2024-03-31" }, here),
    ).toEqual({ kind: "report", report: "result", from: "2024-01-01", to: "2024-03-31" });
    // The tax calendar looks ahead.
    expect(taskFromRoute({ task: "report", report: "tax_calendar" }, here)).toEqual({
      kind: "report",
      report: "tax_calendar",
      from: "2026-12-08",
      to: "2027-01-22",
    });
  });

  it("completes a period given by one end, and refuses one that runs backwards", () => {
    expect(taskFromRoute({ task: "report", report: "balance", from: "2025-06-01" }, here)).toMatchObject({
      from: "2025-06-01",
      to: "2026-12-08",
    });
    expect(taskFromRoute({ task: "report", report: "balance", to: "2025-06-30" }, here)).toMatchObject({
      from: "2025-01-01",
      to: "2025-06-30",
    });
    expect(
      taskFromRoute({ task: "report", report: "balance", from: "2025-06-01", to: "2025-01-01" }, here),
    ).toBeNull();
    expect(
      taskFromRoute({ task: "report", report: "balance", from: "2025-13-45", to: "2025-14-01" }, here),
    ).toBeNull();
  });

  it("takes only real calendar days: February 31st is no date", () => {
    expect(
      taskFromRoute({ task: "report", report: "balance", from: "2025-02-31", to: "2025-03-31" }, here),
    ).toBeNull();
    expect(
      taskFromRoute({ task: "report", report: "balance", from: "2024-02-29", to: "2024-03-31" }, here),
    ).toMatchObject({
      from: "2024-02-29",
    });
    expect(
      taskFromRoute({ task: "report", report: "balance", from: "2025-02-29", to: "2025-03-31" }, here),
    ).toBeNull();
  });

  it("writes only when the message asked to enter, and the statement is there", () => {
    expect(taskFromRoute({ task: "bank", enter: true }, here)).toEqual({ kind: "bank" });
    expect(taskFromRoute({ task: "bank", enter: true }, none)).toBeNull();
    expect(taskFromRoute({ task: "bank" }, here)).toBeNull();
    expect(taskFromRoute({ task: "didox_in" }, here)).toBeNull();
    expect(taskFromRoute({ task: "didox_sales" }, here)).toBeNull();
    expect(taskFromRoute({ task: "rates" }, here)).toBeNull();
    // The period is the one the message itself names; the dates the small model gives are not taken for Didox.
    const named2024 = { from: "2024-01-01", to: "2024-12-31" };
    expect(
      taskFromRoute(
        { task: "didox_sales", enter: true, ...named2024 },
        { ...here, question: "2024 yil sotuvlarni kirit", messagePeriod: named2024 },
      ),
    ).toEqual({ kind: "didox_sales", ...named2024 });
    expect(taskFromRoute({ task: "didox_sales", enter: true, ...named2024 }, here)).toEqual({
      kind: "ask_period",
      job: "didox_sales",
    });
    expect(
      taskFromRoute(
        { task: "didox_sales", enter: true, ...named2024 },
        { ...here, lastDidox: { from: "2026-10-01", to: "2026-10-31" }, messagePeriod: null },
      ),
    ).toEqual({ kind: "didox_sales", from: "2026-10-01", to: "2026-10-31" });
    // A message that sends to Didox, or says no to entering, is no reading of Didox.
    for (const question of ["Didoxga qoralama yarat", "Didoxdan yubor", "kiritma, faqat qoralama"])
      expect(
        taskFromRoute({ task: "didox_sales", enter: true }, { ...here, question, messagePeriod: named2024 }),
      ).toBeNull();
    expect(
      taskFromRoute(
        { task: "item_sales", terms: ["kamola"] },
        { ...here, question: "Kamola farmga olingan tovarlarga qarab realizatsiya faktura yozib ber" },
      ),
    ).toBeNull();
    // No period: the one the chat read last, else the year so far.
    const last = { from: "2023-01-01", to: "2023-12-31" };
    expect(taskFromRoute({ task: "didox_in", enter: true }, { ...here, lastDidox: last })).toEqual({
      kind: "didox_in",
      ...last,
    });
    // No period named and none read before: the program asks which, it does not take the year so far.
    expect(taskFromRoute({ task: "didox_in", enter: true }, here)).toEqual({
      kind: "ask_period",
      job: "didox_in",
    });
    expect(taskFromRoute({ task: "didox_sales", enter: true }, here)).toEqual({
      kind: "ask_period",
      job: "didox_sales",
    });
    expect(taskFromRoute({ task: "rates", enter: true, currencies: ["USD", "USD"] }, here)).toEqual({
      kind: "rates",
      currencies: ["USD"],
    });
  });

  it("compares a statement only when one is attached", () => {
    expect(taskFromRoute({ task: "bank_compare" }, here)).toEqual({ kind: "bank_compare" });
    expect(taskFromRoute({ task: "bank_compare" }, none)).toBeNull();
    expect(taskFromRoute({ task: "report", report: "bank_reconcile" }, none)).toBeNull();
    expect(taskFromRoute({ task: "report" }, here)).toBeNull();
  });

  it("reads the sales of the names, and needs a name", () => {
    expect(
      taskFromRoute(
        { task: "item_sales", terms: [" bulut ", "bulut", "kipper"], from: "2024-01-01", to: "2024-12-31" },
        here,
      ),
    ).toEqual({ kind: "item_sales", from: "2024-01-01", to: "2024-12-31", terms: ["bulut", "kipper"] });
    expect(taskFromRoute({ task: "item_sales" }, here)).toBeNull();
    expect(taskFromRoute({ task: "item_sales", terms: [] }, here)).toBeNull();
  });

  it("checks the balances and the revaluation, and leaves the rest to the model", () => {
    expect(taskFromRoute({ task: "balances", to: "2025-12-31", from: "2025-01-01" }, here)).toEqual({
      kind: "balances",
      date: "2025-12-31",
    });
    expect(taskFromRoute({ task: "revaluation" }, here)).toEqual({
      kind: "revaluation",
      from: "2026-01-01",
      to: "2026-12-08",
    });
    expect(taskFromRoute({ task: "model", groups: ["didox"] }, here)).toBeNull();
  });
});

describe("entering the invoices in the chat", () => {
  const docs = { hasBank: false, today: "2026-10-21T10:00:00Z", hasDidoxDocs: true };
  const both = { ...docs, hasBank: true };

  it("is what 'kirit' means when the chat holds invoices, on the side the message names", () => {
    expect(readEngineTask("kirit", docs)).toEqual({ kind: "didox_files", side: "both" });
    expect(readEngineTask("введи", docs)).toEqual({ kind: "didox_files", side: "both" });
    expect(readEngineTask("sotuvlarni kirit", docs)).toEqual({ kind: "didox_files", side: "issued" });
    expect(readEngineTask("введи реализации", docs)).toEqual({ kind: "didox_files", side: "issued" });
    expect(readEngineTask("kirimlarni kirit", docs)).toEqual({ kind: "didox_files", side: "received" });
    expect(readEngineTask("введи поступления", docs)).toEqual({ kind: "didox_files", side: "received" });
    // Both named: both.
    expect(readEngineTask("sotuv va kirim hujjatlarini kirit", docs)).toEqual({
      kind: "didox_files",
      side: "both",
    });
  });

  it("is not it when a period of Didox is named, when there are no invoices, or for the rates", () => {
    expect(readEngineTask("Didox 2024 yil kirit", docs)).toMatchObject({ kind: "didox_in" });
    expect(readEngineTask("kirit", { ...docs, hasDidoxDocs: false })).toBeNull();
    expect(readEngineTask("kurslarni yuklab kirit", docs)).not.toMatchObject({ kind: "didox_files" });
  });

  it("is not a request when it is said against: 'kiritma', 'не вводи', 'don't enter'", () => {
    for (const text of [
      "kiritma",
      "bularni kiritmang",
      "не вводи",
      "не вноси это",
      "don't enter these",
      "kirit kerak emas",
    ]) {
      expect(readEngineTask(text, docs)).toBeNull();
      expect(readEngineTask(text, both)).toBeNull();
    }
    // The same words against a statement or Didox are no job either.
    expect(readEngineTask("Didox 2024 yilni kiritma", ctx)).toBeNull();
    expect(readEngineTask("ko'chirmani kiritma", ctx)).toBeNull();
  });

  it("with a statement in the chat too: the message must say which; a bare 'kirit' is left to the model", () => {
    expect(readEngineTask("kirit", both)).toBeNull();
    expect(readEngineTask("fakturalarni kirit", both)).toEqual({ kind: "didox_files", side: "both" });
    expect(readEngineTask("ko'chirmani kirit", both)).toMatchObject({ kind: "bank" });
    expect(readEngineTask("выписку введи", both)).toMatchObject({ kind: "bank" });
    // Neither invoices nor a statement of Didox: the statement alone, as before.
    expect(readEngineTask("kirit", { ...ctx, hasBank: true })).toMatchObject({ kind: "bank" });
  });
});

describe("the period of a message, in the words accountants use", () => {
  const now = { hasBank: false, today: "2026-12-16T10:00:00Z" };

  it("is read for the jobs of Didox: a month, a day, last month, a quarter", () => {
    expect(readEngineTask("Didoxdan oktyabr oyidagi fakturalarni kirit", now)).toEqual({
      kind: "didox_in",
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect(readEngineTask("дидокдан 15.10.2026 даги ҳужжатни кирит", now)).toEqual({
      kind: "didox_in",
      from: "2026-10-15",
      to: "2026-10-15",
    });
    expect(readEngineTask("Didox sotuvlarini o'tgan oy kirit", now)).toEqual({
      kind: "didox_sales",
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(readEngineTask("Didox 1-chorak kirimlarini kirit", now)).toEqual({
      kind: "didox_in",
      from: "2026-01-01",
      to: "2026-03-31",
    });
  });

  it("is read for the statements too: October's result, not the year so far", () => {
    expect(readEngineTask("oktyabr oyi moliyaviy natijasini ko'rsat", now)).toMatchObject({
      kind: "report",
      report: "result",
      from: "2026-10-01",
      to: "2026-10-31",
    });
  });
});

describe("what is no reading of Didox, and the answer to which period", () => {
  const ctx = { hasBank: false, today: "2026-12-16" };

  it("does not read Didox for a draft or a sending, whatever the period", () => {
    for (const text of [
      "Didoxga qoralama yarat",
      "Xozirgina yozgan realizatsiya fakturani Didoxga qoralama yarat",
      "Kirit, proveden qil va Didoxdan yubor",
      "создай черновик в Didox",
    ])
      expect(
        readEngineTask(text, { ...ctx, lastDidox: { from: "2026-10-01", to: "2026-10-31" } }),
      ).toBeNull();
  });

  it("takes a short message with a period as the answer, and nothing else", () => {
    expect(periodAnswer("oktyabr", ctx)).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(periodAnswer("2024", ctx)).toEqual({ from: "2024-01-01", to: "2024-12-31" });
    expect(periodAnswer("oktyabr, kiritma", ctx)).toBeNull();
    expect(periodAnswer("oktyabr uchun foyda va zararni ko'rsat", ctx)).toBeNull();
    expect(periodAnswer("ha", ctx)).toBeNull();
    expect(periodAnswer("o".repeat(200) + " oktyabr", ctx)).toBeNull();
  });
});
