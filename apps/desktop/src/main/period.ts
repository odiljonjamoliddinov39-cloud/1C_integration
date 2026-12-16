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
  ["yanvar", "январ", "january"],
  ["fevral", "феврал", "february"],
  ["mart", "март", "march"],
  ["aprel", "апрел", "april"],
  ["мая", "май", "мае", "маю", "mayda", "maydan", "maygacha", "mayning", "mayi", "mayga", "майд", "майга"],
  ["iyun", "июн", "june"],
  ["iyul", "июл", "july"],
  ["avgust", "август", "august"],
  ["sentabr", "sentyabr", "сентябр", "сентабр", "september"],
  ["oktabr", "oktyabr", "октябр", "октабр", "october"],
  ["noyabr", "ноябр", "november"],
  ["dekabr", "декабр", "december"],
];

const norm = (text: string) =>
  text
    .toLowerCase()
    .replaceAll("ё", "е")
    .replaceAll("ў", "у")
    .replaceAll("қ", "к")
    .replaceAll("ғ", "г")
    .replaceAll("ҳ", "х")
    .replace(/[‘’`ʻʼ]/g, "'");

/** The month a word names (1-12), or 0. A bare "may" is the English verb, so it counts only beside a day or a word for "month". */
function monthOfWord(word: string, besideDay: boolean): number {
  for (let i = 0; i < MONTH_STEMS.length; i += 1) {
    for (const stem of MONTH_STEMS[i] as string[]) if (word.startsWith(stem)) return i + 1;
  }
  return besideDay && /^may/.test(word) ? 5 : 0;
}

/** The months named by the words of a text, in order, with "may" taken as the month only where the words around it say so. */
function monthsIn(text: string): { month: number; word: string; at: number }[] {
  const found: { month: number; word: string; at: number }[] = [];
  const tokens = [...text.matchAll(/[\p{L}']+/gu)];
  tokens.forEach((m, i) => {
    const word = m[0];
    let month = monthOfWord(word, false);
    if (month === 0 && word === "may") {
      const next = tokens[i + 1]?.[0] ?? "";
      const before = tokens[i - 1]?.[0] ?? "";
      if (
        /^(oy|ой|month|месяц)/u.test(next) ||
        /^(in|for|during|of|from|since|until|through|за|в|с|по|до)$/u.test(before)
      )
        month = 5;
    }
    if (month > 0) found.push({ month, word, at: m.index ?? 0 });
  });
  return found;
}

/** A word on its own: JavaScript's \b knows no Cyrillic letters, so the edges are letters (or their absence). */
const alone = (...words: string[]) => new RegExp(`(?<![\\p{L}])(?:${words.join("|")})(?![\\p{L}])`, "u");
/** "until": "15 oktyabrgacha", "по 15 октября", "to 15 October". */
const UNTIL = new RegExp(
  `${/gacha|гача/u.source}|${alone("по", "до", "until", "to", "through").source}`,
  "u",
);
/** "until" said before the date: "по 15 октября", "until October 15". */
const UNTIL_BEFORE = /(?<![\p{L}])(?:по|до|until|to|through)\s*$/u;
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
  // "last year's October", "this year's third quarter": the year the words give stands where a number would.
  const relYear = /(o'tgan\s+yil|утган\s+йил|прошл\p{L}*\s+год|last\s+year|previous\s+year)/u.test(t)
    ? thisYear - 1
    : /(bu\s+yil|shu\s+yil|joriy\s+yil|бу\s+йил|шу\s+йил|жорий\s+йил|этот\s+год|этого\s+года|в\s+этом\s+году|this\s+year)/u.test(
          t,
        )
      ? thisYear
      : null;
  const named = yearIn(t) ?? relYear;
  const after = (y: number, m: number, d: number) => y * 10_000 + m * 100 + d;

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

  // 2. A day and a month: "15 oktyabr", "15th October", "1 oktyabrdan 15 oktyabrgacha", "с 1 октября по 15 октября".
  const words = [...t.matchAll(/(?<!\d)(\d{1,2})(?:st|nd|rd|th)?\s*-?\s*(?:of\s+)?([\p{L}']+)/gu)]
    .map((m) => ({
      d: Number(m[1]),
      word: m[2] as string,
      month: monthOfWord(m[2] as string, true),
      at: m.index ?? 0,
      end: (m.index ?? 0) + m[0].length,
    }))
    .filter((x) => x.month > 0 && x.d >= 1 && x.d <= 31);
  const yearFor = (month: number) => named ?? (month > thisMonth ? thisYear - 1 : thisYear);
  const days = words.filter((w) => real(yearFor(w.month), w.month, w.d));

  // A full date and a day-month: "from 1 October to 15.10.2026" is the range between them.
  if (dates.length === 1 && days.length === 1) {
    const full = dates[0] as (typeof dates)[number];
    const part = days[0] as (typeof days)[number];
    const startsWithPart = part.at < full.at;
    let y = full.y;
    if (startsWithPart && after(0, part.month, part.d) > after(0, full.m, full.d)) y -= 1;
    if (!startsWithPart && after(0, part.month, part.d) < after(0, full.m, full.d)) y += 1;
    if (real(y, part.month, part.d)) {
      const other = iso(full.y, full.m, full.d);
      const mine = iso(y, part.month, part.d);
      return mine < other ? { from: mine, to: other } : { from: other, to: mine };
    }
  }
  if (days.length >= 2) {
    // Said in order, from the first to the last; said the other way round ("15 oktyabrgacha, 1 oktyabrdan") they are swapped.
    let start = days[0] as (typeof days)[number];
    let end = days.at(-1) as (typeof days)[number];
    const untilFirst =
      /(gacha|гача)$/u.test(start.word) || UNTIL_BEFORE.test(t.slice(Math.max(0, start.at - 10), start.at));
    const sinceLast = /(dan|дан|beri|бери)$/u.test(end.word);
    if (untilFirst || sinceLast) [start, end] = [end, start];
    // The end is placed first; the start is the same year, or the one before when it falls later in the calendar (a range over New Year).
    const yEnd = yearFor(end.month);
    const yStart = after(0, start.month, start.d) > after(0, end.month, end.d) ? yEnd - 1 : yEnd;
    if (real(yStart, start.month, start.d) && real(yEnd, end.month, end.d))
      return { from: iso(yStart, start.month, start.d), to: iso(yEnd, end.month, end.d) };
  }

  // One date (full, or day and month): that day, or from it to today when the message says "since".
  const single = dates.length === 1 ? (dates[0] as (typeof dates)[number]) : null;
  const dayOnly = days.length === 1 ? (days[0] as (typeof days)[number]) : null;
  const one = single
    ? { start: single.at, text: iso(single.y, single.m, single.d), end: single.end }
    : dayOnly
      ? { start: dayOnly.at, text: iso(yearFor(dayOnly.month), dayOnly.month, dayOnly.d), end: dayOnly.end }
      : null;
  if (one) {
    const behind = t.slice(one.end, one.end + 14);
    const before = t.slice(Math.max(0, one.start - 10), one.start);
    if ((SINCE_AFTER.test(behind) || SINCE_BEFORE.test(before)) && !UNTIL.test(behind) && one.text <= now)
      return { from: one.text, to: now };
    return { from: one.text, to: one.text };
  }

  // 3. The last N days, weeks or months: "oxirgi 10 kun", "последние 2 недели", "last 3 months".
  const recent =
    /(?:oxirgi|охирги|последни\p{L}*|last|past)\s+(\d{1,3})\s*(kun|кун|дн|day|hafta|хафта|недел|week|oy|ой|месяц|month)/u.exec(
      t,
    );
  if (recent) {
    const n = Number(recent[1]);
    const unit = recent[2] as string;
    if (n >= 1) {
      if (/^(kun|кун|дн|day)/u.test(unit)) return { from: addDays(now, -n), to: now };
      if (/^(hafta|хафта|недел|week)/u.test(unit)) return { from: addDays(now, -7 * n), to: now };
      const date = new Date(`${now}T00:00:00Z`);
      date.setUTCMonth(date.getUTCMonth() - n);
      return { from: date.toISOString().slice(0, 10), to: now };
    }
  }

  // 4. Months: "oktyabr", "oktyabr 2025", "oktyabrdan dekabrgacha", "с января по март", "October".
  const months = monthsIn(t);
  if (months.length >= 2 && (UNTIL.test(t) || /-/.test(t) || SINCE_AFTER.test(t) || SINCE_BEFORE.test(t))) {
    let first = months[0] as (typeof months)[number];
    let last = months.at(-1) as (typeof months)[number];
    if (/(gacha|гача)$/u.test(first.word) || /(dan|дан|beri|бери)$/u.test(last.word))
      [first, last] = [last, first];
    // The end month is placed first, the start one before it when it falls later in the calendar (over New Year).
    const yEnd = named ?? (last.month > thisMonth ? thisYear - 1 : thisYear);
    const yStart = first.month > last.month ? yEnd - 1 : yEnd;
    return { from: monthOf(yStart, first.month).from, to: monthOf(yEnd, last.month).to };
  }
  if (months.length >= 1) {
    const m = (months[0] as (typeof months)[number]).month;
    return monthOf(named ?? (m > thisMonth ? thisYear - 1 : thisYear), m);
  }

  // 5. A quarter: "1-chorak", "II квартал", "birinchi chorak 2025", "1 чорак".
  const quarter =
    /(?<![\p{L}\d])(\d|iv|iii|ii|i)\s*-?\s*(?:chorak|choraq|kvartal|квартал|чорак|quarter|chor\b)/u.exec(t) ??
    /(?:chorak|kvartal|квартал|чорак|quarter)\s*(\d)/u.exec(t);
  const wordQuarter = Object.entries(ORDINAL).find(([w]) =>
    new RegExp(`${w}\\s+(?:chorak|kvartal|квартал|чорак|quarter)`, "u").test(t),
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

  // 6. Relative words.
  if (/(bugun|бугун|сегодня|\btoday\b)/u.test(t)) return { from: now, to: now };
  if (/(kecha\b|кеча|вчера|\byesterday\b)/u.test(t)) {
    const day = addDays(now, -1);
    return { from: day, to: day };
  }
  if (/(o'tgan\s+oy|утган\s+ой|прошл\p{L}*\s+месяц|\blast\s+month|previous\s+month)/u.test(t)) {
    const y = thisMonth === 1 ? thisYear - 1 : thisYear;
    return monthOf(y, thisMonth === 1 ? 12 : thisMonth - 1);
  }
  if (
    /(bu\s+oy|shu\s+oy|joriy\s+oy|жорий\s+ой|бу\s+ой|шу\s+ой|этот\s+месяц|эт\p{L}*\s+месяц|текущ\p{L}*\s+месяц|this\s+month)/u.test(
      t,
    )
  )
    return monthOf(thisYear, thisMonth);
  if (/(o'tgan\s+hafta|утган\s+хафта|прошл\p{L}*\s+недел|last\s+week)/u.test(t)) {
    const day = new Date(`${now}T00:00:00Z`).getUTCDay() || 7;
    const monday = addDays(now, -(day - 1) - 7);
    return { from: monday, to: addDays(monday, 6) };
  }
  if (/(bu\s+hafta|shu\s+hafta|бу\s+хафта|шу\s+хафта|эт\p{L}*\s+недел|this\s+week)/u.test(t)) {
    const day = new Date(`${now}T00:00:00Z`).getUTCDay() || 7;
    const monday = addDays(now, -(day - 1));
    return { from: monday, to: now };
  }
  if (relYear !== null) {
    return relYear < thisYear
      ? { from: `${relYear}-01-01`, to: `${relYear}-12-31` }
      : { from: `${thisYear}-01-01`, to: now };
  }

  // 7. A year: "2024 yil", "за 2024", "for 2024", or just "2024" (the answer to "which period?").
  const year =
    /(?<!\d)(20\d{2})\s*(йил|yil|y\.|год|г\.|-yil)/u.exec(t) ??
    /(?:за|for|in)\s+(20\d{2})(?!\d)/u.exec(t) ??
    /^\s*(20\d{2})\s*[.!?]*\s*$/u.exec(t);
  if (year) return { from: `${year[1]}-01-01`, to: `${year[1]}-12-31` };
  return null;
}

/** Whether a stretch is more than a quarter of a year (a whole year is what a job reading Didox must not take unasked). */
export const isLong = (p: Period, days = 100): boolean =>
  (Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / 86_400_000 > days;

/** Whether `inner` lies inside `outer`. */
export const within = (inner: Period, outer: Period): boolean =>
  inner.from >= outer.from && inner.to <= outer.to;

/** The tools that read Didox for a stretch: fetch_didox_documents always, the proposals and the tax registers when they are given dates. */
export const DIDOX_READERS = new Set([
  "fetch_didox_documents",
  "propose_didox_invoices",
  "propose_didox_sales",
  "financial_report",
]);

const isProposal = (tool: string) => tool === "propose_didox_invoices" || tool === "propose_didox_sales";

/**
 * The period of the last Didox read of a chat, when it can stand for something the accountant named. Reads made before the program
 * asked for periods took the year so far on their own: that stretch says nothing about what anybody meant, so it is not reused.
 */
export function lastRead(p: Period | undefined | null, today: string): Period | null {
  if (!p) return null;
  const year = today.slice(0, 4);
  return p.from === `${year}-01-01` && isLong(p) && p.to !== `${year}-12-31` ? null : p;
}

export type PeriodGuard =
  | {
      ok: true;
      from?: string;
      to?: string;
      note?: string;
      /** A proposal with no dates of its own works on the documents the chat holds: only those inside this stretch. */
      filter?: Period;
    }
  | { ok: false; code: "PERIOD_NOT_NAMED" | "OUTSIDE_PERIOD"; message: string };

/**
 * A read of Didox stays inside what the accountant asked for. With a period named (in this message, or last in this chat) the read is
 * held to it: an end the model left out, or put outside it, is brought inside, and the answer says so. With none named, the read is
 * held to the period of the last Didox read of this chat (a follow-up); with neither, a read of more than about a quarter (and
 * fetch_didox_documents with no dates, which would be the year so far) is refused: the model asks the accountant which period
 * instead of reading a year nobody asked for. A short read with both dates given goes through: the model may have understood
 * words the program does not ("the last ten days").
 */
export function guardPeriod(
  tool: string,
  data: { from?: string | undefined; to?: string | undefined; report?: string | undefined },
  ctx: { frame: Period | null; last: Period | null; today: string },
): PeriodGuard {
  const isRegisters = tool === "financial_report" && data.report === "tax_registers";
  if (!DIDOX_READERS.has(tool) || (tool === "financial_report" && !isRegisters)) return { ok: true };
  const dated = data.from !== undefined || data.to !== undefined;
  if (isProposal(tool) && !dated) return ctx.frame ? { ok: true, filter: ctx.frame } : { ok: true };
  const today = ctx.today.slice(0, 10);
  const asked: Period = { from: data.from ?? `${today.slice(0, 4)}-01-01`, to: data.to ?? today };
  const show = (p: Period) => (p.from === p.to ? p.from : `${p.from} – ${p.to}`);
  // The stretch the read is held to: the one named, else the one last read in this chat.
  const frame = ctx.frame ?? null;
  if (frame) {
    if (data.from !== undefined && data.to !== undefined && within(asked, frame)) return { ok: true };
    const held: Period = {
      from: data.from !== undefined && data.from >= frame.from ? data.from : frame.from,
      to: data.to !== undefined && data.to <= frame.to ? data.to : frame.to,
    };
    if (held.from > held.to) {
      return {
        ok: false,
        code: "OUTSIDE_PERIOD",
        message: `The accountant named ${show(frame)}; ${show(asked)} is outside it. Read ${show(frame)}, or ask the accountant if another period is meant.`,
      };
    }
    return {
      ok: true,
      from: held.from,
      to: held.to,
      note: `Read ${show(held)}: the period the accountant named (${show(frame)}), not ${show(asked)}.`,
    };
  }
  const open = data.from === undefined || data.to === undefined || isLong(asked);
  const last = ctx.last;
  if (last) {
    if (within(asked, last)) return { ok: true };
    if (open) {
      const held: Period = {
        from: data.from !== undefined && data.from >= last.from ? data.from : last.from,
        to: data.to !== undefined && data.to <= last.to ? data.to : last.to,
      };
      if (held.from <= held.to)
        return {
          ok: true,
          from: held.from,
          to: held.to,
          note: `Read ${show(held)}: the period read earlier in this chat, not ${show(asked)}.`,
        };
    }
  }
  if (open) {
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
