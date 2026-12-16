/**
 * Saved assistant chats, on this PC only. One encrypted file per chat (what the model saw, and
 * what the window showed) plus an encrypted list per company, in the user profile. They hold the
 * company's figures and the attached files, so they go through SecretBox like the 1C passwords.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { AiMessage } from "@platform/shared";

import type { ChatSummary } from "../shared/ipc.js";
import type { ChatEntry } from "../shared/transcript.js";
import type { SecretBox } from "./store.js";
import type { DidoxDocument } from "./didox/document.js";
import type { BankStatement } from "./bank/statement.js";
import type { GtdFile } from "./gtd/pages.js";
import type { PendingChoice } from "./router.js";
import type { TableFile } from "./tables.js";

/** Older chats beyond this many per company are deleted. */
export const MAX_CHATS = 200;

export interface StoredChat extends ChatSummary {
  companyId: string;
  /** The conversation as the model sees it, sent back every turn. */
  messages: AiMessage[];
  entries: ChatEntry[];
  /** Spreadsheets and CSV files attached to this chat, whole, for read_attachment. */
  tables?: TableFile[];
  /** Didox documents read from the files attached to this chat, whole, for propose_didox_invoices. */
  didox?: DidoxDocument[];
  /** Keys of the Didox documents already entered into 1C from this chat. */
  didoxDone?: string[];
  /** Keys of the company's own Didox documents already entered into 1C as sales from this chat. */
  salesDone?: string[];
  /** The period of the last Didox read in this chat, so that a follow-up with no period means the same one. */
  didoxPeriod?: { from: string; to: string };
  /** Bank statements read from the files attached to this chat, whole, for propose_bank_payments. */
  bank?: BankStatement[];
  /** Payments already entered into 1C from this chat, as "file#row". */
  bankDone?: string[];
  /** Customs declarations (GTD) found among the PDFs of this chat: the footers and item texts, for gtd_declaration. */
  gtd?: GtdFile[];
  /** Invoices this chat made in Didox as drafts: "number|date|buyer INN" and the draft's id. */
  didoxDrafts?: { key: string; id: string }[];
  /** Documents this chat created in 1C and left unposted: what "post them" means. */
  created?: CreatedDocument[];
  /** Entering documents (Didox, a statement, files) began in this chat: its next steps run at the import effort too. */
  entry?: boolean;
  /** The options the app offered for a short message, waiting for the answer ("2", "all", a kind of document). */
  pending?: PendingChoice;
  /** The program asked for which period to read Didox (the message named none): the job waits for the answer. */
  askedPeriod?: { job: "didox_in" | "didox_sales"; at: string };
  /** The attached statement was read and judged against 1C (what 1C already held counts): the statement step of the standing order. */
  bankRun?: boolean;
  /** Documents this chat created and then posted: where the chat is in the standing order of work (flow.ts). */
  posted?: CreatedDocument[];
  /** The invoices the last message brought (keys), so that "enter this one" works on them and not on all the chat holds. */
  newDidox?: string[];
  /** The period the accountant last named in this chat: what the reads of a follow-up ("давом эт", "ҳа") stay inside. */
  framePeriod?: { from: string; to: string };
}

export interface CreatedDocument {
  object: string;
  ref: string;
  presentation: string;
}

// Ids become file names: only UUIDs, so no id can point outside the chats folder.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ChatStore {
  constructor(
    private readonly dir: string,
    private readonly secrets: SecretBox,
  ) {}

  list(companyId: string): ChatSummary[] {
    return this.read<ChatSummary[]>(this.indexFile(companyId)) ?? [];
  }

  load(companyId: string, chatId: string): StoredChat | null {
    return this.read<StoredChat>(this.chatFile(companyId, chatId));
  }

  save(chat: StoredChat): void {
    this.write(this.chatFile(chat.companyId, chat.id), chat);
    const summary: ChatSummary = {
      id: chat.id,
      title: chat.title,
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
    };
    const list = [summary, ...this.list(chat.companyId).filter((c) => c.id !== chat.id)];
    for (const old of list.splice(MAX_CHATS)) rmSync(this.chatFile(chat.companyId, old.id), { force: true });
    this.write(this.indexFile(chat.companyId), list);
  }

  delete(companyId: string, chatId: string): void {
    const file = this.chatFile(companyId, chatId);
    this.write(
      this.indexFile(companyId),
      this.list(companyId).filter((c) => c.id !== chatId),
    );
    rmSync(file, { force: true });
  }

  /** All chats of a company, when the company is removed from the app. */
  deleteCompany(companyId: string): void {
    rmSync(this.companyDir(companyId), { recursive: true, force: true });
  }

  private companyDir(companyId: string): string {
    if (!UUID.test(companyId)) throw new Error("Bad company id");
    return join(this.dir, companyId.toLowerCase());
  }

  private indexFile(companyId: string): string {
    return join(this.companyDir(companyId), "chats.enc");
  }

  private chatFile(companyId: string, chatId: string): string {
    if (!UUID.test(chatId)) throw new Error("Bad chat id");
    return join(this.companyDir(companyId), `${chatId.toLowerCase()}.enc`);
  }

  private read<T>(file: string): T | null {
    if (!existsSync(file)) return null;
    try {
      return JSON.parse(this.secrets.decrypt(readFileSync(file, "utf8"))) as T;
    } catch {
      return null; // written by another Windows user, or damaged: as if it were not there
    }
  }

  private write(file: string, value: unknown): void {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, this.secrets.encrypt(JSON.stringify(value)));
    renameSync(tmp, file); // never leave a half-written file
  }
}
