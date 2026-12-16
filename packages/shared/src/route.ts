/**
 * Which job a message names, decided by the small model with one forced tool and a short prompt, so that the large
 * model (and its 17 thousand tokens of instructions and tool definitions) is asked only for what has no fixed job.
 * The model never does the work here: it names the job and its parameters, the app checks them (RouteDecision) and
 * the program does the job itself. A decision the app cannot use, or a failed call, is the same as no decision: the
 * message goes to the large model as before.
 */
import { z } from "zod";

/** The jobs the program does with no model; "model" is everything else (the large model decides). */
export const ROUTE_TASKS = [
  "bank",
  "didox_in",
  "didox_sales",
  "rates",
  "balances",
  "report",
  "revaluation",
  "item_sales",
  "bank_compare",
  "model",
] as const;

/** The statements the program builds (financial_report). */
export const ROUTE_REPORTS = [
  "result",
  "result_explain",
  "balance",
  "receivables",
  "payables",
  "aging_receivables",
  "aging_payables",
  "stock",
  "stock_semi",
  "tax_accrual",
  "tax_calendar",
  "tax_registers",
  "bank_reconcile",
] as const;

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const RouteDecision = z.object({
  task: z.enum(ROUTE_TASKS),
  /** The message asks to enter / record documents into 1C (required for the jobs that write). */
  enter: z.boolean().optional(),
  report: z.enum(ROUTE_REPORTS).optional(),
  from: Day.optional(),
  to: Day.optional(),
  /** item_sales: the names (or groups) of the goods asked about, one entry for each. */
  terms: z.array(z.string().trim().min(2).max(60)).max(8).optional(),
  currencies: z
    .array(z.enum(["USD", "RUB", "EUR"]))
    .max(3)
    .optional(),
  /** model: the specialist tools the task will need. */
  groups: z
    .array(z.enum(["didox", "bank", "gtd", "files"]))
    .max(4)
    .optional(),
});
export type RouteDecision = z.infer<typeof RouteDecision>;

export const ROUTE_TOOL = {
  name: "route",
  description: "Name the job this message asks for.",
  input_schema: {
    type: "object" as const,
    properties: {
      task: { type: "string" as const, enum: [...ROUTE_TASKS] },
      enter: { type: "boolean" as const },
      report: { type: "string" as const, enum: [...ROUTE_REPORTS] },
      from: { type: "string" as const, description: "YYYY-MM-DD" },
      to: { type: "string" as const, description: "YYYY-MM-DD" },
      terms: { type: "array" as const, items: { type: "string" as const } },
      currencies: { type: "array" as const, items: { type: "string" as const, enum: ["USD", "RUB", "EUR"] } },
      groups: {
        type: "array" as const,
        items: { type: "string" as const, enum: ["didox", "bank", "gtd", "files"] },
      },
    },
    required: ["task"],
  },
};

export const ROUTE_PROMPT = [
  "You route the messages of an accountant working in 1C (Uzbekistan; Uzbek Latin or Cyrillic, Russian, English).",
  "Call the route tool once. Choose the job the message asks for:",
  "- bank: enter the attached bank statement into 1C (only when a statement is attached).",
  "- bank_compare: compare the attached bank statement with what 1C holds, writing nothing (statement attached).",
  "- didox_in: enter the received (incoming) Didox documents into 1C. didox_sales: enter the issued (outgoing) ones as sales.",
  "- rates: load exchange rates into 1C. balances: check the opening balances. revaluation: check the currency revaluation.",
  "- report: a statement, set `report`: result (profit and loss), result_explain (why the result changed), balance (balance sheet),",
  "  receivables, payables, aging_receivables, aging_payables (overdue debts), stock, stock_semi, tax_accrual (taxes to pay),",
  "  tax_calendar (tax deadlines), tax_registers (1C against Didox invoice registers), bank_reconcile (statement balance against 1C).",
  "- item_sales: a report of sales (revenue, quantity) of named goods or product groups over a period; put each name in `terms`, as the accountant wrote it.",
  "  Only for a question that reads. A message that asks to MAKE a document (write an invoice, create a sale, a draft) is model, even if it names goods.",
  "- didox_in / didox_sales are only for READING documents from Didox into 1C. A message about creating a draft in Didox, sending to Didox, or",
  "  working on a document already in 1C is model, never didox_in or didox_sales.",
  "- model: anything else (a question that needs reading 1C freely, an explanation, an edit, a single document). Set `groups` to the",
  "  specialist tools it needs: didox, bank (statements), gtd (customs declarations), files (attached files); leave it empty if none.",
  "Set `enter` true only when the message asks to enter, record or import documents. Give `from` and `to` (YYYY-MM-DD) ONLY when the message itself",
  "names a period (a month, a quarter, a year, 'last month', 'this year'; work them out from today's date). When it names none, omit them:",
  "never fill in a period (such as the year so far) on your own.",
  "When unsure, choose model. A wrong job costs the accountant more than the large model does.",
].join("\n");
