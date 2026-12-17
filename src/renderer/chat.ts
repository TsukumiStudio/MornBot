import type { Card, Message, Snapshot } from "../api";

export function conversation(messages: Message[], cards: Card[]) {
  const byMessage = new Map<number, Card>();
  for (const c of cards) if (c.messageId) byMessage.set(c.messageId, c);
  const rows: { message?: Message; card?: Card }[] = messages.map((message) => {
    const card = message.id ? byMessage.get(message.id) : undefined;
    if (message.id) byMessage.delete(message.id);
    return { message, card };
  });
  // 旧版と表示範囲外の質問にも、元の ID で回答できるようにする。
  const archived: Card[] = [];
  for (const card of [...cards].reverse()) {
    if (card.messageId && !byMessage.has(card.messageId)) continue;
    if (card.answer === null) rows.push({ card });
    else archived.push(card);
  }
  return { rows, archived };
}

export function canReply(card: Card) {
  return card.canReply ?? (card.kind !== "choice" || !card.options.length);
}

export function canUseGemini(
  { key, enabled }: Pick<Snapshot, "key" | "enabled">,
  remote: boolean,
  kind = "chat",
) {
  // ホストでは通常の会話に限り、送信時に有料 API の有効化を確認できる。
  return key && (enabled || (!remote && kind === "chat"));
}

export function matchesSearch(label: string, query: string) {
  return label
    .normalize("NFKC")
    .toLowerCase()
    .includes(query.trim().normalize("NFKC").toLowerCase());
}
