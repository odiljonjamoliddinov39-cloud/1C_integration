/**
 * The accountant's standing order of work with a bank statement:
 *   1. the statement is attached          2. its payments are entered into 1C
 *   3. for the customers that need it (the accountant chooses) a sale (realizatsiya) is made, then posted
 *   4. the invoice (schyot-faktura) is written from each posted sale, then posted
 *   5. a draft of each invoice is made in Didox (never signed or sent by the program)
 * The program knows where a chat is in it, from what the chat itself did, and tells the model the next step, so that "continue" means
 * one thing and no step is skipped, reordered or done for documents nobody chose.
 */
import type { CreatedDocument } from "./chats.js";

export interface FlowFacts {
  bankAttached: boolean;
  bankEntered: boolean;
  /** Created in this chat and still unposted. */
  created: CreatedDocument[];
  /** Posted by this chat (after it created them). */
  posted: CreatedDocument[];
  /** Drafts made in Didox by this chat. */
  drafts: number;
}

const SALE = "Документ.РеализацияТоваровУслуг";
const INVOICE = "Документ.СчетФактураВыданный";

const count = (docs: CreatedDocument[], object: string) => docs.filter((d) => d.object === object).length;

/** One line: where the chat is in the standing order and what the next step is, or "" when the chat has not started it. */
export function flowLine(f: FlowFacts): string {
  const salesOpen = count(f.created, SALE);
  const salesPosted = count(f.posted, SALE);
  const invoicesOpen = count(f.created, INVOICE);
  const invoicesPosted = count(f.posted, INVOICE);
  const started = f.bankAttached || salesOpen + salesPosted + invoicesOpen + invoicesPosted + f.drafts > 0;
  if (!started) return "";
  const done = [
    f.bankEntered && "statement entered into 1C",
    salesOpen + salesPosted > 0 && `sales made ${salesOpen + salesPosted} (posted ${salesPosted})`,
    invoicesOpen + invoicesPosted > 0 &&
      `invoices written ${invoicesOpen + invoicesPosted} (posted ${invoicesPosted})`,
    f.drafts > 0 && `Didox drafts ${f.drafts}`,
  ].filter(Boolean);
  let next: string;
  if (f.bankAttached && !f.bankEntered)
    next = "enter the statement's payments into 1C (propose_bank_payments)";
  else if (salesOpen > 0)
    next = "post the sales made here (propose_post_created, objects: РеализацияТоваровУслуг)";
  else if (salesPosted + salesOpen === 0)
    next =
      "make the sales for the customers whose payments NEED one: the accountant chooses them (if not said, ask once, listing the customers and their payment sums from the statement); goods and prices from each customer's last sale";
  else if (invoicesOpen > 0)
    next = "post the invoices made here (propose_post_created, objects: СчетФактураВыданный)";
  else if (invoicesPosted + invoicesOpen < salesPosted)
    next = "write the invoice (СчетФактураВыданный) from each posted sale that has none";
  else if (f.drafts < invoicesPosted)
    next = "make the Didox draft (propose_didox_draft) of each posted invoice that has none";
  else next = "none: the standing order is complete for what was chosen";
  return `Standing order of work (statement → 1C → sale, post → invoice, post → Didox draft): done: ${done.length > 0 ? done.join("; ") : "nothing yet"}; next step: ${next}. Do exactly this next step, only when the accountant asks to go on, and name it in one line when a step ends.`;
}
