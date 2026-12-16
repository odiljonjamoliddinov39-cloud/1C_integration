/**
 * "Done" that did not happen. The model sometimes ends an answer with «kiritildi», «создан», «done» when no card was confirmed
 * and nothing was written to 1C in this question. The program knows what was written (the cards that ended in an entry), so
 * when the question asked for a change and the answer says it was made while nothing was, a line says what is true.
 */
import type { Lang } from "../router.js";

/** The question asks for a change of 1C or Didox (not for a figure, a list or an explanation). */
const WRITE_REQUEST =
  /(kirit|kirgiz|yarat|o'tkaz|o'chir|tuzat|o'zgartir|qo'sh(?![\p{L}]*\s*(?:ayt|ko'r))|ochir|провед|введи|вноси|занес|создай|создать|удали|исправ|измени|добавь|выпиш|реализац|realizatsiya|qoralama|черновик|(?<![\p{L}])(?:create|enter|post|delete|fix|change|add|write|issue|draft)(?![\p{L}]))/iu;

/** The answer says a change was made. */
const DONE_CLAIM =
  /((?<![\p{L}])(?:done|created|готово|bajarildi)(?![\p{L}])|kiritildi|kiritdim|kiritib\s+qo'?ydim|yaratildi|yaratdim|o'tkazildi|o'tkazdim|provodka\s+qildim|qilindi|bajarildi|bajardim|saqlandi|o'chirildi|o'chirdim|tuzatildi|tuzatdim|yozildi|qo'shildi|qo'shdim|введен|введён|создан|создал|проведен|проведён|провел|выполнен|выполнил|сохранен|удален|удалил|исправлен|исправил|записан|внесен|внесён|добавлен|(?:was|were|has been|have been|is now|are now)\s+(?:entered|created|posted|saved|deleted|fixed|written|done|completed)|(?<![\p{L}])(?:i|we)\s+(?:entered|created|posted|saved|deleted|fixed|wrote|completed))/iu;

/** Whether the question asks for a change: the answer to it is held back until it is checked against what was written. */
export const asksToWrite = (question: string): boolean => WRITE_REQUEST.test(question);

/** A sentence that says no, or speaks of what was there before or what would be if: it explains, it does not claim. */
const NOT_A_CLAIM =
  /(hech|emas\b|yozilmagan|kiritilmagan|yo'q|(?<![\p{L}])(?:not|no|never|already|earlier|previously|before|if)(?![\p{L}])|n't|(?<![\p{L}])(?:не|нет|ни|уже|ранее|если)(?![\p{L}])|allaqachon|avval|oldin|agar)/iu;

const sentencesOf = (answer: string): string[] =>
  answer.split("\n").flatMap((line) => line.split(/(?<=[.!?;])\s+/u));

/** A sentence that says a change was made. */
const claims = (sentence: string): boolean => DONE_CLAIM.test(sentence) && !NOT_A_CLAIM.test(sentence);

/**
 * The answer without the sentences that say a change was made. Said where nothing was written, they are not true, and what the
 * accountant reads (and what the model reads of its own earlier answer) must not hold them. A sentence that says it was NOT done,
 * or that something was there before, stays: it is the reason the accountant needs.
 */
export function withoutDoneClaims(answer: string): string {
  return answer
    .split("\n")
    .map((line) =>
      line
        .split(/(?<=[.!?;])\s+/u)
        .filter((sentence) => !claims(sentence))
        .join(" "),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Whether the answer claims a change that did not happen. */
export function claimsUnwritten(answer: string, question: string, wrote: boolean): boolean {
  return !wrote && WRITE_REQUEST.test(question) && sentencesOf(answer).some(claims);
}

export function unwrittenNote(lang: Lang): string {
  return lang === "ru"
    ? "⚠ Проверка программы: в этом вопросе в 1С и Didox ничего не записано (ни одна карточка не завершилась записью). Слова «выполнено / создано» выше не подтверждены."
    : lang === "en"
      ? "⚠ The program's check: nothing was written to 1C or Didox in this question (no card ended in an entry). “Done / created” above is not confirmed."
      : "⚠ Dastur tekshiruvi: bu savolda 1C yoki Didox'ga hech narsa yozilmagan (birorta karta yozuv bilan tugamagan). Yuqoridagi «bajarildi / yaratildi» tasdiqlanmagan.";
}
