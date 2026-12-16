import { describe, expect, it } from "vitest";

import { flowLine } from "./flow.js";

const doc = (object: string, n: number) => ({ object, ref: `r${n}`, presentation: `d${n}` });
const SALE = "Документ.РеализацияТоваровУслуг";
const INVOICE = "Документ.СчетФактураВыданный";
const base = { bankAttached: false, bankEntered: false, created: [], posted: [], drafts: 0 };

describe("the standing order of work", () => {
  it("says nothing before the chat has started it, or when an invoice or a draft stands alone", () => {
    expect(flowLine(base)).toBe("");
    expect(flowLine({ ...base, created: [doc(INVOICE, 1)], drafts: 1 })).toBe("");
  });

  it("goes on from a sale when there is no statement", () => {
    expect(flowLine({ ...base, posted: [doc(SALE, 1)] })).toContain("write the invoice");
  });

  it("tells how many rows of the statement this chat did not enter", () => {
    const line = flowLine({ ...base, bankAttached: true, bankEntered: true, bankRowsLeft: 48 });
    expect(line).toContain("48 rows not entered by this chat");
  });

  it("names the next step, in order", () => {
    expect(flowLine({ ...base, bankAttached: true })).toContain("next step: enter the statement's payments");
    const entered = { ...base, bankAttached: true, bankEntered: true };
    expect(flowLine(entered)).toContain("the accountant chooses");
    expect(flowLine({ ...entered, created: [doc(SALE, 1)] })).toContain("post the sales");
    expect(flowLine({ ...entered, posted: [doc(SALE, 1)] })).toContain("write the invoice");
    expect(flowLine({ ...entered, posted: [doc(SALE, 1)], created: [doc(INVOICE, 2)] })).toContain(
      "post the invoices",
    );
    expect(flowLine({ ...entered, posted: [doc(SALE, 1), doc(INVOICE, 2)] })).toContain("Didox draft");
    expect(flowLine({ ...entered, posted: [doc(SALE, 1), doc(INVOICE, 2)], drafts: 1 })).toContain(
      "next step: nothing: the standing order is complete",
    );
  });

  it("counts what is done", () => {
    const line = flowLine({
      ...base,
      bankAttached: true,
      bankEntered: true,
      posted: [doc(SALE, 1), doc(SALE, 2)],
    });
    expect(line).toContain("statement read and entered into 1C; sales made 2 (posted 2)");
  });
});
