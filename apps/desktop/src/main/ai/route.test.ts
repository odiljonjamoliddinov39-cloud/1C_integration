import { describe, expect, it } from "vitest";

import { decisionOf, routeInput, worthRouting } from "./route.js";

describe("which messages are routed", () => {
  it("takes a few words or a figure, never a file, a pasted document or a single word", () => {
    expect(worthRouting("bulut va kipper bo'yicha sotuv", false)).toBe(true);
    expect(worthRouting("2024", false)).toBe(true);
    expect(worthRouting("ha", false)).toBe(false);
    expect(worthRouting("давом эт", false)).toBe(false);
    expect(worthRouting("bulut va kipper bo'yicha sotuv", true)).toBe(false);
    expect(worthRouting("x ".repeat(400), false)).toBe(false);
  });
});

describe("what the router is told", () => {
  it("is the date, what the chat holds and the message, as one short request of its own kind", () => {
    const input = routeInput("Acme", " bu yil sotuv ", {
      today: "2026-12-08T10:00:00.000Z",
      bankStatements: 2,
      didoxDocuments: 3,
    });
    expect(input.kind).toBe("route");
    expect(input.messages).toHaveLength(1);
    const text = String(input.messages[0]?.content);
    expect(text).toContain("Today: 2026-12-08");
    expect(text).toContain("2 bank statement(s) attached");
    expect(text).toContain("Didox documents read");
    expect(text).toContain("Message: bu yil sotuv");
    expect(
      String(
        routeInput("Acme", "x", { today: "2026-12-08", bankStatements: 0, didoxDocuments: 0 }).messages[0]
          ?.content,
      ),
    ).toContain("no bank statement attached");
  });
});

describe("the decision in the model's answer", () => {
  const use = (input: unknown, name = "route") => [
    { type: "text", text: "…" },
    { type: "tool_use", id: "t", name, input },
  ];

  it("is the route call as the schema allows it", () => {
    expect(
      decisionOf(use({ task: "item_sales", terms: ["bulut"], from: "2024-01-01", to: "2024-12-31" })),
    ).toEqual({
      task: "item_sales",
      terms: ["bulut"],
      from: "2024-01-01",
      to: "2024-12-31",
    });
  });

  it("is nothing when the call is another tool, malformed, or absent", () => {
    expect(decisionOf(use({ task: "item_sales" }, "other"))).toBeNull();
    expect(decisionOf(use({ task: "delete_everything" }))).toBeNull();
    expect(decisionOf(use({ task: "report", from: "01.01.2024" }))).toBeNull();
    expect(decisionOf(use({ task: "item_sales", terms: ["x"] }))).toBeNull();
    expect(decisionOf([{ type: "text", text: "item_sales" }])).toBeNull();
    expect(decisionOf([])).toBeNull();
  });
});
