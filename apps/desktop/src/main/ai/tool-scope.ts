/**
 * Which specialist tools a question is offered (see TOOL_GROUPS): the definitions of all of them are re-read at every model
 * step, so a question about balances or a report does not carry the tools of Didox, bank statements, customs declarations
 * and attached files. A group is offered when the message or the chat shows the task; the model can also ask for one
 * with `load_tools`.
 */
import { TOOL_GROUPS, TOOL_GROUP_NAMES, type AiMessage, type ToolGroup } from "@platform/shared";

import type { StoredChat } from "../chats.js";

const norm = (text: string) =>
  text
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[‘’`ʻʼ]/g, "'");

/** The words of a task, as the accountants write them (Russian, Uzbek in Cyrillic and Latin, English). */
const WORDS: Record<ToolGroup, RegExp> = {
  didox:
    /(didox|дидок|эсф|esf|фактур|faktura|invoice|счет[-\s]?фактур|hisob[-\s]?faktura|ҳисоб[-\s]?фактура|хисоб[-\s]?фактура)/u,
  bank: /(выписк|vypiska|ko'?chirma|кўчирма|кучирма|bank statement|statement|1c\s*dan\s*bank)/u,
  gtd: /(гтд|gtd|bojxona|божхона|таможен|customs|декларац|deklaratsiya)/u,
  files: /(файл|fayl|прикреп|attach|biriktir|\.xlsx|\.pdf|\.xml|\.zip|\.rar)/u,
};

const GROUP_OF = new Map<string, ToolGroup>(
  TOOL_GROUP_NAMES.flatMap((group) => TOOL_GROUPS[group].map((tool) => [tool as string, group] as const)),
);

/** The groups the tools (and `load_tools` calls) of the last messages of the chat belong to: the same work goes on. */
function groupsUsedLately(messages: AiMessage[]): ToolGroup[] {
  const groups = new Set<ToolGroup>();
  for (const message of messages.slice(-30)) {
    if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const block of message.content) {
      const use = block as { type?: string; name?: string; input?: { groups?: unknown } };
      if (use.type !== "tool_use" || !use.name) continue;
      const group = GROUP_OF.get(use.name);
      if (group) groups.add(group);
      if (use.name === "load_tools" && Array.isArray(use.input?.groups))
        for (const g of use.input.groups)
          if (TOOL_GROUP_NAMES.includes(g as ToolGroup)) groups.add(g as ToolGroup);
    }
  }
  return [...groups];
}

/** A message this short, with no task in it, goes on with the work of the chat. */
const FOLLOW_UP_CHARS = 80;

export function initialToolGroups(
  question: string,
  chat: Pick<StoredChat, "didox" | "bank" | "tables" | "gtd" | "entry" | "messages">,
  hasFiles: boolean,
): Set<ToolGroup> {
  const t = norm(question);
  const groups = new Set<ToolGroup>(TOOL_GROUP_NAMES.filter((group) => WORDS[group].test(t)));
  if (hasFiles || (chat.tables?.length ?? 0) > 0) groups.add("files");
  if ((chat.didox?.length ?? 0) > 0) groups.add("didox");
  if ((chat.gtd?.length ?? 0) > 0) groups.add("gtd");
  if ((chat.bank?.length ?? 0) > 0) {
    groups.add("bank");
    groups.add("files");
  }
  // A chat that has begun entering documents, or has just used these tools, goes on with them for a short follow-up
  // ("ҳа", "давом эт"); a long message that names no task is a new question and starts light.
  if (t.trim().length <= FOLLOW_UP_CHARS) {
    if (chat.entry) for (const group of ["didox", "bank", "files"] as const) groups.add(group);
    for (const group of groupsUsedLately(chat.messages)) groups.add(group);
  }
  return groups;
}
