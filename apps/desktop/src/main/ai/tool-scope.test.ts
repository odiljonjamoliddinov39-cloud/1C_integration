import { describe, expect, it } from "vitest";

import { initialToolGroups } from "./tool-scope.js";

const chat = (over: Record<string, unknown> = {}) => ({ messages: [], ...over }) as never;

describe("which specialist tools a question is offered", () => {
  it("offers none to a plain question about 1C, in any of the languages", () => {
    for (const q of [
      "kassa qoldig'i qancha",
      "остаток по счету 5110",
      "тушган пулларга тегишли ҳисобот ёзиб беринг, асосан булут ва био салфеткалар бўйича",
      "tushgan pullar bo'yicha hisobot, bulut va kipper mahsulotlari",
      "дебиторка по контрагентам",
    ])
      expect([...initialToolGroups(q, chat(), false)], q).toEqual([]);
  });

  it("offers the group a message names", () => {
    expect(initialToolGroups("Didox dan 2024 ni ko'rsat", chat(), false).has("didox")).toBe(true);
    expect(initialToolGroups("счет-фактуры за октябрь", chat(), false).has("didox")).toBe(true);
    expect(initialToolGroups("hisob-faktura chiqar", chat(), false).has("didox")).toBe(true);
    expect(initialToolGroups("bank ko'chirmasini tekshir", chat(), false).has("bank")).toBe(true);
    expect(initialToolGroups("выписку прочитай", chat(), false).has("bank")).toBe(true);
    expect(initialToolGroups("ГТД импорт проводки", chat(), false).has("gtd")).toBe(true);
    expect(initialToolGroups("bojxona deklaratsiyasi", chat(), false).has("gtd")).toBe(true);
  });

  it("offers the file tool when files came with the message or are in the chat", () => {
    expect(initialToolGroups("shuni kirit", chat(), true).has("files")).toBe(true);
    expect(initialToolGroups("ha", chat({ tables: [{ name: "a.xlsx" }] }), false).has("files")).toBe(true);
  });

  it("keeps the work of the chat going: what it holds, the entry it began, the tools used lately", () => {
    expect(initialToolGroups("ha", chat({ didox: [{}] }), false).has("didox")).toBe(true);
    const bank = initialToolGroups("давом эт", chat({ bank: [{ fileName: "v.txt" }] }), false);
    expect(bank.has("bank") && bank.has("files")).toBe(true);
    const entering = initialToolGroups("ҳа", chat({ entry: true }), false);
    expect(entering.has("didox") && entering.has("bank") && entering.has("files")).toBe(true);
    const used = chat({
      messages: [
        {
          role: "assistant",
          content: [{ type: "tool_use", id: "1", name: "propose_didox_invoices", input: {} }],
        },
        {
          role: "assistant",
          content: [{ type: "tool_use", id: "2", name: "load_tools", input: { groups: ["gtd"] } }],
        },
      ],
    });
    const lately = initialToolGroups("ha", used, false);
    expect(lately.has("didox") && lately.has("gtd") && !lately.has("bank")).toBe(true);
    expect(initialToolGroups("ha", chat({ gtd: [{}] }), false).has("gtd")).toBe(true);
  });

  it("starts a long message that names no task light, even in a chat that was entering documents", () => {
    const entering = chat({
      entry: true,
      messages: [
        {
          role: "assistant",
          content: [{ type: "tool_use", id: "1", name: "propose_didox_invoices", input: {} }],
        },
      ],
    });
    const question =
      "tushgan pullar bo'yicha so'nggi uch oy uchun mahsulot guruhlari kesimida hisobot tayyorlab bering";
    expect([...initialToolGroups(question, entering, false)]).toEqual([]);
    expect(initialToolGroups("ҳа, давом эт", entering, false).has("didox")).toBe(true);
  });
});
