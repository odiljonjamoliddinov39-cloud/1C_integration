import { describe, expect, it } from "vitest";

import {
  VARIANTS,
  buildItemSales,
  itemSalesText,
  matchesTerm,
  readItemSales,
  salesQuery,
} from "./item-sales.js";

const period = { from: "2024-01-01", to: "2024-12-31" };
const row = (item: string, amount: number, qty = 1, group = "", vat: number | null = null) => ({
  item,
  group,
  qty,
  amount,
  vat,
});

describe("matching the accountant's words to an item", () => {
  it("ignores script, case, apostrophes and the ending of a word", () => {
    expect(matchesTerm("bulut", row("Булут 500 мл", 0))).toBe(true);
    expect(matchesTerm("BIO salfetka", row("Био салфетки влажные", 0))).toBe(true);
    expect(matchesTerm("kipper", row("Киппер", 0))).toBe(true);
    expect(matchesTerm("o'g'it", row("Огит", 0))).toBe(true);
  });

  it("needs every word of the name, and finds the group as well as the item", () => {
    expect(matchesTerm("bio salfetka", row("Салфетки влажные", 0))).toBe(false);
    expect(matchesTerm("bio salfetka", row("Салфетки", 0, 1, "Био"))).toBe(true);
    expect(matchesTerm("kipper", row("Булут", 0))).toBe(false);
    expect(matchesTerm("  ", row("Булут", 0))).toBe(false);
  });
});

describe("the sales of the names asked about", () => {
  const rows = [
    row("Булут 0.5", 1_000_000, 100, "Напитки", 120_000),
    row("Булут 1.5", 500_000, 30, "Напитки", 60_000),
    row("Био салфетки", 200_000, 40, "Бытовая химия", 24_000),
    row("Киппер", 300_000, 3, "", 36_000),
    row("Совсем другое", 9_999_999, 1, "", 0),
  ];

  it("adds each name's items, ignores the rest, and says a name with no sales has none", () => {
    const got = buildItemSales(rows, ["bulut", "bio salfetka", "kipper", "unknown"], period);
    expect(got.terms.map((t) => [t.term, t.amount, t.qty, t.vat])).toEqual([
      ["bulut", 1_500_000, 130, 180_000],
      ["bio salfetka", 200_000, 40, 24_000],
      ["kipper", 300_000, 3, 36_000],
      ["unknown", 0, 0, 0],
    ]);
    expect(got.terms[0]?.items.map((i) => i.item)).toEqual(["Булут 0.5", "Булут 1.5"]);
    expect(got.total).toEqual({ qty: 173, amount: 2_000_000, vat: 240_000 });
    expect(got.overlaps).toEqual([]);
  });

  it("counts an item that fits two names once, under the first, and says so", () => {
    const got = buildItemSales([row("Bio салфетки Булут", 100)], ["bulut", "bio"], period);
    expect(got.terms.map((t) => t.amount)).toEqual([100, 0]);
    expect(got.overlaps).toEqual([{ item: "Bio салфетки Булут", terms: ["bulut", "bio"] }]);
  });

  it("joins the goods and the services of one item, and works in whole tiyin", () => {
    const got = buildItemSales(
      [row("Булут", 0.1, 1, "", 0.01), row("Булут", 0.2, 1, "", 0.02)],
      ["bulut"],
      period,
    );
    expect(got.terms[0]).toMatchObject({ amount: 0.3, qty: 2, vat: 0.03 });
    expect(got.terms[0]?.items).toHaveLength(1);
  });

  it("has no VAT figure when the base keeps none", () => {
    const got = buildItemSales([row("Булут", 100)], ["bulut"], period);
    expect(got.terms[0]?.vat).toBeNull();
    expect(got.total.vat).toBeNull();
    expect(itemSalesText(got, "uz")).not.toMatch(/QQS \d/);
  });

  it("is written in the accountant's language, with the notes that matter", () => {
    const got = buildItemSales(rows, ["bulut", "unknown"], period, {
      truncated: true,
      servicesMissing: true,
    });
    const uz = itemSalesText(got, "uz");
    expect(uz).toContain("bulut: miqdor 130, summa 1 500 000");
    expect(uz).toContain("unknown: bu davrda sotuv topilmadi");
    expect(uz).toContain("eng kichik pozitsiyalar");
    expect(uz).toContain("xizmatlar jadvalini");
    expect(itemSalesText(got, "ru")).toContain("количество 130, сумма 1 500 000");
    expect(itemSalesText(got, "en")).toContain("quantity 130, amount 1 500 000");
  });
});

describe("reading the sales from 1C", () => {
  const ok = (rows: unknown[][], truncated = false) => ({ ok: true as const, data: { rows, truncated } });
  const fail = (message: string) => ({ ok: false as const, code: "QUERY_FAILED", message });

  it("asks for the goods and the services of the posted sales in the period", async () => {
    const asked: { query: string; params: Record<string, unknown> }[] = [];
    const got = await readItemSales(
      async (query, params) => {
        asked.push({ query, params });
        return query.includes(".Товары")
          ? ok([["Булут", "Напитки", 10, 100, 12]])
          : ok([["Булут", "Напитки", 1, 50, 6]]);
      },
      ["bulut"],
      period,
    );
    expect(got).toMatchObject({ ok: true, data: { terms: [{ amount: 150, qty: 11, vat: 18 }] } });
    expect(asked).toHaveLength(2);
    expect(asked[0]?.params).toEqual({ Нач: "2024-01-01T00:00:00", Кон: "2024-12-31T23:59:59" });
    expect(asked[0]?.query).toContain("Проведен");
    expect(asked[0]?.query).toContain("ПометкаУдаления");
  });

  it("falls back to a narrower read when the base has no group or no VAT amount", async () => {
    const tried: string[] = [];
    const got = await readItemSales(
      async (query) => {
        tried.push(query);
        if (query.includes("Родитель") || query.includes("СуммаНДС")) return fail("Поле не найдено");
        return query.includes(".Товары") ? ok([["Булут", "", 10, 100, 0]]) : ok([]);
      },
      ["bulut"],
      period,
    );
    expect(got).toMatchObject({ ok: true, data: { terms: [{ amount: 100, vat: null }] } });
    // The widest read first, the plain one last; the services are read as the goods were.
    expect(tried[0]).toBe(salesQuery("Товары", VARIANTS[0]!));
    expect(tried.filter((q) => q.includes("Услуги"))).toHaveLength(1);
  });

  it("keeps the goods when the services cannot be read, and says so", async () => {
    const got = await readItemSales(
      async (query) => (query.includes(".Услуги") ? fail("нет таблицы") : ok([["Булут", "", 1, 10, 0]])),
      ["bulut"],
      period,
    );
    expect(got).toMatchObject({ ok: true, data: { servicesMissing: true, terms: [{ amount: 10 }] } });
  });

  it("gives 1C's own message when no read is accepted, and marks a cut-off list", async () => {
    const bad = await readItemSales(async () => fail("Нет доступа"), ["bulut"], period);
    expect(bad).toEqual({ ok: false, code: "QUERY_FAILED", message: "Нет доступа" });
    const cut = await readItemSales(async () => ok([["Булут", "", 1, 10, 0]], true), ["bulut"], period);
    expect(cut).toMatchObject({ ok: true, data: { truncated: true } });
  });
});
