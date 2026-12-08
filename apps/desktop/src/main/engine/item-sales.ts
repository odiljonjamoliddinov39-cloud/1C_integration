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
  qty: number;
  /** Total with VAT as the document holds it. */
  amount: number;
  /** VAT, or null when this base's sales documents do not keep it. */
  vat: number | null;
}

export interface TermSales {
  term: string;
  items: { item: string; group: string; qty: number; amount: number; vat: number | null }[];
  qty: number;
  amount: number;
  vat: number | null;
}

export interface ItemSales {
  report: "item_sales";
  from: string;
  to: string;
  terms: TermSales[];
  /** Items that fit more than one name were counted under the first one. */
  overlaps: { item: string; terms: string[] }[];
  total: { qty: number; amount: number; vat: number | null };
  /** The read stopped at the tool's row limit: the smallest items may be missing. */
  truncated: boolean;
  /** The services table of the sales documents could not be read (the goods were). */
  servicesMissing: boolean;
}

/** The first letters stand for the word ("salfetka", "salfetki", "салфетки"), so an ending does not matter. */
const needleOf = (word: string) => (word.length > 5 ? word.slice(0, 5) : word);

/** Every word of the name asked for stands in the item's name or its group. */
export function matchesTerm(term: string, row: { item: string; group: string }): boolean {
  const words = latinKey(term)
    .split(" ")
    .filter((w) => w.length >= 2);
  if (words.length === 0) return false;
  const haystack = latinKey(`${row.item} ${row.group}`);
  return words.every((w) => haystack.includes(needleOf(w)));
}

const cents = (n: number) => Math.round(n * 100);
const plain = (cents_: number) => cents_ / 100;

export function buildItemSales(
  rows: SaleRow[],
  terms: string[],
  period: { from: string; to: string },
  flags: { truncated?: boolean; servicesMissing?: boolean } = {},
): ItemSales {
  const names = [...new Set(terms.map((t) => t.trim()).filter(Boolean))];
  // One line per item and group (goods and services both may carry it).
  const merged = new Map<string, SaleRow>();
  for (const r of rows) {
    const key = `${r.item}\u0000${r.group}`;
    const had = merged.get(key);
    merged.set(
      key,
      had
        ? {
            ...had,
            qty: had.qty + r.qty,
            amount: had.amount + r.amount,
            vat: had.vat === null || r.vat === null ? null : had.vat + r.vat,
          }
        : { ...r },
    );
  }
  const out: TermSales[] = names.map((term) => ({ term, items: [], qty: 0, amount: 0, vat: 0 }));
  const sums = names.map(() => ({ qty: 0, amount: 0, vat: 0 as number | null }));
  const overlaps: ItemSales["overlaps"] = [];
  for (const row of merged.values()) {
    const hits = names.flatMap((t, i) => (matchesTerm(t, row) ? [i] : []));
    const first = hits[0];
    if (first === undefined) continue;
    if (hits.length > 1) overlaps.push({ item: row.item, terms: hits.map((i) => names[i] as string) });
    const target = out[first] as TermSales;
    const sum = sums[first] as (typeof sums)[number];
    target.items.push({ item: row.item, group: row.group, qty: row.qty, amount: row.amount, vat: row.vat });
    sum.qty += cents(row.qty);
    sum.amount += cents(row.amount);
    sum.vat = sum.vat === null || row.vat === null ? null : sum.vat + cents(row.vat);
  }
  out.forEach((t, i) => {
    const sum = sums[i] as (typeof sums)[number];
    t.items.sort((a, b) => b.amount - a.amount);
    t.qty = plain(sum.qty);
    t.amount = plain(sum.amount);
    t.vat = sum.vat === null ? null : plain(sum.vat);
  });
  const total = out.reduce(
    (acc, t) => ({
      qty: acc.qty + cents(t.qty),
      amount: acc.amount + cents(t.amount),
      vat: acc.vat === null || t.vat === null ? null : acc.vat + cents(t.vat),
    }),
    { qty: 0, amount: 0, vat: 0 as number | null },
  );
  return {
    report: "item_sales",
    from: period.from,
    to: period.to,
    terms: out,
    overlaps,
    total: {
      qty: plain(total.qty),
      amount: plain(total.amount),
      vat: total.vat === null ? null : plain(total.vat),
    },
    truncated: flags.truncated === true,
    servicesMissing: flags.servicesMissing === true,
  };
}

// --- reading 1C -------------------------------------------------------------------------------------------------

type Variant = { group: boolean; vat: boolean };
/** The widest read first; a base whose catalog has no group or whose sales keep no VAT amount gets the narrower one. */
export const VARIANTS: Variant[] = [
  { group: true, vat: true },
  { group: true, vat: false },
  { group: false, vat: true },
  { group: false, vat: false },
];

/** The query for one table of the sales document ("Товары" or "Услуги"). */
export function salesQuery(table: "Товары" | "Услуги", v: Variant): string {
  const group = v.group ? "Т.Номенклатура.Родитель.Наименование" : '""';
  const vat = v.vat ? "СУММА(Т.СуммаНДС)" : "0";
  return (
    `ВЫБРАТЬ Т.Номенклатура.Наименование КАК Товар, ${group} КАК Группа, СУММА(Т.Количество) КАК Кол, ` +
    `СУММА(Т.Сумма) КАК Сумма, ${vat} КАК НДС ` +
    `ИЗ Документ.РеализацияТоваровУслуг.${table} КАК Т ` +
    `ГДЕ Т.Ссылка.Проведен И НЕ Т.Ссылка.ПометкаУдаления И Т.Ссылка.Дата МЕЖДУ &Нач И &Кон ` +
    `СГРУППИРОВАТЬ ПО Т.Номенклатура.Наименование, ${group} УПОРЯДОЧИТЬ ПО Сумма УБЫВ`
  );
}

export type Run = (
  query: string,
  params: Record<string, unknown>,
) => Promise<{ ok: true; data: unknown } | { ok: false; code: string; message: string }>;

/** What the base holds for the names asked about; a failed read comes back as 1C's own message. */
export async function readItemSales(
  run: Run,
  terms: string[],
  period: { from: string; to: string },
): Promise<{ ok: true; data: ItemSales } | { ok: false; code: string; message: string }> {
  const params = { Нач: `${period.from}T00:00:00`, Кон: `${period.to}T23:59:59` };
  let goods: { ok: true; data: unknown } | null = null;
  let used: Variant = VARIANTS[0] as Variant;
  let last: { ok: false; code: string; message: string } | null = null;
  for (const v of VARIANTS) {
    const got = await run(salesQuery("Товары", v), params);
    if (got.ok) {
      goods = got;
      used = v;
      break;
    }
    last = got;
  }
  if (!goods)
    return last ?? { ok: false, code: "QUERY_FAILED", message: "1C did not answer the read of sales." };
  const services = await run(salesQuery("Услуги", used), params);
  const rowsOf = (d: unknown) => (d as { rows?: unknown[][] }).rows ?? [];
  const toRow = (c: unknown[]): SaleRow => ({
    item: String(c[0] ?? ""),
    group: String(c[1] ?? ""),
    qty: Number(c[2]) || 0,
    amount: Number(c[3]) || 0,
    vat: used.vat ? Number(c[4]) || 0 : null,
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

export function itemSalesText(data: ItemSales, lang: Lang): string {
  const w = W[lang];
  const lines = [w.head(data.from, data.to)];
  for (const t of data.terms) {
    if (t.items.length === 0) {
      lines.push(w.none(t.term));
      continue;
    }
    lines.push(
      `${w.line(t.term, qtyText(t.qty), money(t.amount))}${t.vat === null ? "" : `, ${w.vat(money(t.vat))}`}`,
    );
    for (const i of t.items.slice(0, 8))
      lines.push(`  – ${i.item}${i.group ? ` (${i.group})` : ""}: ${qtyText(i.qty)} / ${money(i.amount)}`);
    if (t.items.length > 8) lines.push(`  … +${t.items.length - 8}`);
  }
  if (data.terms.filter((t) => t.items.length > 0).length > 1) lines.push(w.total(money(data.total.amount)));
  for (const o of data.overlaps.slice(0, 5)) lines.push(w.overlap(o.item, o.terms.join(", ")));
  if (data.truncated) lines.push(w.truncated);
  if (data.servicesMissing) lines.push(w.services);
  lines.push(w.note);
  return lines.join("\n");
}
