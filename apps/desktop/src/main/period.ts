/**
 * The period a message names, in the words accountants use (Uzbek Latin and Cyrillic, Russian, English): "2024 yil",
 * "oktyabr", "o'tgan oy", "с 1 октября по 15 октября", "1-chorak", "15.10.2026", "kecha". The program never takes a period
 * the message does not name: with no period the answer is null, and a job that reads Didox or 1C for a stretch asks
 * which one rather than reading the year so far.
 */

export interface Period {
  from: string;
  to: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

const real = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const monthOf = (y: number, m: number): Period => ({ from: iso(y, m, 1), to: iso(y, m, lastDay(y, m)) });
const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Month names by their stems, in each script; index + 1 is the month. */
const MONTH_STEMS: string[][] = [
  ["yanvar", "январ"],
  ["fevral", "феврал"],
  ["mart", "март"],
  ["aprel", "апрел"],
  ["мая", "май", "мае", "маю", "mayda", "maydan", "maygacha", "mayning", "mayi", "mayga", "майд", "майга"],
  ["iyun", "июн"],
  ["iyul", "июл"],
  ["avgust", "август"],
  ["sentabr", "sentyabr", "сентябр", "сентабр"],
  ["oktabr", "oktyabr", "октябр", "октабр"],
  ["noyabr", "ноябр"],
  ["dekabr", "декабр"],
];

const norm = (text: string) =>
  text
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[‘’`ʻʼ]/g, "'");

/** The month a word names (1-12), or 0. A bare "may" is the English verb, so it counts only beside a day. */
function monthOfWord(word: string, besideDay: boolean): number {
  for (let i = 0; i < MONTH_STEMS.length; i += 1) {
    for (const stem of MONTH_STEMS[i] as string[]) if (word.startsWith(stem)) return i + 1;
  }
  return besideDay && /^may/.test(word) ? 5 : 0;
}

/** A word on its own: JavaScript's \b knows no Cyrillic letters, so the edges are letters (or their absence). */
const alone = (...words: string[]) => new RegExp(`(?<![\\p{L}])(?:${words.join("|")})(?![\\p{L}])`, "u");
/** "until": "15 oktyabrgacha", "по 15 октября", "to 15 October". */
const UNTIL = new RegExp(
  `${/gacha|гача/u.source}|${alone("по", "до", "until", "to", "through").source}`,
  "u",
);
/** "since", said after the date ("dan", "beri") or before it ("с", "from", "since"). */
const SINCE_AFTER = new RegExp(
  `${/(?<![\p{L}])(?:dan|дан|beri|бери)(?![\p{L}])/u.source}|^\\s*(?:dan|дан)`,
  "u",
);
const SINCE_BEFORE = /(?<![\p{L}])(?:с|from|since|after|после)\s*$/u;

/** The year a message names beside a month or a quarter ("2024", "2024 yil"), or the one given. */
const yearIn = (t: string): number | null => {
  const m = /(?<!\d)(20\d{2})(?!\d)/.exec(t);
  return m ? Number(m[1]) : null;
};

const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4 };
const ORDINAL: Record<string, number> = {
  birinchi: 1,
  ikkinchi: 2,
  uchinchi: 3,
  "to'rtinchi": 4,
  tortinchi: 4,
  первый: 1,
  второй: 2,
  третий: 3,
  четвертый: 4,
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
};

/**
 * The period of a message, or null when it names none. `today` is YYYY-MM-DD (or a full ISO time).
 * Explicit dates win over names of months, those over quarters, those over "this month" and the like, the year last.
 */
export function periodOf(text: string, today: string): Period | null {
  const t = norm(text);
  const now = today.slice(0, 10);
  const thisYear = Number(now.slice(0, 4));
  const thisMonth = Number(now.slice(5, 7));
  const named = yearIn(t);

  // 1. Dates written in full: 15.10.2026, 15/10/2026, 2026-10-15.
  const dates = [
    ...[...t.matchAll(/(?<!\d)(\d{1,2})[./](\d{1,2})[./](\d{4})(?!\d)/g)].map((m) => ({
      at: m.index ?? 0,
      end: (m.index ?? 0) + m[0].length,
      y: Number(m[3]),
      m: Number(m[2]),
      d: Number(m[1]),
    })),
    ...[...t.matchAll(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g)].map((m) => ({
      at: m.index ?? 0,
      end: (m.index ?? 0) + m[0].length,
      y: Number(m[1]),
      m: Number(m[2]),
      d: Number(m[3]),
    })),
  ]
    .filter((d) => real(d.y, d.m, d.d))
    .sort((a, b) => a.at - b.at);
  if (dates.length >= 2) {
    const all = dates.map((d) => iso(d.y, d.m, d.d)).sort();
    return { from: all[0] as string, to: all.at(-1) as string };
  }

  // 2. A day and a month: "15 oktyabr", "1 oktyabrdan 15 oktyabrgacha", "с 1 октября по 15 октября".
  const words = [...t.matchAll(/(?<!\d)(\d{1,2})\s*-?\s*([\p{L}']+)/gu)]
    .map((m) => ({
      d: Number(m[1]),
      month: monthOfWord(m[2] as string, true),
      at: m.index ?? 0,
      end: (m.index ?? 0) + m[0].length,
    }))
    .filter((x) => x.month > 0 && x.d >= 1 && x.d <= 31);
  const yearFor = (month: number) => named ?? (month > thisMonth ? thisYear - 1 : thisYear);
  const days = words.filter((w) => real(yearFor(w.month), w.month, w.d));
  if (days.length >= 2) {
    const all = days.map((w) => iso(yearFor(w.month), w.month, w.d)).sort();
    return { from: all[0] as string, to: all.at(-1) as string };
  }

  // One date (full, or day and month): that day, or from it to today when the message says "since".
  const one =
    dates.length === 1
      ? {
          start: (dates[0] as (typeof dates)[number]).at,
          text: iso(
            (dates[0] as (typeof dates)[number]).y,
            (dates[0] as (typeof dates)[number]).m,
            (dates[0] as (typeof dates)[number]).d,
          ),
          end: (dates[0] as (typeof dates)[number]).end,
        }
      : days.length === 1
        ? {
            start: (days[0] as (typeof days)[number]).at,
            text: iso(
              yearFor((days[0] as (typeof days)[number]).month),
              (days[0] as (typeof days)[number]).month,
              (days[0] as (typeof days)[number]).d,
            ),
            end: (days[0] as (typeof days)[number]).end,
          }
        : null;
  if (one) {
    const after = t.slice(one.end, one.end + 14);
    const before = t.slice(Math.max(0, one.start - 10), one.start);
    if ((SINCE_AFTER.test(after) || SINCE_BEFORE.test(before)) && !UNTIL.test(after) && one.text <= now)
      return { from: one.text, to: now };
    return { from: one.text, to: one.text };
  }

  // 3. Months: "oktyabr", "oktyabr 2025", "oktyabrdan dekabrgacha", "с января по март".
  const tokens = [...t.matchAll(/[\p{L}']+/gu)].map((m) => m[0]);
  const months = tokens.map((w) => monthOfWord(w, false)).filter((m) => m > 0);
  if (months.length >= 2 && (UNTIL.test(t) || /-/.test(t) || SINCE_AFTER.test(t) || SINCE_BEFORE.test(t))) {
    const first = months[0] as number;
    const last = months.at(-1) as number;
    const y1 = named ?? (first > thisMonth ? thisYear - 1 : thisYear);
    const y2 = named ?? (last > thisMonth ? thisYear - 1 : thisYear);
    return { from: monthOf(y1, first).from, to: monthOf(y2, last).to };
  }
  if (months.length >= 1) {
    const m = months[0] as number;
    return monthOf(named ?? (m > thisMonth ? thisYear - 1 : thisYear), m);
  }

  // 4. A quarter: "1-chorak", "II квартал", "birinchi chorak 2025".
  const quarter =
    /(?<![\p{L}\d])(\d|iv|iii|ii|i)\s*-?\s*(?:chorak|choraq|kvartal|квартал|quarter|chor\b)/u.exec(t) ??
    /(?:chorak|kvartal|квартал|quarter)\s*(\d)/u.exec(t);
  const wordQuarter = Object.entries(ORDINAL).find(([w]) =>
    new RegExp(`${w}\\s+(?:chorak|kvartal|квартал|quarter)`, "u").test(t),
  );
  const q = quarter
    ? (ROMAN[quarter[1] as string] ?? Number(quarter[1]))
    : wordQuarter
      ? (wordQuarter[1] as number)
      : 0;
  if (q >= 1 && q <= 4) {
    const y = named ?? (q * 3 - 2 > thisMonth ? thisYear - 1 : thisYear);
    return { from: iso(y, q * 3 - 2, 1), to: iso(y, q * 3, lastDay(y, q * 3)) };
  }

  // 5. Relative words.
  if (/(bugun|сегодня|\btoday\b)/u.test(t)) return { from: now, to: now };
  if (/(kecha\b|вчера|\byesterday\b)/u.test(t)) {
    const day = addDays(now, -1);
    return { from: day, to: day };
  }
  if (/(o'tgan\s+oy|утган\s+ой|прошл\p{L}*\s+месяц|\blast\s+month|previous\s+month)/u.test(t)) {
    const y = thisMonth === 1 ? thisYear - 1 : thisYear;
    return monthOf(y, thisMonth === 1 ? 12 : thisMonth - 1);
  }
  if (
    /(bu\s+oy|shu\s+oy|joriy\s+oy|жорий\s+ой|этот\s+месяц|эт\p{L}*\s+месяц|текущ\p{L}*\s+месяц|this\s+month)/u.test(
      t,
    )
  )
    return monthOf(thisYear, thisMonth);
  if (/(o'tgan\s+hafta|прошл\p{L}*\s+недел|last\s+week)/u.test(t)) {
    const day = new Date(`${now}T00:00:00Z`).getUTCDay() || 7;
    const monday = addDays(now, -(day - 1) - 7);
    return { from: monday, to: addDays(monday, 6) };
  }
  if (/(bu\s+hafta|shu\s+hafta|эт\p{L}*\s+недел|this\s+week)/u.test(t)) {
    const day = new Date(`${now}T00:00:00Z`).getUTCDay() || 7;
    const monday = addDays(now, -(day - 1));
    return { from: monday, to: now };
  }
  if (/(o'tgan\s+yil|утган\s+йил|прошл\p{L}*\s+год|last\s+year)/u.test(t)) {
    return { from: `${thisYear - 1}-01-01`, to: `${thisYear - 1}-12-31` };
  }
  if (/(bu\s+yil|shu\s+yil|joriy\s+yil|бу\s+йил|этот\s+год|в\s+этом\s+году|this\s+year)/u.test(t)) {
    return { from: `${thisYear}-01-01`, to: now };
  }

  // 6. A year: "2024 yil", "за 2024", "for 2024".
  const year =
    /(?<!\d)(20\d{2})\s*(йил|yil|y\.|год|г\.|-yil)/u.exec(t) ?? /(?:за|for|in)\s+(20\d{2})(?!\d)/u.exec(t);
  if (year) return { from: `${year[1]}-01-01`, to: `${year[1]}-12-31` };
  return null;
}

/** Whether a stretch is more than a quarter of a year (a whole year is what a job reading Didox must not take unasked). */
export const isLong = (p: Period, days = 100): boolean =>
  (Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / 86_400_000 > days;

/** Whether `inner` lies inside `outer`. */
export const within = (inner: Period, outer: Period): boolean =>
  inner.from >= outer.from && inner.to <= outer.to;

/** The tools that read Didox for a stretch: fetch_didox_documents always, the proposals when they are given a from or a to. */
export const DIDOX_READERS = new Set([
  "fetch_didox_documents",
  "propose_didox_invoices",
  "propose_didox_sales",
]);

export type PeriodGuard =
  | { ok: true; from?: string; to?: string; note?: string }
  | { ok: false; code: "PERIOD_NOT_NAMED" | "OUTSIDE_PERIOD"; message: string };

/**
 * A read of Didox stays inside what the accountant asked for. With a period named (in this message, or last in this chat) the read is
 * held to it: an end the model left out, or put outside it, is brought inside, and the answer says so. With none named, a read of
 * more than about a quarter (and fetch_didox_documents with no dates, which would be the year so far) is refused: the model asks the
 * accountant which period instead of reading a year nobody asked for. A read inside the period of the last Didox read in this chat
 * (a follow-up) goes through.
 */
export function guardPeriod(
  tool: string,
  data: { from?: string | undefined; to?: string | undefined },
  ctx: { frame: Period | null; last: Period | null; today: string },
): PeriodGuard {
  const reads = tool === "fetch_didox_documents" || data.from !== undefined || data.to !== undefined;
  if (!DIDOX_READERS.has(tool) || !reads) return { ok: true };
  const today = ctx.today.slice(0, 10);
  const asked: Period = { from: data.from ?? `${today.slice(0, 4)}-01-01`, to: data.to ?? today };
  const show = (p: Period) => (p.from === p.to ? p.from : `${p.from} – ${p.to}`);
  if (ctx.frame) {
    if (data.from !== undefined && data.to !== undefined && within(asked, ctx.frame)) return { ok: true };
    const held: Period = {
      from: data.from !== undefined && data.from >= ctx.frame.from ? data.from : ctx.frame.from,
      to: data.to !== undefined && data.to <= ctx.frame.to ? data.to : ctx.frame.to,
    };
    if (held.from > held.to) {
      return {
        ok: false,
        code: "OUTSIDE_PERIOD",
        message: `The accountant named ${show(ctx.frame)}; ${show(asked)} is outside it. Read ${show(ctx.frame)}, or ask the accountant if another period is meant.`,
      };
    }
    return {
      ok: true,
      from: held.from,
      to: held.to,
      note: `Read ${show(held)}: the period the accountant named (${show(ctx.frame)}), not ${show(asked)}.`,
    };
  }
  if (ctx.last && within(asked, ctx.last)) return { ok: true };
  if (data.from === undefined || data.to === undefined || isLong(asked)) {
    return {
      ok: false,
      code: "PERIOD_NOT_NAMED",
      message:
        "The accountant did not name a period, and this would read " +
        `${data.from === undefined && data.to === undefined ? "the year so far" : show(asked)}. ` +
        "Do not read a stretch nobody asked for. Ask the accountant ONE short question: which period (a month, a date range, a day)? " +
        "Read nothing else first. If the documents are already in this chat, use them: call the proposal without from and to.",
    };
  }
  return { ok: true };
}
