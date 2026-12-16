import { describe, expect, it } from "vitest";

import { guardPeriod, isLong, lastRead, periodOf, within } from "./period.js";

const today = "2026-12-16";
const of = (text: string) => periodOf(text, today);

describe("the period a message names", () => {
  it("is two dates, or a date and the day it ends", () => {
    expect(of("Didoxdan 01.10.2026 dan 15.10.2026 gacha kirit")).toEqual({
      from: "2026-10-01",
      to: "2026-10-15",
    });
    expect(of("с 2026-10-01 по 2026-10-15")).toEqual({ from: "2026-10-01", to: "2026-10-15" });
  });

  it("is one date: that day, or since that day when the message says so", () => {
    expect(of("15.10.2026 dagi hujjatni kirit")).toEqual({ from: "2026-10-15", to: "2026-10-15" });
    expect(of("документ от 15.10.2026")).toEqual({ from: "2026-10-15", to: "2026-10-15" });
    expect(of("15.10.2026 dan beri hammasini kirit")).toEqual({ from: "2026-10-15", to: today });
    expect(of("с 15.10.2026 введи")).toEqual({ from: "2026-10-15", to: today });
  });

  it("is a day and a month, or two of them", () => {
    expect(of("15 oktyabr dagi realizatsiya")).toEqual({ from: "2026-10-15", to: "2026-10-15" });
    expect(of("1 oktyabrdan 15 oktyabrgacha")).toEqual({ from: "2026-10-01", to: "2026-10-15" });
    expect(of("с 1 октября по 15 октября")).toEqual({ from: "2026-10-01", to: "2026-10-15" });
    expect(of("3-mayda kirgan pul")).toEqual({ from: "2026-05-03", to: "2026-05-03" });
    expect(of("15 oktyabr 2025")).toEqual({ from: "2025-10-15", to: "2025-10-15" });
  });

  it("is a month, in every script and ending, in the year it can only mean", () => {
    expect(of("oktyabr oyidagi hujjatlar")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(of("за октябрь")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(of("октябр ойи учун")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(of("noyabrda nima kirgan")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(of("fevral 2024")).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(of("dekabr")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    // The year before the month is not a day ("26 oktyabr" inside "2026 oktyabr").
    expect(of("Didox 2026 oktyabr")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(of("2025 yil dekabr oyi")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    // A month still to come this year can only be last year's.
    expect(periodOf("dekabr", "2026-03-10")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(periodOf("за март", "2026-03-10")).toEqual({ from: "2026-03-01", to: "2026-03-31" });
  });

  it("is a range of months", () => {
    expect(of("yanvardan martgacha")).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(of("с января по март 2025")).toEqual({ from: "2025-01-01", to: "2025-03-31" });
  });

  it("is a quarter", () => {
    expect(of("1-chorak uchun")).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(of("II квартал 2025")).toEqual({ from: "2025-04-01", to: "2025-06-30" });
    expect(of("birinchi chorak")).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(of("4 kvartal")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
  });

  it("is today, yesterday, this and last month, week and year", () => {
    expect(of("bugun kelgan")).toEqual({ from: today, to: today });
    expect(of("вчера")).toEqual({ from: "2026-12-15", to: "2026-12-15" });
    expect(of("bu oyda")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(of("o'tgan oy")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(periodOf("прошлый месяц", "2026-01-05")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(of("o'tgan hafta")).toEqual({ from: "2026-12-07", to: "2026-12-13" });
    expect(of("bu hafta")).toEqual({ from: "2026-12-14", to: today });
    expect(of("o'tgan yil")).toEqual({ from: "2025-01-01", to: "2025-12-31" });
    expect(of("в этом году")).toEqual({ from: "2026-01-01", to: today });
  });

  it("is a year when only the year is named", () => {
    expect(of("2024 yil")).toEqual({ from: "2024-01-01", to: "2024-12-31" });
    expect(of("за 2023")).toEqual({ from: "2023-01-01", to: "2023-12-31" });
  });

  it("is nothing when the message names none, and not the English verb 'may' or an amount", () => {
    expect(of("realizatsiya qil")).toBeNull();
    expect(of("Didoxdan qoralama yarat")).toBeNull();
    expect(of("you may enter it")).toBeNull();
    expect(of("1 500 000 so'm dan QQS hisobla")).toBeNull();
    expect(of("")).toBeNull();
    // A date that is not a real day is no date.
    expect(of("31.02.2026")).toBeNull();
  });
});

describe("how long a period is, and whether it lies inside another", () => {
  it("calls a stretch over about a quarter long", () => {
    expect(isLong({ from: "2026-01-01", to: "2026-12-31" })).toBe(true);
    expect(isLong({ from: "2026-10-01", to: "2026-10-31" })).toBe(false);
    expect(isLong({ from: "2026-01-01", to: "2026-03-31" })).toBe(false);
  });

  it("is inside when both ends are", () => {
    const month = { from: "2026-10-01", to: "2026-10-31" };
    expect(within({ from: "2026-10-05", to: "2026-10-10" }, month)).toBe(true);
    expect(within(month, month)).toBe(true);
    expect(within({ from: "2026-09-30", to: "2026-10-10" }, month)).toBe(false);
  });
});

describe("a read of Didox stays inside what was asked", () => {
  const today = "2026-12-16";
  const october = { from: "2026-10-01", to: "2026-10-31" };
  const guard = (
    tool: string,
    data: { from?: string; to?: string },
    frame: typeof october | null,
    last: typeof october | null = null,
  ) => guardPeriod(tool, data, { frame, last, today });

  it("lets a read inside the period named go as it is", () => {
    expect(guard("fetch_didox_documents", { from: "2026-10-05", to: "2026-10-20" }, october)).toEqual({
      ok: true,
    });
    expect(guard("propose_didox_sales", { from: "2026-10-01", to: "2026-10-31" }, october)).toEqual({
      ok: true,
    });
  });

  it("brings a read that is too wide, or has no ends, inside the period named, and says so", () => {
    const wide = guard("fetch_didox_documents", { from: "2026-01-01", to: "2026-12-16" }, october);
    expect(wide).toMatchObject({ ok: true, from: "2026-10-01", to: "2026-10-31" });
    expect(wide.ok && wide.note).toContain("the period the accountant named");
    expect(guard("fetch_didox_documents", {}, october)).toMatchObject({
      ok: true,
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect(guard("propose_didox_invoices", { from: "2026-10-10" }, october)).toMatchObject({
      ok: true,
      from: "2026-10-10",
      to: "2026-10-31",
    });
  });

  it("refuses a read wholly outside the period named", () => {
    expect(guard("fetch_didox_documents", { from: "2025-01-01", to: "2025-03-31" }, october)).toMatchObject({
      ok: false,
      code: "OUTSIDE_PERIOD",
    });
  });

  it("with no period named refuses the year so far, and a stretch over a quarter, and sends the model to ask", () => {
    for (const data of [{}, { from: "2026-01-01" }, { from: "2026-01-01", to: "2026-12-16" }]) {
      const got = guard("fetch_didox_documents", data, null);
      expect(got).toMatchObject({ ok: false, code: "PERIOD_NOT_NAMED" });
      expect(got.ok ? "" : got.message).toContain("ONE short question");
    }
  });

  it("with no period named lets a short read go, and holds a wide one to the last Didox read of the chat", () => {
    expect(guard("fetch_didox_documents", { from: "2026-12-01", to: "2026-12-16" }, null)).toEqual({
      ok: true,
    });
    expect(guard("fetch_didox_documents", { from: "2026-10-02", to: "2026-10-30" }, null, october)).toEqual({
      ok: true,
    });
    // A follow-up that leaves the dates out, or asks for the year, is brought inside the last read.
    expect(
      guard("fetch_didox_documents", { from: "2026-01-01", to: "2026-12-16" }, null, october),
    ).toMatchObject({
      ok: true,
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect(guard("fetch_didox_documents", {}, null, october)).toMatchObject({
      ok: true,
      from: "2026-10-01",
      to: "2026-10-31",
    });
  });

  it("lets a read over the short limit through only inside the last read of the chat", () => {
    const half = { from: "2026-01-01", to: "2026-06-30" };
    const asked = { from: "2026-02-01", to: "2026-05-30" };
    expect(guard("fetch_didox_documents", asked, null)).toMatchObject({ ok: false });
    expect(guard("fetch_didox_documents", asked, null, half)).toEqual({ ok: true });
  });

  it("holds the Didox side of the tax registers to the period too", () => {
    expect(
      guardPeriod("financial_report", { report: "tax_registers" }, { frame: null, last: null, today }),
    ).toMatchObject({
      ok: false,
      code: "PERIOD_NOT_NAMED",
    });
    expect(
      guardPeriod("financial_report", { report: "tax_registers" }, { frame: october, last: null, today }),
    ).toMatchObject({ ok: true, from: "2026-10-01", to: "2026-10-31" });
    expect(guardPeriod("financial_report", { report: "result" }, { frame: null, last: null, today })).toEqual(
      {
        ok: true,
      },
    );
  });

  it("does not take a year so far read long ago for a period anybody named", () => {
    expect(lastRead({ from: "2026-01-01", to: "2026-12-14" }, today)).toBeNull();
    expect(lastRead({ from: "2026-01-01", to: "2026-12-31" }, today)).not.toBeNull();
    expect(lastRead({ from: "2026-10-01", to: "2026-10-31" }, today)).not.toBeNull();
    expect(lastRead(undefined, today)).toBeNull();
  });

  it("does not touch a proposal that reads the documents already in the chat, or another tool", () => {
    expect(guard("propose_didox_invoices", {}, null)).toEqual({ ok: true });
    expect(guard("propose_didox_sales", {}, october)).toEqual({ ok: true, filter: october });
    expect(guard("run_query", { from: "2020-01-01", to: "2026-12-16" }, null)).toEqual({ ok: true });
  });
});

describe("more of the words accountants use for a period", () => {
  const now = "2026-12-16";
  const P = (text: string) => periodOf(text, now);

  it("knows English months and Uzbek Cyrillic words", () => {
    expect(P("invoices for October")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(P("from 1 October to 15 October")).toEqual({ from: "2026-10-01", to: "2026-10-15" });
    expect(P("15th of March 2025")).toEqual({ from: "2025-03-15", to: "2025-03-15" });
    expect(P("кеча")).toEqual({ from: "2026-12-15", to: "2026-12-15" });
    expect(P("ўтган ой")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(P("бу чорак ёки 3 чорак")).toEqual({ from: "2026-07-01", to: "2026-09-30" });
  });

  it("takes 'may' as the month only beside a day or a word for month", () => {
    expect(P("may oyi uchun")).toEqual({ from: "2026-05-01", to: "2026-05-31" });
    expect(P("invoices in may")).toEqual({ from: "2026-05-01", to: "2026-05-31" });
    expect(P("you may enter them")).toBeNull();
  });

  it("puts a month or quarter in the year the words say", () => {
    expect(P("o'tgan yil oktyabr")).toEqual({ from: "2025-10-01", to: "2025-10-31" });
    expect(P("прошлого года 4 квартал")).toEqual({ from: "2025-10-01", to: "2025-12-31" });
    expect(P("last year")).toEqual({ from: "2025-01-01", to: "2025-12-31" });
  });

  it("reads a range over New Year as one stretch", () => {
    expect(P("oktyabrdan fevralgacha")).toEqual({ from: "2025-10-01", to: "2026-02-28" });
    expect(P("1 dekabrdan 15 yanvargacha")).toEqual({ from: "2025-12-01", to: "2026-01-15" });
    expect(P("с января по март")).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(P("15 oktyabrgacha 1 oktyabrdan")).toEqual({ from: "2026-10-01", to: "2026-10-15" });
  });

  it("combines a full date with a day and a month", () => {
    expect(P("from 1 October to 15.10.2026")).toEqual({ from: "2026-10-01", to: "2026-10-15" });
    expect(P("15.10.2026 dan 1 noyabrgacha")).toEqual({ from: "2026-10-15", to: "2026-11-01" });
  });

  it("takes the last days, weeks and months, and a bare year", () => {
    expect(P("oxirgi 10 kun")).toEqual({ from: "2026-12-06", to: now });
    expect(P("последние 2 недели")).toEqual({ from: "2026-12-02", to: now });
    expect(P("last 3 months")).toEqual({ from: "2026-09-16", to: now });
    expect(P("2024")).toEqual({ from: "2024-01-01", to: "2024-12-31" });
  });
});
