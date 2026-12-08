import { describe, expect, it } from "vitest";

import { scopedChatTools } from "@platform/shared";

import { TOOLS } from "./prompt.js";
import { readCallsInQuestion } from "./usage.js";

describe("what a plain question carries", () => {
  it("is less than half of the tool definitions a step used to re-read", () => {
    const size = (names: readonly string[]) =>
      JSON.stringify(TOOLS.filter((tool) => names.includes(tool.name))).length;
    const plain = size(scopedChatTools(new Set()));
    const all = size(scopedChatTools(new Set(["didox", "bank", "gtd", "files"])));
    expect(plain).toBeLessThan(all / 2);
  });
});

describe("the read limit", () => {
  it("does not count the loading of tools as a read of 1C", () => {
    const messages = [
      { role: "user" as const, content: "hisobot yoz" },
      {
        role: "assistant" as const,
        content: [
          { type: "tool_use", id: "1", name: "load_tools", input: { groups: ["bank"] } },
          { type: "tool_use", id: "2", name: "run_query", input: {} },
        ],
      },
    ];
    expect(readCallsInQuestion(messages)).toBe(1);
  });
});
