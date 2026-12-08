import { describe, expect, it } from "vitest";

import {
  type Features,
  buildItemSales,
  itemSalesText,
  matchesTerm,
  readItemSales,
  salesQuery,
} from "./item-sales.js";

const period = { from: "2024-01-01", to: "2024-12-31" };
const row = (
  item: string,
  amount: number,
  qty = 1,
  extra: { group?: string; vat?: number | null; unit?: string; currency?: string } = {},
) => ({
  item,
  group: extra.group ?? "",
  unit: extra.unit ?? "",
  currency: extra.currency ?? "",
  qty,
  amount,
  vat: extra.vat === undefined ? null : extra.vat,
});
const only = (s: { label: string; value: number }[] | null) => (s ? s.map((x) => [x.label, x.value]) : null);

describe("matching the accountant's words to an item", () => {
  it("ignores script, case, apostrophes and the ending of a word", () => {
    expect(matchesTerm("bulut", row("Булут 500 мл", 0))).toBe(true);
    expect(matchesTerm("BIO salfetka", row("Био салфетки влажные", 0))).toBe(true);
    expect(matchesTerm("kipper", row("Киппер", 0))).toBe(true);
    expect(matchesTerm("o'g'it", row("Огит", 0))).toBe(true);
  });

  it("needs every word of the name, and finds the group as well as the item", () => {
    expect(matchesTerm("bio salfetka", row("Салфетки влажные", 0))).toBe(false);
    expect(matchesTerm("bio salfetka", row("Салфетки", 0, 1, { group: "Био" }))).toBe(true);
    expect(matchesTerm("kipper", row("Булут", 0))).toBe(false);
    expect(matchesTerm("  ", row("Булут", 0))).toBe(false);
  });

  it("matches the beginning of a word, never the middle of another", () => {
    expect(matchesTerm("bulut", row("Super bulutli", 0))).toBe(true);
    expect(matchesTerm("kipper", row("Skipper", 0))).toBe(false);
    expect(matchesTerm("bio", row("Antibiotik", 0))).toBe(false);
    expect(matchesTerm("bio", row("Био-салфетки", 0))).toBe(true);
  });
});

describe("the sales of the names asked about", () => {
  const rows = [
    row("Булут 0.5", 1_000_000, 100, { group: "Напитки", vat: 120_000, unit: "шт" }),
    row("Булут 1.5", 500_000, 30, { group: "Напитки", vat: 60_000, unit: "шт" }),
    row("Био салфетки", 200_000, 40, { group: "Бытовая химия", vat: 24_000, unit: "шт" }),
    row("Киппер", 300_000, 3, { vat: 36_000, unit: "шт" }),
    row("Совсем другое", 9_999_999, 1, { vat: 0 }),
  ];

  it("adds each name's items, ignores the rest, and says a name with no sales has none", () => {
    const got = buildItemSales(rows, ["bulut", "bio salfetka", "kipper", "unknown"], period);
    expect(got.terms.map((t) => [t.term, only(t.amount), only(t.qty), only(t.vat)])).toEqual([
      ["bulut", [["", 1_500_000]], [["шт", 130]], [["", 180_000]]],
      ["bio salfetka", [["", 200_000]], [["шт", 40]], [["", 24_000]]],
      ["kipper", [["", 300_000]], [["шт", 3]], [["", 36_000]]],
      ["unknown", [], [], null],
    ]);
    expect(got.terms[0]?.items.map((i) => i.item)).toEqual(["Булут 0.5", "Булут 1.5"]);
    expect(only(got.total.amount)).toEqual([["", 2_000_000]]);
    expect(only(got.total.vat)).toEqual([["", 240_000]]);
    expect(got.overlaps).toEqual([]);
  });

  it("counts an item that fits two names once, under the first, and says so", () => {
    const got = buildItemSales([row("Bio салфетки Булут", 100)], ["bulut", "bio"], period);
    expect(got.terms.map((t) => only(t.amount))).toEqual([[["", 100]], []]);
    expect(got.overlaps).toEqual([{ item: "Bio салфетки Булут", terms: ["bulut", "bio"] }]);
  });

  it("joins the goods and the services of one item, and works in whole tiyin", () => {
    const got = buildItemSales(
      [row("Булут", 0.1, 1, { vat: 0.01 }), row("Булут", 0.2, 1, { vat: 0.02 })],
      ["bulut"],
      period,
    );
    expect(only(got.terms[0]?.amount ?? null)).toEqual([["", 0.3]]);
    expect(only(got.terms[0]?.vat ?? null)).toEqual([["", 0.03]]);
    expect(got.terms[0]?.items).toHaveLength(1);
  });

  it("keeps fractional quantities, to the thousandth", () => {
    const got = buildItemSales(
      [row("Булут", 10, 0.125, { unit: "кг" }), row("Булут", 10, 0.375, { unit: "кг" })],
      ["bulut"],
      period,
    );
    expect(only(got.terms[0]?.qty ?? null)).toEqual([["кг", 0.5]]);
    expect(got.terms[0]?.items[0]?.qty).toBe(0.5);
  });

  it("never adds different units, or different currencies, together", () => {
    const got = buildItemSales(
      [
        row("Булут 0.5", 1000, 10, { unit: "шт", currency: "UZS" }),
        row("Булут оптом", 500, 2, { unit: "кор", currency: "UZS" }),
        row("Булут экспорт", 7, 1, { unit: "шт", currency: "USD" }),
      ],
      ["bulut"],
      period,
    );
    expect(only(got.terms[0]?.qty ?? null)).toEqual([
      ["шт", 11],
      ["кор", 2],
    ]);
    expect(only(got.terms[0]?.amount ?? null)).toEqual([
      ["UZS", 1500],
      ["USD", 7],
    ]);
    const text = itemSalesText(got, "en");
    expect(text).toContain("quantity 11 шт; 2 кор, amount 1 500 UZS; 7 USD");
    expect(text).toContain("Булут экспорт: 1 шт / 7 USD");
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
    expect(uz).toContain("bulut: miqdor 130 шт, summa 1 500 000");
    expect(uz).toContain("unknown: bu davrda sotuv topilmadi");
    expect(uz).toContain("eng kichik pozitsiyalar");
    expect(uz).toContain("xizmatlar jadvalini");
    expect(itemSalesText(got, "ru")).toContain("количество 130 шт, сумма 1 500 000");
    expect(itemSalesText(got, "en")).toContain("quantity 130 шт, amount 1 500 000");
  });
});

describe("the query", () => {
  const all: Features = { group: true, vat: true, unit: true, currency: true };
  const none: Features = { group: false, vat: false, unit: false, currency: false };

  it("groups only by what it reads, never by a constant", () => {
    const wide = salesQuery("Товары", all);
    expect(wide).toContain(
      "СГРУППИРОВАТЬ ПО Т.Номенклатура.Наименование, Т.Номенклатура.Родитель.Наименование",
    );
    const plain = salesQuery("Товары", none);
    expect(plain).toContain("СГРУППИРОВАТЬ ПО Т.Номенклатура.Наименование УПОРЯДОЧИТЬ");
    expect(plain.match(/СГРУППИРОВАТЬ ПО (.*) УПОРЯДОЧИТЬ/)?.[1]).not.toContain('""');
  });

  it("is of the company's organization only, when it is named", () => {
    expect(salesQuery("Услуги", all, { by: "inn", value: "123" })).toContain(
      "Т.Ссылка.Организация.ИНН = &Орг",
    );
    expect(salesQuery("Услуги", all, { by: "name", value: "ООО" })).toContain(
      "Т.Ссылка.Организация.Наименование = &Орг",
    );
    expect(salesQuery("Услуги", all)).not.toContain("&Орг");
  });
});

describe("reading the sales from 1C", () => {
  const ok = (rows: unknown[][], truncated = false) => ({ ok: true as const, data: { rows, truncated } });
  const fail = (message: string) => ({ ok: false as const, code: "QUERY_FAILED", message });
  // item, group, unit, currency, qty, amount, vat
  const goodsRow = ["Булут", "Напитки", "шт", "UZS", 10, 100, 12];

  it("asks for the goods and the services of the company's posted sales in the period", async () => {
    const asked: { query: string; params: Record<string, unknown> }[] = [];
    const got = await readItemSales(
      async (query, params) => {
        asked.push({ query, params });
        return query.includes(".Товары") ? ok([goodsRow]) : ok([["Булут", "Напитки", "шт", "UZS", 1, 50, 6]]);
      },
      ["bulut"],
      period,
      { by: "inn", value: "301234567" },
    );
    expect(got.ok && only(got.data.terms[0]?.amount ?? null)).toEqual([["UZS", 150]]);
    expect(got.ok && only(got.data.terms[0]?.qty ?? null)).toEqual([["шт", 11]]);
    expect(asked).toHaveLength(2);
    expect(asked[0]?.params).toEqual({
      Нач: "2024-01-01T00:00:00",
      Кон: "2024-12-31T23:59:59",
      Орг: "301234567",
    });
    expect(asked[0]?.query).toContain("Проведен");
    expect(asked[0]?.query).toContain("ПометкаУдаления");
  });

  it("finds which fields the base lacks, and reads again without them", async () => {
    const tried: string[] = [];
    const got = await readItemSales(
      async (query) => {
        tried.push(query);
        // This base keeps no catalog group and no currency of the document.
        if (query.includes("Родитель") || query.includes("ВалютаДокумента")) return fail("Поле не найдено");
        return query.includes(".Товары") ? ok([["Булут", "", "шт", "", 10, 100, 12]]) : ok([]);
      },
      ["bulut"],
      period,
    );
    expect(got.ok && only(got.data.terms[0]?.amount ?? null)).toEqual([["", 100]]);
    expect(got.ok && only(got.data.terms[0]?.vat ?? null)).toEqual([["", 12]]);
    expect(got.ok && only(got.data.terms[0]?.qty ?? null)).toEqual([["шт", 10]]);
    // The wide read, four small probes, the narrow read of the goods and of the services.
    expect(tried).toHaveLength(7);
    const last = tried.slice(-2).join(" ");
    expect(last).not.toContain("Родитель");
    expect(last).not.toContain("ВалютаДокумента");
    expect(last).toContain("СуммаНДС");
  });

  it("keeps the goods when the services cannot be read, and says so", async () => {
    const got = await readItemSales(
      async (query) =>
        query.includes(".Услуги") ? fail("нет таблицы") : ok([["Булут", "", "", "", 1, 10, 0]]),
      ["bulut"],
      period,
    );
    expect(got.ok && got.data.servicesMissing).toBe(true);
    expect(got.ok && only(got.data.terms[0]?.amount ?? null)).toEqual([["", 10]]);
  });

  it("gives 1C's own message when no read is accepted, and marks a cut-off list", async () => {
    const bad = await readItemSales(async () => fail("Нет доступа"), ["bulut"], period);
    expect(bad).toEqual({ ok: false, code: "QUERY_FAILED", message: "Нет доступа" });
    const cut = await readItemSales(
      async () => ok([["Булут", "", "", "", 1, 10, 0]], true),
      ["bulut"],
      period,
    );
    expect(cut.ok && cut.data.truncated).toBe(true);
  });
});
