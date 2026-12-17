import { expect, it } from "vitest";
import type { Card, Message } from "../api";
import { canReply, conversation, canUseGemini, matchesSearch } from "./chat";

const question: Card = {
  id: 7,
  bot: "B",
  prompt: "配色は？",
  answer: null,
  options: ["緑", "白"],
  kind: "chat",
};
const messages: Message[] = [
  { id: 10, text: "相談", role: "user", time: 1 },
  { id: 11, text: question.prompt, role: "model", time: 1 },
  { id: 12, text: "緑", role: "user", time: 1 },
];
it("同じ時刻でも元の発言にだけ選択肢が付き、既読の質問も重複しない", () => {
  const card = { ...question, messageId: 11 };
  for (const answer of [null, "緑"]) {
    const { rows, archived } = conversation(messages, [{ ...card, answer }]);
    expect(rows.map((r) => r.message)).toEqual(messages);
    expect(rows.map((r) => r.card?.id)).toEqual([undefined, 7, undefined]);
    expect(archived).toEqual([]);
  }
});
it("旧版や直近の履歴から外れた未回答もチャット末尾で回答できる", () => {
  const older = { ...question, id: 5, messageId: 3 };
  const answered = { ...question, id: 4, answer: "白" };
  const { rows, archived } = conversation(messages, [
    question,
    older,
    answered,
  ]);
  expect(rows.slice(-2)).toEqual([{ card: older }, { card: question }]);
  expect(archived).toEqual([answered]);
});
it("mdeck の選択式やキー入力不可の質問に自由入力を出さない", () => {
  expect(canReply(question)).toBe(true);
  const choice = { ...question, kind: "choice" };
  expect(canReply(choice)).toBe(false);
  expect(canReply({ ...choice, options: [], canReply: false })).toBe(false);
  expect(canReply({ ...choice, options: [], canReply: true })).toBe(true);
});

it("有料 API の有効化を送信時に確認できるのはホストの会話だけ", () => {
  const saved = { key: true, enabled: false };
  expect(canUseGemini(saved, false)).toBe(true);
  expect(canUseGemini(saved, false, "chat")).toBe(true);
  expect(canUseGemini(saved, true)).toBe(false);
  expect(canUseGemini(saved, false, "dispatch")).toBe(false);
  expect(canUseGemini(saved, false, "operation")).toBe(false);
  expect(canUseGemini({ key: false, enabled: false }, false)).toBe(false);
  expect(canUseGemini({ key: true, enabled: true }, true, "dispatch")).toBe(
    true,
  );
});

it("エージェントとタブは全角・半角、英字の大小と前後の空白を区別せずに探せる", () => {
  expect(matchesSearch("MornBot", "  ｍＯｒＮ  ")).toBe(true);
  expect(matchesSearch("イラスト制作 Claude Code", "ｲﾗｽﾄ")).toBe(true);
  expect(matchesSearch("制作 Codex", " ＣＯＤＥＸ ")).toBe(true);
  expect(matchesSearch("企画相談", "   ")).toBe(true);
  expect(matchesSearch("制作 Codex", "Claude")).toBe(false);
});
