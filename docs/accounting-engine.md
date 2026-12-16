# What the program does by itself, and what it leaves to the model

The assistant is two parts: **the program** (exact, fast, no AI cost) and **the model** (judgement, explanation,
anything that has no fixed rule). Everything a rule can decide is moved to the program, so the answer is the same
every time and comes back in seconds.

## Done by the program

| Job                                             | Where                                                    | How                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bank statement rows                             | `bank/statement.ts`, `bank/resolve.ts`, `bank/ledger.ts` | Parsed, read together across accounts, period filtered; counterparty by INN, contract from the purpose, document copied from the company's own earlier one                                                                                                                                                                                                                                                                                         |
| **Payments to the budget**                      | `bank/tax.ts`, `bank/resolve.ts`                         | The tax is read from the purpose (НДФЛ, social, INPS, VAT, profit, property, land, water, turnover, excise). The template is the newest posted «Уплата налога» of the **same tax**, so the operation, accounts, tax office and breakdown are the company's. The tax period is the one the purpose names, else the company's habit (the usual number of months between its payments of that tax and their periods, normally 1). The note says which |
| **Terminal (SmartVista) receipts**              | `bank/acquiring.ts`, `bank/ledger.ts`                    | The bank pays the takings less its commission and writes both. Booked gross, the commission as a bank-fee document of its own. These are no longer taken for moves between the company's own accounts, whatever INN or account the statement shows                                                                                                                                                                                                 |
| Own-account moves, blocked account, conversions | `bank/ledger.ts`                                         | Recognised, matched leg to leg, reported with how 1C records such money (not entered yet)                                                                                                                                                                                                                                                                                                                                                          |
| What 1C holds for a sale                        | `didox/sale-kit.ts`                                      | Warehouses, buyer and contracts, items by name, VAT rates, sales already there, newest sale to copy: read in parallel in one step                                                                                                                                                                                                                                                                                                                  |
| How the company works                           | `bank/policy.ts`                                         | Bank accounts and their use, documents posted, ledger accounts used, contract currencies, the accounting policy register; sent with every model turn                                                                                                                                                                                                                                                                                               |
| **Accounting arithmetic**                       | `calc.ts`, tool `accounting_calc`                        | See below                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## `accounting_calc`: no figure is the model's own sum

Every calculation goes through the program: exact to the cent, parts that must add up do (the last cent goes to the
largest fractional part). Operations:

- `vat`: out of a net or a gross amount.
- `depreciation`: straight line, declining balance, sum of the years' digits, units of output.
- `loan`: annuity or differentiated schedule, totals, balance cleared to zero.
- `npv_irr`: NPV at a rate, IRR by bisection, payback.
- `fx_revaluation`: foreign balances at the closing rate, gain or loss each (an asset worth more is a gain, a liability that costs more is a loss).
- `costing`: FIFO, LIFO, average; cost of what is issued, what stays, shortages named.
- `payroll`: gross to net and net to gross; the rates are inputs (defaults: income tax 12, employee INPS 0.1, employer social 12) and are reported back.
- `landed_cost` (GTD): customs value at the declaration's rate, freight and insurance shared by value or weight, duty, excise, customs fee, import VAT apart (or in the cost when not recoverable), cost and unit cost by item. An _attached_ declaration is read, checked and proposed by the `gtd_declaration` tool instead (see `docs/gtd.md`).
- `penalty`: per day on a principal for days or dates, with a cap.
- `ratios`: liquidity, turnover days, margins, returns, cover, from the figures given.
- `break_even`: units and revenue, and for a target profit.
- `allocate`: any total shared by weights, to the cent.

The tool's input is checked by operation; a missing field comes back by name so the model corrects it.

## Left to the model, with the rules it works by

The prompt (`apps/api/src/ai/prompt.ts`, "Working like a senior accountant") gives the method (understand, use the
company's practice, read little, calculate with the tool, check, report assumptions), the frameworks (НСБУ and IFRS),
tax work, import, terminals, month and year end, analysis and audit procedures. It must say what it assumed, never
present a rate or deadline of the law as certain when it may have changed, and never invent a figure, an account
or a counterparty.

## Big jobs: a year of Didox documents, corrections

- **Receipts by the program, not by the model.** `propose_didox_invoices` builds the receipt and its received invoice
  for every document (invoices), and a receipt of services only for an act that has no invoice. Units, quantities and
  prices are the supplier's lines'; the unit is never a guess.
- **A VAT rate the base lacks** (a base set to 15% asked to take 2024's 12% documents) is found before any write:
  `VAT_RATE_MISSING` names the rates the base has, the accountant decides once, and `vatRateMap` writes the lines under
  the chosen rate with the supplier's own VAT amount.
- **Ledger accounts** by kind (`accounts`: goods, service) and by words in the line's name (`accountRules`, e.g. rent
  → 9410, goods for resale → 2910); PlatformAPI 0.7.5 sets the line's account (`account`) from the code.
- **Standing rules** (`company_rules`): what the accountant decides for the company in general is kept, sent with
  every question and followed without asking again.
- **Months found among years**: the Didox list is read with the document's own date, so a month in 2024 is found
  behind everything issued since, and what lies outside the period does not use up the limit.
- **A step cap** (60 per question) and a recipe in the prompt: correct by deleting the wrong documents and entering them
  again with the tool and the right rules, not by editing one by one; stop exploring after about eight steps without a write.

## What a model step carries

Every model step re-reads the instructions (about 11 thousand tokens) and the definitions of the tools it is offered
(about 20 thousand for all 38), plus the company's practice and the chat. Most of the tool definitions belong to
specialist work (Didox, bank statements, customs declarations, attached files). A question gets them only when it needs them
(`TOOL_GROUPS` in `packages/shared/src/ai.ts`, `ai/tool-scope.ts` in the app):

- **By the message and the chat:** its words (Didox, an invoice, a statement, ГТД, a file), files attached, what the chat
  already holds (Didox documents, statements, tables), the entry it began, the tools used lately.
- **By the model:** `load_tools {groups}` adds a group from the next step. It is the way out when the words did not show
  the task.
- Always offered: reading 1C, the reports, the arithmetic, the knowledge, the rules, and the generic changes
  (`propose_change(s)`, post, delete marked, currency rates), so no question is left unable to act.

A plain question about 1C carries about 6 thousand tokens of tool definitions instead of 20 (68% less) at every step.

## Naming the job before the large model (`route`)

The large model is for what has no fixed job. Which job a message names is decided first, cheaply, in two steps:

1. **The words** (`readEngineTask`): a statement, Didox, rates, balances and so on named in the usual words are done at once.
2. **The small model** (`kind: "route"` on `/v1/ai/chat`, `ai/route.ts` in the app, `routeTurn` on the server): a message the
   words did not name and no template answered (three words or more, or a figure; no file attached; not a pasted document) is
   sent alone with today's date and one line about the chat (statements attached, Didox read) to the router's own small model
   (`AI_ROUTER_MODEL`, Haiku by default, whatever the policy's reasoner is). It has a short prompt (about 600 tokens), one forced tool `route` and no history. Its answer is only a
   decision: the job (`bank`, `bank_compare`, `didox_in`, `didox_sales`, `rates`, `balances`, `revaluation`, `report` + which,
   `item_sales` + the names, or `model`), the period, whether the message asks to _enter_ documents, and for `model` the
   specialist tool groups the task needs.

The decision is checked in the app (`taskFromRoute`) before anything runs: a job that writes (`bank`, `didox_*`, `rates`)
needs `enter` true and its card still asks the accountant; a statement of the bank needs one attached; a period that runs
backwards is refused; a job missing what it needs is refused. A refused decision, a failed or slow call (8 s), a server that
does not know `route`, or `model` all mean the same: the message goes to the large model as before, with the tool groups the
router named. After a failure the router is left alone for five minutes. A route call is its own usage feature (`route`) and is
not a question of the plan.

**Sales of named goods** (`engine/item-sales.ts`): "bulut, bio salfetka, kipper bo'yicha tushum" is a read of the company's
posted sales documents (goods and services tables, this organization only, by INN or name) grouped by item, catalog group, unit and
document currency, built by the program. A name is matched to the beginning of a word of the item's name or group in either
script and spelling (the first five letters of each word), each item is counted once under the first name it fits (overlaps are
said), sums are whole tiyin and quantities whole thousandths, units and currencies are never added together, a name with no sales
is said, a base without a group, a VAT amount, a unit or a currency gets a narrower read (found by four small probes), and a list
cut by the read limit is said. It is accrual (shipments); 1C does not split the money received by item, and the answer says so.

## Invoices from files, read by the program (`invoice/`)

An invoice (счёт-фактура / ҳисоб-фактура, the printed form of Didox's ЭСФ) attached as a **PDF with a text layer** or as a
**picture** is read by the program before the model sees it:

- **PDF**: the text layer is read (`gtd/pdf-text.ts`), one line per row of the page.
- **Picture** (photo or scan): Tesseract on the PC (`invoice/ocr.ts`, Russian and English, the installer carries the language files,
  about 5 MB), the picture first brought to about 2000 px wide. OCR also reports the words it was not sure of.
- **`invoice/parse.ts`** takes the number, the date, the contract, the seller and the buyer with their INN, and the table row by
  row. The space is both the thousands separator and the gap between columns, so the figures of a row are cut every possible way
  and only a cut that makes a line is kept: quantity × price = amount, the VAT of the amount, amount + VAT = total. A row that
  can be read two ways with different figures is refused.
- **`invoice/read.ts`** builds the same `DidoxDocument` the program makes of Didox's own JSON (so Didox's own checks run too, and
  the card, the receipt and the received or issued invoice are the same), with a stable id from seller, number, date and total
  (the same invoice attached twice is one).

It is taken only when the invoice **checks itself**: every line, the lines against the printed «Итого» (amount, VAT, total; a
missing or misread total row refuses it, which is what catches a dropped row), the running numbers 1, 2, 3…, both INNs of 9 or
14 digits, a real date. A picture also needs every unit to be a usual one (a unit OCR drew in Latin letters, "wT", is put right
to "шт"; anything else unclear is not guessed) and no word OCR was unsure of. Anything else is refused with the reason and the
file goes to the model as before, so a failure of OCR, a slow read (45 s) or a form the parser does not know costs nothing but
the attempt.

Then "kirit" / "введи" with those invoices in the chat is a job of the program too (`didox_files`): the ones addressed to this
company become receipts and received invoices (`propose_didox_invoices`), the ones it issued become sales
(`propose_didox_sales`), each on its card; a document that is neither the company's receipt nor its sale (another company's, or an
INN misread) leaves the message to the model. A message that names a period of Didox ("Didox 2024 kirit") still reads Didox itself.

Care taken so that an accepted read cannot lose or double an invoice: a file with more than one invoice (or the same one on every
page) is not read at all; a picture whose unit is missing or unclear goes to the model (the unit must be a cell of its own where
the text keeps columns, so a name ending in "л" is not taken for the unit); every word with a letter that OCR is unsure of
counts, units included; a picture is given 30 s and a failed worker is replaced, not kept; only the first three page-sized
pictures of a message are tried; the id of an invoice read from a file covers seller, number, date, buyer and every line, an
invoice that is the same as a Didox one (seller, number, day, total) is that one, and several documents of one seller's number
each get a key of their own. "Kirit" with invoices in the chat uses each side's documents only (receipts for those addressed
to the company, sales for those it issued; "sotuv" or "kirim" in the message names one side), leaves a document that is
neither, or the company's own to itself, to the model, is no request when said against ("kiritma", "не вводи"), and with a
statement in the chat too needs the message to name the invoices or the statement.

**Inside archives** (.zip, .rar, and archives in archives) the same reading applies to every PDF with a text layer and every
picture: an invoice that checks itself becomes a document of the chat (as Didox's own JSON does) and the model gets one summary of
them all, not the files; a file that is no invoice, or does not check itself, is sent to the model as before. Up to 300 invoices
are read out of the PDFs and pictures of one message, loose files and archives together (Didox's own JSON is cheap and not counted); a
PDF or picture past that is not opened and is named as not read. Pictures in archives get a larger share of OCR than loose ones (40
within 150 s all together; each attempt is held to the time left and charged for it, and the rest go to the model). A Stop ends the
reading at once, in the middle of a picture too. The same invoice as a Didox JSON is one document, and the Didox one is kept (it has
Didox's own id), whichever came first; the PDF copy with the same name as an XML is left out, as before, and one XML with one PDF of
another name is taken for a pair only when that PDF is no invoice of its own. Before this, a PDF invoice inside an archive was replaced by the summary
without becoming a document of the chat.

Not covered yet: scanned PDFs (a PDF with no text layer: its pages are not turned into pictures here, so the model reads it), invoices in Uzbek (Cyrillic or Latin) pictures (the Russian model reads their
letters badly, so they are refused by the unsure-word check and go to the model), forms whose table spans pages.

## What was asked, and no more (`period.ts`, `ai/claims.ts`)

A small request grew into a big one because the program did not read the period of the message and the model's tools defaulted to
the year. Now:

- **The period is read in the words accountants use** (`periodOf`): two dates, one date ("15.10.2026", "15 oktyabr", since it with
  "dan beri" / "с"), a month in Uzbek Latin or Cyrillic or Russian ("oktyabr", "октябрь", "oktyabrda"), a range of months, a quarter, today,
  yesterday, this and last month, week and year, a year. The year before a month ("2026 oktyabr") is not a day; a month still to come this
  year means last year's. No period named is `null`, never the year so far.
- **A job that reads Didox with no period named asks** ("Didox'ni qaysi davr uchun o'qiyin?", the program, no model) and goes on with the
  answer ("oktyabr"). The period of the last Didox read in this chat (a follow-up) still counts.
- **The model's reads of Didox are held to the period** (`guardPeriod`, `fetch_didox_documents` and the proposals that read Didox): the
  period named in the question, or last in this chat, is the frame; an end the model left out or put outside it is brought inside, and the
  result says so (`periodNote`). With no period named, a read of the year so far or of more than about a quarter is refused and the model is
  told to ask one short question; a read inside the last Didox read of the chat goes through. A follow-up ("ha", "давом эт") stays inside
  the period named before it (`framePeriod`).
- **"Done" that did not happen** (`claimsUnwritten`): when the question asked for a change, the answer says it was made, and no card ended
  in an entry in this question (`TraceBuilder.wrote`), the program adds a line saying nothing was written. A question about figures is never
  marked.
- The prompt says it in words too: do exactly what was asked, a request about one document is about that document, never read a period
  nobody named, say "entered" only when a card ended in an entry.

Found in a real chat (a sale written for a customer, then "make the draft in Didox"):

- **"Didoxga qoralama yarat" / "Didoxdan yubor" is not a reading of Didox.** A message with a draft or sending word (`OUTBOUND`) is
  never the job that enters Didox documents into 1C, from the words or from the small model; it goes to the model with the document.
  The small model's own dates are not taken for Didox jobs either: the period is the message's own, else the last read of the chat,
  else the program asks.
- **A message that asks to make a document is no report.** "...realizatsiya faktura yozib ber" with goods named is not `item_sales`.
- **"Enter this invoice" works on the invoices that message brought** (`chat.newDidox`), not on every invoice the chat has held.
- **A period answer is a short message that asks nothing else** (`periodAnswer`): "oktyabr", "2024"; "oktyabr, kiritma" and a message
  with a job of its own are new requests. A year-so-far read from before is not reused as a named period (`lastRead`).
- The model is told: no menu of next steps, a bare "ha" answers only what was asked, no bulk delete/post/send on a bare yes, and a card
  whose count differs from what was agreed is said so first.

## The engine's own database (seeded), so the model is only the small part

The work is split in tiers, the cheapest that can do it first:

1. **Seeded template library** (`packages/shared/src/seed-templates.ts`, put into the table when the server starts; an admin's
   edits are kept, an untouched seed follows the code). About 22 everyday questions in Russian, Uzbek and English, answered by
   a fixed 1C query and rendered by the program, **no model, no cost**: cash and bank balances, balance of any account,
   receivables and payables by counterparty, a counterparty's balance, stock balances, revenue, cost of sales, period
   expenses, sales and purchases by counterparty and in total, bank receipts and payments, unposted documents, documents
   marked for deletion, duplicate receipts, currency rates. Matching is strict (every word of one phrase and no other
   meaningful word), a query a configuration does not accept falls back to the model, every answer has "Ask AI anyway".
2. **Program workflows**: bank statements, taxes, terminals, Didox receipts and sales (see above).
3. **Knowledge and arithmetic tools**: `accounting_knowledge` (`packages/shared/src/knowledge.ts`) gives typical entries,
   formulas, procedures (month-end, VAT reconciliation with Didox, stock count, audit by query, bank reconciliation) and
   the tax reference in a few lines, found by the words of the question, with the account groups checked against **this
   base's chart**; `accounting_calc` does the arithmetic.
4. **Learned, not guessed**: the policy now carries **how the company books each kind of document** (the account pairs of
   its entries, last 12 months), so entries are copied from its own books.
5. **The model**: only what has no rule, with a **cost stop** (60 steps, 40 reads of 1C per question) so that nothing can
   run for an hour and use the day's limit.

The engine also learns new templates from finished questions (existing); the seed gives it a start on day one.

## Knowing the task before searching (`router.ts`)

A short message names a task but often not its object. A bare "проведи" / "proveden" / "o'tkaz" / "post them" used to
go to the model as it was, and the model searched all of 1C and Didox for what might need posting. Now the program
settles it first, with no model step:

1. **This chat made documents and left them unposted** (`chat.created`): the posting card is made at once.
2. **It made none**: one read (the seeded "unposted documents" query over the last two months) and the answer is a
   numbered list: _1. all unposted (15) · 2. only «Поступление…» (12) · 3. only «Реализация…» (3) · 4. another period or
   kind — say which_. The answer "2", "all", "да", "hammasi" or a word of the kind picks it (`readChoice`); the program
   then finds those documents and puts them on one card. Options expire after six hours; any other message drops them.
3. **Any other message** goes to the model with a "State of this chat" line (documents created and unposted, Didox
   documents and files in the chat), and the prompt rule _know the task before you read anything_: a message that names
   a task but not its object is answered by ONE question with 2–4 numbered options, never by a search of 1C and Didox;
   a question about 1C documents does not start with Didox, nor the reverse.

A message that names an object, a period, a counterparty or a number ("проведи реализации за сентябрь") is a real
request and goes to the model as before.

## Why entering a year of Didox took an hour, and what was done

A real session (Didox 2024 in Uzbek Cyrillic) took ~63 minutes: dozens of model steps at about a minute each, a read of
the whole year of Didox again at each step, and receipts that 1C would not post rebuilt step by step. Fixed:

- **The import effort is sticky.** `ENTRY_WORDS` knows Uzbek Cyrillic and Latin (дидок…, кўчирма, ҳисоб-фактура,
  кирит…) and, once a chat begins entering documents (a word or a file), `chat.entry` keeps every follow-up message
  ("ҳа", "давом эт") at the cheap import effort — before, only the first message was.
- **"Post them" means documents.** A counterparty or an item made on the way is no longer in `chat.created`; the
  invoices the program builds itself (received, issued) are, so a bare «проведи» posts them.
- **A read of Didox is reused for five minutes** per company, direction and period (`readDidox`).
- **1C's own reasons for not posting.** PlatformAPI 0.7.6 returns `POST_FAILED` with the messages 1C gave the user (a
  missing balance, an empty field) instead of a bare "write failed", so the card and the model can fix the cause at
  once. Update PlatformAPI from the app (the update button) to get it.

- **Receipts that 1C will post (PlatformAPI 0.7.7).** The builder takes the header and the line accounts from the
  company's posted receipts (this supplier's first). In a base with none it used to leave them empty, and 1C refused
  to post. Now the technical fields get the form's usual defaults (multiplicity and rate 1, advance offset
  "Автоматически", the contract's currency or 860, the only warehouse, settlement accounts from the contract or the
  standard 6010/4310), and the result says which were guessed (`defaults`). Right after saving, 1C's own
  `ПроверитьЗаполнение` runs and what it finds unfilled comes back as `notReady`; the card shows
  «NOT READY TO POST: …» and the model fixes the named fields in one card before «проведи». Line accounts are never
  guessed: they come from the company's earlier documents, `accountRules`, or are named by `notReady`.

## Engine first, model last (`engine-tasks.ts`)

A request the program can do is done by the program, with no model call and no tokens:
a bank statement, Didox receipts and sales, currency rates, balance and revaluation checks,
and a VAT or payroll figure asked in plain words. The answer is written in the accountant's
language (Uzbek, Russian, English). The model is called only for what the program cannot decide.

When the model is not available (`AI_BUDGET_EXCEEDED`, `AI_USER_DAILY_LIMIT`, `AI_QUESTIONS_LIMIT`,
`AI_DAILY_LIMIT`, `AI_QUOTA_EXCEEDED`, `AI_NOT_CONFIGURED`, `AI_OUT_OF_SERVICE`, `AI_PROVIDER_BILLING`,
`AI_UNAVAILABLE`) the question is answered from the knowledge base (`offlineAnswer`) instead of an error,
and the jobs above keep working unchanged.

Cost of the model steps that remain: a step is sent the earlier questions as question and answer only
(`history.ts`); tool calls, results and thinking of earlier questions are dropped from what is sent
(the stored chat is untouched), so a step costs the same on the hundredth question as on the second.

## The engine plan (PDF «Buxgalteriya dvigateli — To'liq qurish rejasi») and what is built

| Plan                      | Module                                                                       | In the code                                                                                               | State                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1 Foundations            | PlatformAPI, counterparty/INN, rates, dry-run                                | `PlatformAPI`, `bank/`, `currency/`, confirmation cards                                                   | existed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| P2 Decision centre        | `posting_rules`, five-step account choice, `operations` journal, corrections | `engine/posting-rules.ts`, `engine/journal.ts`, tool `posting_rules`, `LocalStore` (`engine` per company) | rule table (the plan's eight rows and the profit tax accrual) and the ladder built; the company's decisions are kept (`posting_rules set`, refused when the chart lacks an account) and the change is journaled as a correction; every job the program does is journaled. **Where the table decides:** the entries the program proposes itself (tax accrual) and, once the accountant has set a `purchase_goods` rule, the default account of received goods in Didox receipts. Documents copied from the company's own earlier documents (bank, sales, transfers) keep the account 1C books them with: the copy is the better source |
| P3 Tax                    | rates, benefits, profile, `tax.vat/turnover/accrue/calendar/registers`       | `engine/tax-tables.ts`, `engine/tax-accrual.ts`                                                           | VAT, profit, income, social, INPS rates by date; turnover tax has no rate in the table (asked of the adviser, never guessed); profit tax to accrue with the entry; VAT position by month from accounts 6410/4410; calendar of deadlines; 1C VAT registers against Didox. Every seeded rate and deadline is `approved: false` and the answers say so                                                                                                                                                                                                                                                                                   |
| P4 Receipts / sales       | Didox, ESF, documents                                                        | `didox/`, `propose_didox_*`                                                                               | existed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| P5 Stock                  | `stock.balance/check/cost/transfer/writeOff/semiFinished`                    | `engine/financial.ts`, `engine/stock-moves.ts`, `engine/stock-cost.ts`, tool `stock_movement`             | balance and checks; transfer and write-off with a check of every line against the balance, the document built from the base's own field names and shown on one card; the cost of an item's issues checked against the company's method (the accountant names it; never chosen); semi-finished balance (off when there is no production). `stock.receive` and `stock.issue` are the Didox receipts and sales; `stock.produce` (release of production from a bill of materials) is not built                                                                                                                                            |
| P6 Bank                   | `bank.import/classify/currency/internal/terminal/buildDocuments/reconcile`   | `bank/`, `engine/bank-reconcile.ts`                                                                       | the statement's closing balance against 1C's balance of that bank account (soums, or the currency of the account)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| P7 Financial result       | `result.*`                                                                   | `engine/financial.ts`, `engine/explain.ts`                                                                | revenue → net profit with the accounts of each line; what moved it, by the first analytic of the account, against the period before                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| P8 Balance                | `balance.*`                                                                  | `buildBalance`, `buildDebts`, `engine/aging.ts`                                                           | 1-shakl, the checks, debts by counterparty, aging by FIFO (0–30, 31–60, 61–90, over 90 days) with advances apart                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| P9 Decision centre in use |                                                                              | `engineRoute` in `assistant.ts`                                                                           | the jobs above are answered with no model                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| P10 Screens               |                                                                              | `renderer/src/screens/Reports.tsx`                                                                        | a Reports screen: company, report, period or day; tables, CSV for Excel, the same in words                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

Reports are asked in the chat in plain words, and the model is not called: «2024 yil moliyaviy natijasi», «foyda nega kamaydi»,
«2024-12-31 holatiga balans», «debitorlik», «muddati o'tgan debitorlik», «ombor qoldig'i», «soliqlarni hisobla 2026 yil», «soliq
kalendari», «Didox bilan 1C ni solishtir», «ko'chirma qoldig'ini 1C bilan solishtir» (also in Russian and English). The model's
tools are `financial_report`, `stock_movement` and `posting_rules`.

How the reports read 1C (`engine/reports.ts`): the balances from `РегистрБухгалтерии.Хозрасчетный.Остатки`, the turnovers from
the register's entries (`СчетДт`, `СчетКт`, `Сумма`, `Период`, `Активность`), debts, aging and stock by the first analytics, the
VAT registers from `Документ.СчетФактураПолученный` / `СчетФактураВыданный` with the incoming number, date and amount found from
the object's description. Accounts of three digits or fewer are off-balance and are left out; the accounts are read by their group
(first two digits) of the NSBU chart. **These queries are not yet verified on a real base**: a field a configuration names
differently comes back as 1C's own message in the answer, not as an empty report. The transfer and write-off documents
(`Документ.ПеремещениеТоваров`, `Документ.СписаниеТоваров`) are built the same way: a field the base does not have is named with the
fields it does have.

### Trying it on a real base (the laptop)

1. «2024 yil moliyaviy natijasini ko'rsat»: compare revenue, cost and net profit with 1C's «Финансовые результаты».
2. «2024-12-31 holatiga balans ko'rsat»: assets and liabilities against 1C's balance; the line "Balans tengligi" must say it closes.
3. «debitorlik qarzlarini ko'rsat», «kreditorlik qarzlarini ko'rsat»: against the account cards 40xx / 60xx.
4. «ombor tovar qoldig'ini ko'rsat»: against the stock turnover-balance statement.
5. «1 000 000 so'm dan QQS hisobla»: 12%, with the note that the table is not yet confirmed.
6. «soliqlarni hisobla 2026 yil», «soliq kalendari»: profit tax and VAT against the declarations; the deadlines are a seed to be confirmed.
7. «muddati o'tgan debitorlik»: the ages against the account cards 40xx.
8. The Reports screen (left menu): the same reports as tables, and «Save as CSV».

## What the 1C manual (380 pages, Uzbek) taught the engine

The manual describes the Uzbek 1C:Бухгалтерия 8 configuration («VENKON: Ҳўжалик ҳисоби бухгалтерияси»). What was taken from it:

- **The month closing moves the P&L accounts every month.** «Закрытие месяца» runs 13 regulated operations in four groups: the document-sequence control; depreciation of fixed assets and amortization of intangibles; currency revaluation (9540 gain, 9620 loss); the correction of the cost of items; the write-off of deferred expenses; the retail markup (2980); the closing of 20, 23, 25 and the cost of output; **the closing of 90, 91, 93, 94, 95, 96, 97, 98 to 9910 every month**; the set-off of advances (taxes, counterparties, accountable persons); and, at the year's end, the balance reformation (9910 to retained earnings).
  **Consequence for the reports** (`engine/reports.ts`): the turnovers of 90–98 of a closed month include the closing entries and net to nothing, so the financial result is read from the entries that do **not** touch 99xx. The figures are the same before and after the closing. The balance carries the profit of the open year from the 9xxx accounts as a whole (it sits on 9910 after the closing).
- **93 is other operating income** (9300 «Прочие доходы от основной деятельности»), not an expense: 92 and 93 count by their own side (credit less debit).
- **2980 «Торговая наценка»** is a credit balance against the goods of a retail point: left out of the stock reports (it is not negative stock).
- **Cost methods**: the average cost or FIFO, each organization on its own in its accounting policy. LIFO is not among them (removed from the Reports screen and from `stock_cost`).
- **Document names** (checked for `stock_movement`): «Перемещение товаров», «Списание товаров» (its operations: Товары, продукция, Оборудование, Возврат с ответ. хранения), «Оприходование товаров», «Инвентаризация товаров на складе» (a surplus or a shortage is entered as «Оприходование» or «Списание» from it).
- **No rates in the manual**: tax rates are registers filled by the user, which agrees with keeping them in tables, never in code.
- **The accountant's calendar** («Календарь бухгалтера») is built into the configuration from its own data; reading it from the base instead of the seed in `tax-accrual.ts` is possible once its object name is known on a real base.
- Knowledge-base entries added: how 1C closes the month, why a closed month's 9xxx look empty, retail markup, cash documents (5015, 5025), where each operation is entered (documents and menus), the standard reports and what each shows, the accountant's calendar and the regulated reports.

**One caution.** The bank documents of the manual's configuration are «Платежное поручение исходящее / входящее» and «Платежный ордер на списание / на поступление денежных средств»; the bank engine works with «Поступление на расчетный счет» and «Списание с расчетного счета», which is what the base used in the real runs has. If a base uses the other names, the bank engine has to be given them: say which configuration the company's base is (Справка → О программе).

## Not done

- Tax payments for quarterly or yearly taxes keep the template's period unless the purpose names one.
- Pairing the two legs of a conversion between a soum and a currency account (different amounts, a rate) to enter it as a conversion document: it is reported with the reason.
- Verified only against a fake 1C: the defaults of 0.7.7 and `ПроверитьЗаполнение` need the first real run.
- Everything that copies the company's earlier documents (transfers, conversions in soums, sales, currency payments) was verified against a fake 1C: the attribute names of the real configuration decide the first real run.

## Knowledge completion (Technical Design "Accounting engine - knowledge completion")

The design fills the engine from six books in phases A–G, each ending on a gate. What is built, and what waits:

**Built (phase C, with the schemas it needs)**

- `packages/shared/src/entry-catalog.ts`: the schemas (`AccountSpec`, `EntryLine`, `EntryRule`, ten families, the status `parsed | checked | wired | company`),
  `knownPair` (a pair is known at four digits, `near` at three, or unknown) and `mayDecide` (only `checked` and above decide an account).
- `packages/shared/src/entry-rules.ts`: the curated rules. The 16 operations of the decision centre, each with its row in the book B1 (page and number as the
  design gives them), cash from the bank in both variants (through 5710, and direct, p120 #18: the one rule with no book row, a recorded exception), and the
  rows of the families the engine has no rule for yet (cost of sales, materials, fixed assets, depreciation, loans, dividends, production, payroll, other
  taxes) as `parsed`: known pairs for the entry check, never used to decide.
- `engine/posting-rules.ts`, the ladder: the company's own rule; then the company's history when one way of booking dominates (3 times and 80%) **and its pair is
  a known pair of the catalog**; then the general rule; then the AI; then the accountant. A habit the book never uses is not followed silently: the general
  rule is proposed with the difference shown and `needsApproval`. A history that books the same way as the rule leaves the rule standing. An account the
  company's chart lacks is never used silently. The existing tests pass unchanged.
- C1 fixed in the knowledge base: the VAT of a sale is Дт 4010 Кт 6410 (it said Дт 9020 Кт 6410).
- Checks K2–K6 as tests (`entry-catalog.test.ts`, `posting-ladder.test.ts`): schema, every rule has a book row or a recorded reason, the 16 general rules are
  covered by the catalog, the knowledge text agrees with the rules, the ladder, no number in the data.

**Waiting**

- Phase A (K1, the parse proof of the 3000-entries book B1, the 487 rows not recovered, `scripts/import-b1.py`, `entries-b1.json`, `chart-nsbu.json`):
  needs the book itself, which is not in the repository. Until it is read, the catalog holds only the rows the design cites.
- C3 (budget accounts from the company's chart and earlier tax documents, 6410 only as the last default): waits for open decision 4 (does the engine ask
  when the chart has several 64xx accounts and there is no history?). `TAX_ACCOUNT` in `bank/tax.ts` is unchanged.
- Phase B (read the chart and the operation-type enumeration from a test base), E and F (conversion split fixtures, production, depreciation) need a 1C base
  the engine may write to (open decision 5).
- Phase D (payroll, alimony, loans, dividends, accountable persons) and G (the entry check over a period): each is a workflow with its own rule and fixture;
  `NOT_PLAIN` in `bank/scaffold.ts` stays until then.

## What the model says is checked, not shown as it comes

- The model's text is held until its step ends (for every question). A step that goes on to call a tool
  is narration ("I will create the document…") and is dropped; the final step is shown after the check: if it says a change was made and no
  card ended in an entry, the sentences that say so are left out (`withoutDoneClaims`) — also from what the model reads of its own answer
  later — and the program's line says that nothing was written.
- The model's progress notes between tool calls are not shown. The steps (tool lines, cards) tell what was done; the same step repeated
  ("calculating: vat" twelve times) is one line.

## The standing order of work (`flow.ts`)

A bank statement is worked in one order: the statement is attached → its payments are entered into 1C → for the customers that need it
(the accountant chooses) a sale is made and posted → the invoice is written from each posted sale and posted → a draft of each invoice is
made in Didox (never signed or sent by the program). The program knows where a chat is from what the chat did (`created`, `posted`,
`bankDone`, `didoxDrafts`) and puts one line in the "State of this chat" the model reads: what is done and the next step. The model does
only that step, when the accountant asks to go on, and names the next one in a line; a request for a later step is answered by the earlier
step first, for the same documents. Steps 3–5 are only for the customers the accountant chose; if not said, the model asks once with the
list of customers and their payment sums.

The order applies to a chat with a statement attached, or one that made a sale (an invoice or a draft alone is another task). The statement
step counts as done when the statement was read and judged against 1C (what 1C already held counts); the line says how many rows this chat
did not enter. An invoice made from a sale is remembered as made and unposted; a sale created already posted is remembered as posted.
The line is a hint to the model, not a gate: a bare "проведи" still posts what the chat created.
