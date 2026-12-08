/**
 * An invoice taken from a file by the program, as the same document the program makes of Didox's own JSON (DidoxDocument),
 * so what follows (the checks, the card, the entry into 1C) is the same and costs no model step. Taken only when the invoice
 * checks itself (see parse.ts) and Didox's own line checks find nothing; a picture also needs every unit to be a usual one and
 * the OCR to be sure of its words. Anything else is refused with the reason, and the file goes to the model as before.
 */
import { createHash } from "node:crypto";

import { type DidoxDocument, parseDidoxDocument } from "../didox/document.js";
import { type ParsedInvoice, isKnownUnit, parseInvoice } from "./parse.js";

export type InvoiceSource = "pdf" | "ocr";

/** Latin letters OCR puts for Cyrillic ones that look like them ("wT" is "шт" drawn in Latin). */
const HOMOGLYPH: Record<string, string> = {
  a: "а",
  b: "ь",
  c: "с",
  e: "е",
  h: "н",
  k: "к",
  m: "м",
  o: "о",
  p: "р",
  t: "т",
  u: "и",
  w: "ш",
  x: "х",
  y: "у",
};

/** A unit OCR drew in Latin letters, as the usual unit it stands for; null when it stands for none. */
export function repairedUnit(unit: string, known: (unit: string) => boolean): string | null {
  const mapped = [...unit.toLowerCase()].map((c) => HOMOGLYPH[c] ?? c).join("");
  return mapped !== unit.toLowerCase() && known(mapped) ? mapped : null;
}

export type InvoiceFile = { ok: true; document: DidoxDocument } | { ok: false; reason: string };

/** The document in Didox's own JSON shape, so that its checks and its reader are the ones used. */
function asDidoxJson(invoice: ParsedInvoice, id: string): Record<string, unknown> {
  return {
    facturaid: id,
    facturatype: 0,
    facturadoc: { facturano: invoice.number, facturadate: invoice.date },
    ...(invoice.contract
      ? { contractdoc: { contractno: invoice.contract.number, contractdate: invoice.contract.date } }
      : {}),
    sellertin: invoice.seller.tin,
    sellername: invoice.seller.name,
    buyertin: invoice.buyer.tin,
    buyername: invoice.buyer.name,
    productlist: {
      products: invoice.lines.map((l, i) => ({
        ordno: i + 1,
        name: l.name,
        catalogcode: l.catalogCode,
        packagename: l.unit,
        count: l.qty,
        summa: l.price,
        deliverysum: l.amount,
        vatrate: l.vatRate,
        vatsum: l.vat,
        deliverysumwithvat: l.total,
      })),
    },
  };
}

/**
 * What stands for the same document read twice: the seller, the number, the date, the buyer and every line. Another invoice with
 * the same number (a different buyer, other lines) is another document and must not be taken for this one.
 */
const idOf = (invoice: ParsedInvoice) =>
  `scan:${createHash("sha1")
    .update(
      JSON.stringify([
        invoice.seller.tin,
        invoice.number,
        invoice.date,
        invoice.buyer.tin,
        invoice.lines.map((l) => [l.name, l.unit, l.qty, l.price, l.amount, l.vatRate, l.vat, l.total]),
      ]),
    )
    .digest("hex")
    .slice(0, 16)}`;

export function readInvoice(
  lines: string[],
  source: InvoiceSource,
  fileName: string,
  /** OCR only: how many words it was unsure of. */
  unsureWords = 0,
): InvoiceFile {
  const parsed = parseInvoice(lines);
  if (!parsed.ok) return parsed;
  const { invoice } = parsed;
  if (source === "ocr") {
    for (const l of invoice.lines) {
      const fixed = l.unit !== "" && !l.unitKnown ? repairedUnit(l.unit, isKnownUnit) : null;
      if (fixed) {
        l.unit = fixed;
        l.unitKnown = true;
      }
    }
    if (unsureWords > 0)
      return { ok: false, reason: `the text of the picture is not sure (${unsureWords} unclear words)` };
    // The unit is never a guess: a picture whose unit is missing or unclear goes to the model.
    const missing = invoice.lines.find((l) => l.unit === "");
    if (missing) return { ok: false, reason: `no unit on the line “${missing.name}” in the picture` };
    const odd = invoice.lines.find((l) => !l.unitKnown);
    if (odd) return { ok: false, reason: `the unit “${odd.unit}” is not clear in the picture` };
  }
  const document = parseDidoxDocument(asDidoxJson(invoice, idOf(invoice)));
  if (!document) return { ok: false, reason: "not an invoice" };
  if (document.issues.length > 0)
    return { ok: false, reason: document.issues.map((i) => i.message).join("; ") };
  if (document.lines.length !== invoice.lines.length) return { ok: false, reason: "a line was lost" };
  document.fileName = fileName;
  document.notes.push(
    source === "pdf"
      ? "read from the PDF's text by the program; every sum checked"
      : "read from a picture by the program (OCR); every sum checked",
  );
  return { ok: true, document };
}
