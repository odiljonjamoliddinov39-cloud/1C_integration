/**
 * An invoice (счёт-фактура / ҳисоб-фактура, the printed form of Didox's ЭСФ) read from its text, by the program: the text
 * layer of a PDF, or what OCR made of a picture. The text is never trusted by itself. A document is accepted only when it
 * checks itself: every line's quantity × price = amount, the VAT of the amount, amount + VAT = total, the lines add up to the
 * printed "Итого", and both parties have an INN. Anything less is refused with the reason, and the file goes to the model as
 * a picture as before. A figure the text could mean in two ways (a space is both the thousands separator and the gap between
 * columns) is settled by these same sums, and a read with two different answers is refused.
 */

export interface ParsedLine {
  name: string;
  unit: string;
  /** The unit is one of the usual ones (an OCR garble such as "wT" is not). */
  unitKnown: boolean;
  catalogCode: string;
  qty: number;
  /** Sums, not tiyin. */
  price: number;
  amount: number;
  vatRate: number;
  vat: number;
  total: number;
}

export interface ParsedInvoice {
  number: string;
  /** YYYY-MM-DD. */
  date: string;
  seller: { tin: string; name: string };
  buyer: { tin: string; name: string };
  contract: { number: string; date: string } | null;
  lines: ParsedLine[];
}

export type InvoiceRead = { ok: true; invoice: ParsedInvoice } | { ok: false; reason: string };

const fail = (reason: string): InvoiceRead => ({ ok: false, reason });

// --- numbers ----------------------------------------------------------------------------------------------------

/** Whole tiyin: the checks run on integers. */
const cents = (n: number) => Math.round(n * 100);

/** A number written as one or more space-separated pieces: "2 000,00", "200 000.5", "100". */
function numberOf(pieces: string[]): number | null {
  const [first, ...rest] = pieces;
  if (first === undefined) return null;
  // The thousands groups are exactly three digits; only the last piece may carry the decimals.
  for (let i = 0; i < rest.length; i += 1) {
    const piece = rest[i] as string;
    const last = i === rest.length - 1;
    if (!(last ? /^\d{3}(?:[.,]\d{1,3})?$/ : /^\d{3}$/).test(piece)) return null;
  }
  if (!/^\d{1,}(?:[.,]\d{1,3})?$/.test(first)) return null;
  if (rest.length > 0 && !/^\d{1,3}$/.test(first)) return null;
  const text = pieces.join("").replace(",", ".");
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

const RATES = new Set([0, 12, 15]);

interface Fields {
  qty: number;
  price: number;
  amount: number;
  rate: number;
  vat: number;
  total: number;
}

const near = (a: number, b: number, allowed = 1) => Math.abs(cents(a) - cents(b)) <= allowed;

/** Whether six figures are a line: quantity × price, the VAT of the amount, amount + VAT. */
function consistent(f: Fields): boolean {
  if (!RATES.has(f.rate) || f.qty <= 0 || f.amount < 0) return false;
  const exactPrice = (String(f.price).split(".")[1] ?? "").length <= 2;
  const allowed = exactPrice ? Math.max(1, Math.ceil(f.qty * 0.5)) : 1;
  if (Math.abs(Math.round(f.qty * f.price * 100) - cents(f.amount)) > allowed) return false;
  if (!near(f.amount * (f.rate / 100), f.vat)) return false;
  return near(f.amount + f.vat, f.total);
}

/** Every way to cut the pieces into `count` numbers, in order. */
function cuts(pieces: string[], count: number): number[][] {
  if (count === 0) return pieces.length === 0 ? [[]] : [];
  if (pieces.length < count) return [];
  const found: number[][] = [];
  // The first number takes 1..n pieces; the rest are cut from what is left.
  for (let take = 1; take <= pieces.length - (count - 1); take += 1) {
    const first = numberOf(pieces.slice(0, take));
    if (first === null) continue;
    for (const rest of cuts(pieces.slice(take), count - 1)) found.push([first, ...rest]);
  }
  return found;
}

/**
 * The figures at the end of a row. The pieces run from some point in the row to its end (the front of them may belong to the
 * name: "Вода 0.5 100 2 000,00 ..."). The answer is the one reading that makes a line, or null when there is none or more
 * than one with different figures.
 */
export function readFigures(
  pieces: string[],
  withRateColumn: boolean,
): { fields: Fields; used: number } | null {
  // A name with many numbers in it is not worth the search: it is left to the model.
  if (pieces.length > 24) return null;
  const solutions = new Map<string, { fields: Fields; used: number }>();
  const counts = withRateColumn ? [6, 5] : [5, 3];
  for (const count of counts) {
    for (let start = 0; start < pieces.length; start += 1) {
      for (const cut of cuts(pieces.slice(start), count)) {
        let fields: Fields;
        if (count === 6) {
          const [qty, price, amount, rate, vat, total] = cut as [
            number,
            number,
            number,
            number,
            number,
            number,
          ];
          fields = { qty, price, amount, rate, vat, total };
        } else if (count === 5) {
          const [qty, price, amount, vat, total] = cut as [number, number, number, number, number];
          const rate = amount > 0 ? Math.round((vat / amount) * 100) : 0;
          fields = { qty, price, amount, rate, vat, total };
        } else {
          const [qty, price, amount] = cut as [number, number, number];
          fields = { qty, price, amount, rate: 0, vat: 0, total: amount };
        }
        if (!consistent(fields)) continue;
        const key = JSON.stringify(fields);
        if (!solutions.has(key)) solutions.set(key, { fields, used: pieces.length - start });
      }
    }
  }
  if (solutions.size !== 1) return null;
  return [...solutions.values()][0] as { fields: Fields; used: number };
}

// --- the header -------------------------------------------------------------------------------------------------

const MONTHS: Record<string, string> = {
  января: "01",
  февраля: "02",
  марта: "03",
  апреля: "04",
  мая: "05",
  июня: "06",
  июля: "07",
  августа: "08",
  сентября: "09",
  октября: "10",
  ноября: "11",
  декабря: "12",
  yanvar: "01",
  fevral: "02",
  mart: "03",
  aprel: "04",
  may: "05",
  iyun: "06",
  iyul: "07",
  avgust: "08",
  sentabr: "09",
  sentyabr: "09",
  oktabr: "10",
  oktyabr: "10",
  noyabr: "11",
  dekabr: "12",
};

/** The first date in a text: 15.03.2024, 15/03/2024, 2024-03-15, "15 марта 2024", "15 mart 2024". YYYY-MM-DD or null. */
export function dateIn(text: string): string | null {
  const real = (y: string, m: string, d: string) => {
    const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
    const parsed = new Date(`${iso}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
  };
  const dmy = /(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?!\d)/.exec(text);
  if (dmy) return real(dmy[3] as string, dmy[2] as string, dmy[1] as string);
  const iso = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(text);
  if (iso) return real(iso[1] as string, iso[2] as string, iso[3] as string);
  const worded = /(?<!\d)(\d{1,2})\s+([A-Za-zА-Яа-я]+)\s+(\d{4})/.exec(text);
  const month = worded ? MONTHS[(worded[2] as string).toLowerCase()] : undefined;
  return worded && month ? real(worded[3] as string, month, worded[1] as string) : null;
}

const INVOICE_WORD = /(сч[её]т[\s-]*фактур|ҳисоб[\s-]*фактур|hisob[\s-]*faktur|эсф|esf|invoice)/i;
const SELLER = /(поставщик|продавец|sotuvchi|сотувчи|yetkazib\s*beruvchi|етказиб\s*берувчи|seller)/i;
const BUYER = /(покупатель|xaridor|харидор|buyer|получатель)/i;
const TIN = /(?:ИНН|СТИР|INN|STIR|TIN)\D{0,12}?(\d{9,14})/i;

/** Kept to what is in a name: the label and the INN are cut off it. */
const cleanName = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .replace(/^[\s:.\-–—]+|[\s:.,;\-–—]+$/g, "")
    .trim();

function party(lines: string[], label: RegExp, other: RegExp): { tin: string; name: string } | null {
  let name = "";
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] as string;
    const at = label.exec(line);
    if (!at) continue;
    // The name is what follows the label up to the INN (a line that only says "INN of the seller" has none).
    const afterLabel = line.slice(at.index + at[0].length);
    const text = cleanName(
      afterLabel.split(/(?:ИНН|СТИР|INN|STIR|TIN|идентификацион|identifikats)/i)[0] ?? "",
    );
    if (name === "" && text !== "" && !/^\(?(номер|raqam|number)/i.test(text)) name = text;
    // The INN is on the same line, or on the next one (unless that one is the other party's).
    const next = lines[i + 1] ?? "";
    const near = other.test(next) ? line : `${line} ${next}`;
    const tin = TIN.exec(near)?.[1];
    if (tin) return { tin, name };
  }
  return null;
}

// --- the table --------------------------------------------------------------------------------------------------

/** Units as accountants write them; the unit is never guessed, so one outside this list is flagged. */
const UNITS = new Set(
  [
    "шт",
    "шт.",
    "штук",
    "уп",
    "уп.",
    "упак",
    "упак.",
    "кг",
    "г",
    "т",
    "тн",
    "л",
    "литр",
    "мл",
    "м",
    "м2",
    "м3",
    "м²",
    "м³",
    "пог.м",
    "компл",
    "компл.",
    "комплект",
    "ком",
    "рулон",
    "пач",
    "пачка",
    "пара",
    "пар",
    "кор",
    "короб",
    "дона",
    "dona",
    "quti",
    "қути",
    "kg",
    "gr",
    "litr",
    "metr",
    "метр",
    "тонна",
    "tonna",
    "komplekt",
    "pcs",
    "pc",
    "set",
    "m",
    "l",
    "t",
    "соат",
    "soat",
    "час",
    "usl",
    "усл",
    "услуга",
    "xizmat",
    "хизмат",
  ].map((u) => u.toLowerCase()),
);

/** Whether a unit is one of the usual ones. */
export const isKnownUnit = (unit: string) => UNITS.has(unit.toLowerCase());

const HEADER_NAME = /(наименован|nomi|номи|товар|mahsulot|махсулот|description)/i;
const HEADER_QTY = /(кол[\s-]*во|количеств|miqdor|микдор|миқдор|soni|сони|quantity|qty)/i;
const TOTAL_ROW = /^(?:\s*[|[\]]*\s*)(итого|всего|jami|жами|total|итог)(?![\p{L}\p{N}])/iu;
const VAT_COLUMN = /(ндс|ққс|qqs|vat)/i;
const UNIT_COLUMN = /(ед\.?\s*изм|единиц|o['ʻ’]lchov|birlik|ўлчов|бирлик|unit)/i;

/** The row with its borders and its running number taken off. */
const stripRow = (row: string) =>
  row
    .replace(/[|¦[\]{}_]+/g, " ")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const numeric = (token: string) => /^\d+(?:[.,]\d+)?%?$/.test(token);

/** The row's text before its figures: the name, the unit, the catalogue code. */
export function readRow(
  row: string,
  columns: { rate: boolean; unit: boolean },
): { line: ParsedLine; ordinal: number | null } | null {
  let text = stripRow(row);
  if (text === "") return null;
  // A text that keeps the columns apart (runs of spaces, as OCR gives it) says where one cell ends: a unit is a cell of its own.
  const cells = row
    .replace(/[|¦[\]{}_]+/g, " ")
    .split(/ {2,}|\t/)
    .map((c) => c.trim())
    .filter(Boolean);
  const columnar = cells.length >= 4;
  let ordinal: number | null = null;
  const lead = /^(\d{1,3})[.)]?\s+(?=\D)/.exec(text);
  if (lead) {
    ordinal = Number(lead[1]);
    text = text.slice(lead[0].length);
  }
  // The catalogue code (IKPU): seventeen digits, kept apart from the figures.
  let catalogCode = "";
  const ikpu = /(?<!\d)(\d{17})(?!\d)/.exec(text);
  if (ikpu) {
    catalogCode = ikpu[1] as string;
    text = `${text.slice(0, ikpu.index)} ${text.slice(ikpu.index + 17)}`.replace(/\s+/g, " ").trim();
  }
  const tokens = text.replace(/%/g, "").split(" ");
  // The figures are the numbers at the end of the row; the name and the unit come before.
  let firstNumber = tokens.length;
  while (firstNumber > 0 && numeric(tokens[firstNumber - 1] as string)) firstNumber -= 1;
  const pieces = tokens.slice(firstNumber);
  if (pieces.length < 3) return null;
  const read = readFigures(pieces, columns.rate);
  if (!read) return null;
  // Numbers at the front of the tail that are not figures belong to the name ("Булут 0.5").
  const front = pieces.slice(0, pieces.length - read.used);
  const before = [...tokens.slice(0, firstNumber), ...front];
  let unit = "";
  const last = before.at(-1);
  if (last !== undefined && before.length >= 2) {
    const word = last.toLowerCase();
    // A unit is one of the usual ones; in a table that has a unit column a short word with letters only is the unit too (flagged,
    // for the reader to refuse when the text came from a picture).
    const alone = !columnar || cells.includes(last);
    if (alone && (UNITS.has(word) || (columns.unit && /^\p{L}{1,3}\.?$/u.test(last)))) {
      unit = last;
      before.pop();
    }
  }
  const name = before.join(" ").trim();
  if (name === "" || !/\p{L}/u.test(name)) return null;
  const { qty, price, amount, rate, vat, total } = read.fields;
  return {
    ordinal,
    line: {
      name,
      unit,
      unitKnown: UNITS.has(unit.toLowerCase()),
      catalogCode,
      qty,
      price,
      amount,
      vatRate: rate,
      vat,
      total,
    },
  };
}

/** The figures of the "Итого" row: amount, VAT, total (any may be missing). */
function readTotals(row: string): { amount: number; vat: number; total: number } | null {
  const tokens = stripRow(row)
    .replace(/%/g, "")
    .split(" ")
    .filter((t) => numeric(t));
  const found: { amount: number; vat: number; total: number }[] = [];
  for (const count of [3, 2]) {
    for (const cut of cuts(tokens, count)) {
      if (count === 3) {
        const [amount, vat, total] = cut as [number, number, number];
        if (near(amount + vat, total)) found.push({ amount, vat, total });
      } else {
        const [vat, total] = cut as [number, number];
        found.push({ amount: total - vat, vat, total });
      }
    }
  }
  const unique = new Map(found.map((f) => [JSON.stringify(f), f]));
  return unique.size === 1
    ? ([...unique.values()][0] as { amount: number; vat: number; total: number })
    : null;
}

// --- the whole --------------------------------------------------------------------------------------------------

/** An invoice read from the lines of a text, or why it cannot be taken. */
export function parseInvoice(rawLines: string[]): InvoiceRead {
  const lines = rawLines.map((l) => l.replace(/\u00a0/g, " ").trim()).filter((l) => l !== "");
  if (lines.length < 5) return fail("too little text");
  const titleAt = lines.findIndex((l) => INVOICE_WORD.test(l));
  if (titleAt < 0) return fail("it does not say it is an invoice");
  // A file with more than one invoice (or the same one repeated on every page) is not read: the rest would be lost.
  const titles = lines.filter(
    (l) => INVOICE_WORD.test(l) && /(?:№|N[oо°º]?\.?|#)\s*\S/.test(l) && dateIn(l) !== null,
  );
  if (titles.length > 1) return fail("the file holds more than one invoice");
  // The date is the title's own (or on the line after it), never the contract's that follows.
  const afterTitle = lines[titleAt + 1] ?? "";
  const title = /(договор|shartnoma|шартнома)/i.test(afterTitle)
    ? (lines[titleAt] as string)
    : `${lines[titleAt]} ${afterTitle}`;
  const numberMatch = /(?:№|N[oо°º]?\.?|#)\s*([A-Za-zА-Яа-я0-9][A-Za-zА-Яа-я0-9\-/]*)/.exec(
    lines[titleAt] as string,
  );
  const number = numberMatch?.[1] ?? "";
  const date = dateIn(title);
  if (number === "") return fail("no invoice number");
  if (!date) return fail("no invoice date");

  const seller = party(lines, SELLER, BUYER);
  const buyer = party(lines, BUYER, SELLER);
  if (!seller) return fail("no seller or no seller INN");
  if (!buyer) return fail("no buyer or no buyer INN");
  for (const p of [seller, buyer])
    if (!/^\d{9}$|^\d{14}$/.test(p.tin)) return fail(`INN ${p.tin} is not 9 or 14 digits`);

  const contractLine = lines.find((l) => /(договор|shartnoma|шартнома)/i.test(l)) ?? "";
  const contractNumber = /(?:№|N[oо°º]?\.?|#)\s*([A-Za-zА-Яа-я0-9][A-Za-zА-Яа-я0-9\-/]*)/.exec(contractLine);
  const contract = contractNumber
    ? {
        number: contractNumber[1] as string,
        date: dateIn(contractLine.slice(contractNumber.index + contractNumber[0].length)) ?? "",
      }
    : null;

  const headerAt = lines.findIndex((l, i) => i > titleAt && HEADER_NAME.test(l) && HEADER_QTY.test(l));
  if (headerAt < 0) return fail("no table of goods");
  const head = lines[headerAt] as string;
  const columns = { rate: VAT_COLUMN.test(head), unit: UNIT_COLUMN.test(head) };

  const parsed: ParsedLine[] = [];
  let printed: { amount: number; vat: number; total: number } | null = null;
  let unreadRows = 0;
  // A name that starts on a row of its own (its number and its first words) and goes on in the row that holds the figures.
  let started: { ordinal: number; text: string } | null = null;
  const MONEY = /\d{1,3}(?:\s\d{3})*[.,]\d{2}/;
  for (let i = headerAt + 1; i < lines.length; i += 1) {
    const row = lines[i] as string;
    if (TOTAL_ROW.test(row)) {
      printed = readTotals(row.replace(TOTAL_ROW, ""));
      break;
    }
    const read = readRow(row, columns);
    if (read) {
      let { ordinal } = read;
      if (started && ordinal === null) {
        ordinal = started.ordinal;
        read.line.name = `${started.text} ${read.line.name}`.trim();
      }
      started = null;
      // The row's running number must follow the last one: a skipped number is a dropped row.
      if (ordinal !== null && ordinal !== parsed.length + 1)
        return fail(`row ${ordinal} follows row ${parsed.length}`);
      parsed.push(read.line);
      continue;
    }
    const text = stripRow(row);
    const begins = /^(\d{1,3})[.)]?\s+(\p{L}.*)$/u.exec(text);
    if (begins && !MONEY.test(text)) {
      started = { ordinal: Number(begins[1]), text: begins[2] as string };
    } else if (parsed.length > 0 && !MONEY.test(text) && !/^\d+$/.test(text)) {
      // A name that goes on to the next line.
      const prev = parsed[parsed.length - 1] as ParsedLine;
      prev.name = `${prev.name} ${text}`.trim();
    } else {
      unreadRows += 1;
    }
  }
  if (parsed.length === 0) return fail("no line could be read");
  if (unreadRows > 0) return fail(`${unreadRows} row(s) of the table could not be read`);
  if (!printed) return fail("no total row to check the lines against");
  const sum = (pick: (l: ParsedLine) => number) => parsed.reduce((s, l) => s + cents(pick(l)), 0);
  if (Math.abs(sum((l) => l.amount) - cents(printed.amount)) > 1)
    return fail("the lines do not add up to the printed amount");
  if (Math.abs(sum((l) => l.vat) - cents(printed.vat)) > 1)
    return fail("the lines do not add up to the printed VAT");
  if (Math.abs(sum((l) => l.total) - cents(printed.total)) > 1)
    return fail("the lines do not add up to the printed total");

  return { ok: true, invoice: { number, date, seller, buyer, contract, lines: parsed } };
}
