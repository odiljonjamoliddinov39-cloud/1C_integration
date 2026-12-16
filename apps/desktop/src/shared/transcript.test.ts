import { describe, expect, it } from "vitest";

import { type ChatEntry, applyEvent } from "./transcript.js";
describe("the same step said again", () => {
  it("is one line", () => {
    let entries: ChatEntry[] = [];
    for (let i = 0; i < 3; i++)
      entries = applyEvent(entries, { type: "tool", name: "accounting_calc", detail: "vat" });
    entries = applyEvent(entries, { type: "tool", name: "accounting_calc", detail: "allocate" });
    expect(entries).toEqual([
      { kind: "tool", name: "accounting_calc", detail: "vat" },
      { kind: "tool", name: "accounting_calc", detail: "allocate" },
    ]);
  });
});
