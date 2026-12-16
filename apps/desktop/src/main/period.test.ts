import { describe, expect, it } from "vitest";

import { guardPeriod, isLong, periodOf, within } from "./period.js";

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

  it("with no period named lets a short read go, and a read inside the last Didox read of the chat", () => {
    expect(guard("fetch_didox_documents", { from: "2026-12-01", to: "2026-12-16" }, null)).toEqual({
      ok: true,
    });
    expect(guard("fetch_didox_documents", { from: "2026-10-02", to: "2026-10-30" }, null, october)).toEqual({
      ok: true,
    });
    expect(
      guard("fetch_didox_documents", { from: "2026-01-01", to: "2026-12-16" }, null, october),
    ).toMatchObject({ ok: false });
  });

  it("does not touch a proposal that reads the documents already in the chat, or another tool", () => {
    expect(guard("propose_didox_invoices", {}, null)).toEqual({ ok: true });
    expect(guard("propose_didox_sales", {}, october)).toEqual({ ok: true });
    expect(guard("run_query", { from: "2020-01-01", to: "2026-12-16" }, null)).toEqual({ ok: true });
  });
});
