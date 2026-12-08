/**
 * Asking the small model which job a message names (see RouteDecision in shared): one short call, no tools of ours, no
 * 1C. What comes back is only a decision; the app checks it (taskFromRoute) and does the job itself. Any failure, a slow
 * answer or a decision that does not fit is the same as no decision: the message goes to the large model as before.
 */
import { type AiChatInput, RouteDecision } from "@platform/shared";

/** The wait for the decision: a slow router must not cost more than it saves. */
export const ROUTE_TIMEOUT_MS = 8000;
/** After a failure the router is left alone for this long (a server that does not know it, a bad connection). */
export const ROUTE_PAUSE_MS = 5 * 60_000;

/** A message worth a decision: a few words, not a pasted document, nothing attached. */
export function worthRouting(question: string, hasFiles: boolean): boolean {
  if (hasFiles) return false;
  const text = question.trim();
  if (text.length > 600) return false;
  const words = text.split(/\s+/).filter(Boolean).length;
  return words >= 3 || /\d/.test(text);
}

/** What the router is told: today's date (for "last month"), what the chat holds, the message. */
export function routeInput(
  company: string,
  question: string,
  state: { today: string; bankStatements: number; didoxDocuments: number },
): AiChatInput {
  const holds = [
    state.bankStatements > 0
      ? `${state.bankStatements} bank statement(s) attached`
      : "no bank statement attached",
    state.didoxDocuments > 0 ? "Didox documents read in this chat" : "",
  ].filter(Boolean);
  return {
    company,
    kind: "route",
    messages: [
      {
        role: "user",
        content: `Today: ${state.today.slice(0, 10)}\nChat: ${holds.join("; ")}\nMessage: ${question.trim()}`,
      },
    ],
  };
}

/** The decision in a finished turn: the `route` tool call, as the schema allows it; null when there is none. */
export function decisionOf(content: readonly unknown[]): RouteDecision | null {
  for (const block of content) {
    const b = block as { type?: unknown; name?: unknown; input?: unknown };
    if (b.type !== "tool_use" || b.name !== "route") continue;
    const parsed = RouteDecision.safeParse(b.input);
    return parsed.success ? parsed.data : null;
  }
  return null;
}
