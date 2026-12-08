import { describe, expect, it } from "vitest";

import { AI_TOOLS, CHAT_TOOLS, TOOL_GROUPS, TOOL_GROUP_NAMES, scopedChatTools } from "./ai.js";

describe("the groups of specialist tools", () => {
  it("name tools that exist, each in one group only", () => {
    const all = TOOL_GROUP_NAMES.flatMap((g) => [...TOOL_GROUPS[g]]);
    for (const name of all) expect(Object.hasOwn(AI_TOOLS, name), name).toBe(true);
    expect(new Set(all).size).toBe(all.length);
  });

  it("leave the reading, the arithmetic, the generic changes and load_tools in every question", () => {
    const base = scopedChatTools(new Set());
    for (const name of [
      "run_query",
      "describe_objects",
      "financial_report",
      "accounting_calc",
      "accounting_knowledge",
      "propose_change",
      "propose_changes",
      "propose_post_created",
      "load_tools",
    ] as const)
      expect(base, name).toContain(name);
    for (const name of [
      "gtd_declaration",
      "propose_didox_invoices",
      "propose_bank_payments",
      "read_attachment",
    ])
      expect(base, name).not.toContain(name);
  });

  it("offer a loaded group's tools, and every tool when all are loaded", () => {
    expect(scopedChatTools(new Set(["gtd"]))).toContain("gtd_declaration");
    expect(scopedChatTools(new Set(["gtd"]))).not.toContain("propose_didox_sales");
    expect(scopedChatTools(new Set(TOOL_GROUP_NAMES))).toEqual(CHAT_TOOLS);
  });
});
