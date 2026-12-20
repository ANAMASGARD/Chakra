import type { Turn } from "./session";

type Draft = Pick<Turn, "speaker" | "content">;
type Caption = Draft | { turn: Turn };

export function readCaption(payload: Uint8Array): Caption | null {
  if (payload.byteLength > 14000) return null;
  try {
    const message = JSON.parse(new TextDecoder().decode(payload));
    const row = message.turn ?? message;
    if (
      !["candidate", "interviewer"].includes(row.speaker) ||
      typeof row.content !== "string"
    )
      return null;
    if (!("turn" in message))
      return { speaker: row.speaker, content: row.content };
    if (
      typeof row.id !== "string" ||
      typeof row.complete !== "boolean" ||
      !Number.isFinite(row.start) ||
      !Number.isFinite(row.end)
    )
      return null;
    return { turn: row };
  } catch {
    return null;
  }
}

export function mergeTurns(saved: Turn[], incoming: Turn[]) {
  const ids = new Set(saved.map((t) => t.id));
  return [...saved, ...incoming.filter((t) => !ids.has(t.id))];
}
