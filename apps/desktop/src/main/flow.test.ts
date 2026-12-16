import { describe, expect, it } from "vitest";

import { flowLine } from "./flow.js";

const doc = (object: string, n: number) => ({ object, ref: `r${n}`, presentation: `d${n}` });
const SALE = "Документ.РеализацияТоваровУслуг";
const INVOICE = "Документ.СчетФактураВыданный";
const base = { bankAttached: false, bankEntered: false, created: [], posted: [], drafts: 0 };

describe("the standing order of work", () => {
  it("says nothing before the chat has started it", () => {
    expect(flowLine(base)).toBe("");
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
    expect(flowLine({ ...entered, posted: [doc(SALE, 1), doc(INVOICE, 2)], drafts: 1 })).toContain("none");
  });

  it("counts what is done", () => {
    const line = flowLine({
      ...base,
      bankAttached: true,
      bankEntered: true,
      posted: [doc(SALE, 1), doc(SALE, 2)],
    });
    expect(line).toContain("statement entered into 1C; sales made 2 (posted 2)");
  });
});
