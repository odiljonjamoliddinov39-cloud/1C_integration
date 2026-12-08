/**
 * Sales of named goods or product groups over a period, built by the program from the posted sales documents of 1C
 * ("how much did we sell of bulut, bio salfetka, kipper in 2024"). The accountant's words are matched to the item's name or
 * its group whatever the script or spelling ("Булут", "bulut"), each item is counted under the first name it matches, the
 * sums are added in whole tiyin, and a name that matches nothing is said so rather than shown as zero.
 */
import { latinKey } from "@platform/shared";

import type { Lang } from "../router.js";

export interface SaleRow {
  item: string;
  /** The item's group in the catalog ("" when the base does not keep one). */
  group: string;
  /** The item's unit of measure ("" when unknown). */
  unit: string;
  /** The document's currency ("" when unknown). */
  currency: string;
  qty: number;
  /** Total with VAT as the document holds it. */
  amount: number;
  /** VAT, or null when this base's sales documents do not keep it. */
  vat: number | null;
}

/** A figure kept apart by what it is counted in (a unit of measure, a currency); "" when the base does not say. */
export interface Sums {
  label: string;
  value: number;
}

export interface TermSales {
  term: string;
  items: SaleRow[];
  /** Quantities by unit: units are never added together. */
  qty: Sums[];
  /** Amounts by currency: currencies are never added together. */
  amount: Sums[];
  vat: Sums[] | null;
}

export interface ItemSales {
  report: "item_sales";
  from: string;
  to: string;
  terms: TermSales[];
  /** Items that fit more than one name were counted under the first one. */
  overlaps: { item: string; terms: string[] }[];
  total: { amount: Sums[]; vat: Sums[] | null };
  /** The read stopped at the tool's row limit: the smallest items may be missing. */
  truncated: boolean;
  /** The services table of the sales documents could not be read (the goods were). */
  servicesMissing: boolean;
}

/** The first letters stand for the word ("salfetka", "salfetki", "салфетки"), so an ending does not matter. */
const needleOf = (word: string) => (word.length > 5 ? word.slice(0, 5) : word);

/** Every word of the name asked for begins a word of the item's name or its group (not the middle of another word). */
export function matchesTerm(term: string, row: { item: string; group: string }): boolean {
  const words = latinKey(term)
    .split(" ")
    .filter((w) => w.length >= 2);
  if (words.length === 0) return false;
  const theirs = latinKey(`${row.item} ${row.group}`).split(" ");
  return words.every((w) => {
    const needle = needleOf(w);
    return theirs.some((t) => t.startsWith(needle));
  });
}

/** Whole thousandths for a quantity, whole tiyin for money: sums are added as integers. */
const scaled = (n: number, scale: number) => Math.round(n * scale);

/** Integer sums by label, in the order the labels first came. */
class Bag {
  private readonly parts = new Map<string, number>();
  constructor(private readonly scale: number) {}
  add(label: string, value: number) {
    this.parts.set(label, (this.parts.get(label) ?? 0) + scaled(value, this.scale));
  }
  sums(): Sums[] {
    return [...this.parts]
      .map(([label, v]) => ({ label, value: v / this.scale }))
      .sort((a, b) => b.value - a.value);
  }
}

export function buildItemSales(
  rows: SaleRow[],
  terms: string[],
  period: { from: string; to: string },
  flags: { truncated?: boolean; servicesMissing?: boolean } = {},
): ItemSales {
  const names = [...new Set(terms.map((t) => t.trim()).filter(Boolean))];
  // One line per item, group, unit and currency (goods and services both may carry it).
  const merged = new Map<string, SaleRow>();
  for (const r of rows) {
    const key = [r.item, r.group, r.unit, r.currency].join("\u0000");
    const had = merged.get(key);
    merged.set(
      key,
      had
        ? {
            ...had,
            qty: (scaled(had.qty, 1000) + scaled(r.qty, 1000)) / 1000,
            amount: (scaled(had.amount, 100) + scaled(r.amount, 100)) / 100,
            vat:
              had.vat === null || r.vat === null ? null : (scaled(had.vat, 100) + scaled(r.vat, 100)) / 100,
          }
        : { ...r },
    );
  }
  const items: SaleRow[][] = names.map(() => []);
  const overlaps: ItemSales["overlaps"] = [];
  for (const row of merged.values()) {
    const hits = names.flatMap((t, i) => (matchesTerm(t, row) ? [i] : []));
    const first = hits[0];
    if (first === undefined) continue;
    if (hits.length > 1) overlaps.push({ item: row.item, terms: hits.map((i) => names[i] as string) });
    (items[first] as SaleRow[]).push(row);
  }
  const all = { amount: new Bag(100), vat: new Bag(100), vatKnown: true };
  const out: TermSales[] = names.map((term, i) => {
    const mine = (items[i] as SaleRow[]).sort((a, b) => b.amount - a.amount);
    const qty = new Bag(1000);
    const amount = new Bag(100);
    const vat = new Bag(100);
    const vatKnown = mine.every((r) => r.vat !== null);
    for (const r of mine) {
      qty.add(r.unit, r.qty);
      amount.add(r.currency, r.amount);
      all.amount.add(r.currency, r.amount);
      if (r.vat !== null) {
        vat.add(r.currency, r.vat);
        all.vat.add(r.currency, r.vat);
      } else all.vatKnown = false;
    }
    return {
      term,
      items: mine,
      qty: qty.sums(),
      amount: amount.sums(),
      vat: vatKnown && mine.length > 0 ? vat.sums() : null,
    };
  });
  return {
    report: "item_sales",
    from: period.from,
    to: period.to,
    terms: out,
    overlaps,
    total: {
      amount: all.amount.sums(),
      vat: all.vatKnown && all.vat.sums().length > 0 ? all.vat.sums() : null,
    },
    truncated: flags.truncated === true,
    servicesMissing: flags.servicesMissing === true,
  };
}

// --- reading 1C -------------------------------------------------------------------------------------------------

/** What a base's sales documents may or may not have; the widest read is tried first. */
export interface Features {
  group: boolean;
  vat: boolean;
  unit: boolean;
  currency: boolean;
}
const ALL: Features = { group: true, vat: true, unit: true, currency: true };

const EXPRESSION = {
  group: "Т.Номенклатура.Родитель.Наименование",
  vat: "Т.СуммаНДС",
  unit: "Т.Номенклатура.ЕдиницаИзмерения.Наименование",
  currency: "Т.Ссылка.ВалютаДокумента.Код",
} as const;

/** Who the sales are of: the company's organization, by INN when it has one, else by name. */
export interface Organization {
  by: "inn" | "name";
  value: string;
}

/** The query for one table of the sales document ("Товары" or "Услуги"). */
export function salesQuery(table: "Товары" | "Услуги", f: Features, org?: Organization): string {
  const keys = [
    "Т.Номенклатура.Наименование",
    ...(f.group ? [EXPRESSION.group] : []),
    ...(f.unit ? [EXPRESSION.unit] : []),
    ...(f.currency ? [EXPRESSION.currency] : []),
  ];
  return (
    `ВЫБРАТЬ Т.Номенклатура.Наименование КАК Товар, ${f.group ? EXPRESSION.group : '""'} КАК Группа, ` +
    `${f.unit ? EXPRESSION.unit : '""'} КАК Единица, ${f.currency ? EXPRESSION.currency : '""'} КАК Валюта, ` +
    `СУММА(Т.Количество) КАК Кол, СУММА(Т.Сумма) КАК Сумма, ${f.vat ? `СУММА(${EXPRESSION.vat})` : "0"} КАК НДС ` +
    `ИЗ Документ.РеализацияТоваровУслуг.${table} КАК Т ` +
    `ГДЕ Т.Ссылка.Проведен И НЕ Т.Ссылка.ПометкаУдаления И Т.Ссылка.Дата МЕЖДУ &Нач И &Кон` +
    `${org ? ` И Т.Ссылка.Организация.${org.by === "inn" ? "ИНН" : "Наименование"} = &Орг` : ""} ` +
    `СГРУППИРОВАТЬ ПО ${keys.join(", ")} УПОРЯДОЧИТЬ ПО Сумма УБЫВ`
  );
}

export type Run = (
  query: string,
  params: Record<string, unknown>,
) => Promise<{ ok: true; data: unknown } | { ok: false; code: string; message: string }>;

/** Which of the optional fields this base's sales documents have: one small read for each. */
async function probe(run: Run): Promise<Features> {
  const has = async (expression: string) =>
    (await run(`ВЫБРАТЬ ПЕРВЫЕ 1 ${expression} ИЗ Документ.РеализацияТоваровУслуг.Товары КАК Т`, {})).ok;
  const [group, vat, unit, currency] = await Promise.all([
    has(EXPRESSION.group),
    has(EXPRESSION.vat),
    has(EXPRESSION.unit),
    has(EXPRESSION.currency),
  ]);
  return { group, vat, unit, currency };
}

/** What the base holds for the names asked about; a failed read comes back as 1C's own message. */
export async function readItemSales(
  run: Run,
  terms: string[],
  period: { from: string; to: string },
  org?: Organization,
): Promise<{ ok: true; data: ItemSales } | { ok: false; code: string; message: string }> {
  const params = {
    Нач: `${period.from}T00:00:00`,
    Кон: `${period.to}T23:59:59`,
    ...(org ? { Орг: org.value } : {}),
  };
  let features = ALL;
  let goods = await run(salesQuery("Товары", features, org), params);
  if (!goods.ok) {
    // A base without some field: find which, and read again without them.
    features = await probe(run);
    goods = await run(salesQuery("Товары", features, org), params);
    if (!goods.ok) return goods;
  }
  const services = await run(salesQuery("Услуги", features, org), params);
  const rowsOf = (d: unknown) => (d as { rows?: unknown[][] }).rows ?? [];
  const toRow = (c: unknown[]): SaleRow => ({
    item: String(c[0] ?? ""),
    group: String(c[1] ?? ""),
    unit: String(c[2] ?? ""),
    currency: String(c[3] ?? ""),
    qty: Number(c[4]) || 0,
    amount: Number(c[5]) || 0,
    vat: features.vat ? Number(c[6]) || 0 : null,
  });
  const truncated = (d: unknown) => Boolean((d as { truncated?: boolean }).truncated);
  return {
    ok: true,
    data: buildItemSales(
      [...rowsOf(goods.data), ...(services.ok ? rowsOf(services.data) : [])].map(toRow),
      terms,
      period,
      {
        truncated: truncated(goods.data) || (services.ok && truncated(services.data)),
        servicesMissing: !services.ok,
      },
    ),
  };
}

// --- the words --------------------------------------------------------------------------------------------------

const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 }).replace(/,/g, " ");
const qtyText = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 }).replace(/,/g, " ");

const W = {
  ru: {
    head: (from: string, to: string) => `Продажи за ${from} – ${to} (проведённые реализации, суммы с НДС):`,
    line: (term: string, qty: string, amount: string) => `${term}: количество ${qty}, сумма ${amount}`,
    vat: (v: string) => `НДС ${v}`,
    none: (term: string) => `${term}: в этом периоде продаж не найдено (проверьте название или период).`,
    total: (amount: string) => `Итого: ${amount}`,
    overlap: (item: string, terms: string) =>
      `«${item}» подходит к нескольким названиям (${terms}); учтено в первом.`,
    truncated: "Список позиций в 1С длиннее одного чтения: самые мелкие позиции могли не попасть в отчёт.",
    services: "Таблицу услуг реализаций прочитать не удалось: в отчёте только товары.",
    note: "Это отгрузки по проведённым реализациям (начисление); полученные деньги по товарам 1С не делит.",
  },
  uz: {
    head: (from: string, to: string) =>
      `${from} – ${to} davrdagi sotuvlar (provodka qilingan realizatsiyalar, QQS bilan summa):`,
    line: (term: string, qty: string, amount: string) => `${term}: miqdor ${qty}, summa ${amount}`,
    vat: (v: string) => `QQS ${v}`,
    none: (term: string) => `${term}: bu davrda sotuv topilmadi (nomi yoki davrni tekshiring).`,
    total: (amount: string) => `Jami: ${amount}`,
    overlap: (item: string, terms: string) =>
      `«${item}» bir nechta nomga mos (${terms}); birinchisiga qo'shildi.`,
    truncated:
      "1C dagi pozitsiyalar ro'yxati bitta o'qishdan uzun: eng kichik pozitsiyalar hisobotga tushmagan bo'lishi mumkin.",
    services: "Realizatsiyalarning xizmatlar jadvalini o'qib bo'lmadi: hisobotda faqat tovarlar.",
    note: "Bu provodka qilingan realizatsiyalar bo'yicha jo'natilgan tovar (hisoblash); 1C tushgan pulni tovar bo'yicha bo'lmaydi.",
  },
  en: {
    head: (from: string, to: string) => `Sales ${from} – ${to} (posted sales documents, amounts with VAT):`,
    line: (term: string, qty: string, amount: string) => `${term}: quantity ${qty}, amount ${amount}`,
    vat: (v: string) => `VAT ${v}`,
    none: (term: string) => `${term}: no sales found in this period (check the name or the period).`,
    total: (amount: string) => `Total: ${amount}`,
    overlap: (item: string, terms: string) =>
      `“${item}” fits several names (${terms}); counted under the first.`,
    truncated:
      "The list of items in 1C is longer than one read: the smallest items may be missing from the report.",
    services: "The services table of the sales documents could not be read: the report holds the goods only.",
    note: "These are shipments on posted sales documents (accrual); 1C does not split the money received by item.",
  },
} as const;

/** "100 шт; 20 л", "1 500 000 UZS; 3 000 USD": each figure with what it is counted in. */
const sumsText = (sums: Sums[], format: (n: number) => string) =>
  sums.map((x) => `${format(x.value)}${x.label ? ` ${x.label}` : ""}`).join("; ") || "0";

export function itemSalesText(data: ItemSales, lang: Lang): string {
  const w = W[lang];
  const lines = [w.head(data.from, data.to)];
  for (const t of data.terms) {
    if (t.items.length === 0) {
      lines.push(w.none(t.term));
      continue;
    }
    lines.push(
      `${w.line(t.term, sumsText(t.qty, qtyText), sumsText(t.amount, money))}${t.vat === null ? "" : `, ${w.vat(sumsText(t.vat, money))}`}`,
    );
    for (const i of t.items.slice(0, 8))
      lines.push(
        `  – ${i.item}${i.group ? ` (${i.group})` : ""}: ${qtyText(i.qty)}${i.unit ? ` ${i.unit}` : ""} / ${money(i.amount)}${i.currency ? ` ${i.currency}` : ""}`,
      );
    if (t.items.length > 8) lines.push(`  … +${t.items.length - 8}`);
  }
  if (data.terms.filter((t) => t.items.length > 0).length > 1)
    lines.push(w.total(sumsText(data.total.amount, money)));
  for (const o of data.overlaps.slice(0, 5)) lines.push(w.overlap(o.item, o.terms.join(", ")));
  if (data.truncated) lines.push(w.truncated);
  if (data.servicesMissing) lines.push(w.services);
  lines.push(w.note);
  return lines.join("\n");
}
