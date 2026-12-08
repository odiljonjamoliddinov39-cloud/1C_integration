import { describe, expect, it } from "vitest";

import { scopedChatTools } from "@platform/shared";

import { TOOLS } from "./prompt.js";

describe("what a plain question carries", () => {
  it("is less than half of the tool definitions a step used to re-read", () => {
    const size = (names: readonly string[]) =>
      JSON.stringify(TOOLS.filter((tool) => names.includes(tool.name))).length;
    const plain = size(scopedChatTools(new Set()));
    const all = size(scopedChatTools(new Set(["didox", "bank", "gtd", "files"])));
    expect(plain).toBeLessThan(all / 2);
  });
});
