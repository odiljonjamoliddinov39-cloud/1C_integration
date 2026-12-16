import { describe, expect, it } from "vitest";

import { asksToWrite, claimsUnwritten, unwrittenNote, withoutDoneClaims } from "./claims.js";

describe("an answer that says a change was made when none was", () => {
  it("is caught when the question asked for a change and nothing was written", () => {
    expect(claimsUnwritten("Hujjat 1C ga kiritildi.", "bu fakturani kirit", false)).toBe(true);
    expect(claimsUnwritten("Документ создан и проведен.", "создай реализацию", false)).toBe(true);
    expect(claimsUnwritten("The invoice was created in 1C.", "create the sale", false)).toBe(true);
    expect(claimsUnwritten("Done", "create the sale", false)).toBe(true);
    expect(claimsUnwritten("Created.", "create the sale", false)).toBe(true);
    expect(claimsUnwritten("Готово", "создай реализацию", false)).toBe(true);
    expect(
      claimsUnwritten(
        "Realizatsiya yaratdim, qoralama Didoxda.",
        "realizatsiya qil va Didoxda qoralama yarat",
        false,
      ),
    ).toBe(true);
  });

  it("is not caught when something was written, or the question was no request for a change", () => {
    expect(claimsUnwritten("Hujjat 1C ga kiritildi.", "bu fakturani kirit", true)).toBe(false);
    // A question about figures: «bajarildi» in the answer is not a claim about 1C.
    expect(claimsUnwritten("Hisobot bajarildi: qoldiq 5 mln.", "5110 qoldig'i qancha", false)).toBe(false);
    expect(claimsUnwritten("Остаток 5 млн, отчет выполнен.", "покажи остаток", false)).toBe(false);
  });

  it("is not caught when the answer makes no claim", () => {
    expect(claimsUnwritten("Karta tayyor, tasdiqlang.", "bu fakturani kirit", false)).toBe(false);
    expect(claimsUnwritten("Kiritib bo'lmadi: kontragent topilmadi.", "bu fakturani kirit", false)).toBe(
      false,
    );
  });

  it("is said in the language of the question", () => {
    expect(unwrittenNote("uz")).toContain("hech narsa yozilmagan");
    expect(unwrittenNote("ru")).toContain("ничего не записано");
    expect(unwrittenNote("en")).toContain("nothing was written");
  });
});

describe("the answer without what was not done", () => {
  it("leaves out the sentences that say it was done and keeps the rest", () => {
    expect(withoutDoneClaims("Hujjat kiritildi. Qaysi ombor kerak? Summa 5 mln.\nProvodka qilindi!")).toBe(
      "Qaysi ombor kerak? Summa 5 mln.",
    );
    expect(withoutDoneClaims("Done")).toBe("");
    expect(withoutDoneClaims("Qoldiq 5 mln.")).toBe("Qoldiq 5 mln.");
  });

  it("keeps a sentence that says no, or speaks of what was there before", () => {
    const text = "Hujjat avval kiritildi. Bu safar hech narsa yaratilmadi. Provodka qilindi.";
    expect(withoutDoneClaims(text)).toBe("Hujjat avval kiritildi. Bu safar hech narsa yaratilmadi.");
    expect(claimsUnwritten("It was not created: the license is read-only.", "create the sale", false)).toBe(
      false,
    );
    expect(claimsUnwritten("Already done earlier.", "create the sale", false)).toBe(false);
  });

  it("holds back the answer to a question that asks for a change", () => {
    expect(asksToWrite("realizatsiya yarat")).toBe(true);
    expect(asksToWrite("qoldiq qancha")).toBe(false);
  });
});
