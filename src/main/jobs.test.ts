import { expect, it } from "vitest";
import { Jobs } from "./jobs";
import { Deck, relevant, wire } from "./deck";
import { Store } from "./store";
function setup() {
  const s = new Store(":memory:");
  const tab = { id: "tab", owner: "bot", agent: "codex", state: "idle" };
  const calls: any[] = [];
  const r: any = { tab, seq: 6, state: "working" };
  const d = new Deck(async (cmd, a) => {
    calls.push({ cmd, ...a });
    switch (cmd) {
      case "list_tabs":
        return { tabs: [tab] };
      case "send":
        return { expect_seq: 7 };
      default:
        return r;
    }
  });
  return { s, tab, calls, r, j: new Jobs(s, d) };
}
it("完了通知は同じ番号を一度だけ保存", async () => {
  const { j, r, s } = setup();
  await j.start("bot", "調査");
  Object.assign(r, { state: "done", seq: 7, answer: "結果" });
  await j.poll("bot");
  await j.poll("bot");
  expect(s.history("bot").map((m) => m.text)).toEqual(["調査", "【完了】結果"]);
});
it("選択肢の差し替えと担当変更を拒否", async () => {
  const { j, r, s, tab, calls } = setup();
  await j.start("bot", "調査");
  Object.assign(r, { state: "waiting", options: [{ label: "A", n: 1 }] });
  await j.poll("bot");
  const data = JSON.parse(s.one("select data from cards").data);
  r.options[0].label = "B";
  await expect(j.choose("bot", data, 0, "")).rejects.toThrow();
  tab.owner = "other";
  await expect(j.stop("bot")).rejects.toThrow();
  expect(calls.some((c) => ["choose", "press_keys"].includes(c.cmd))).toBe(
    false,
  );
});
it("無関係なイベントを除外", () => {
  for (const event of ["test", "server_started", "auto_yes"])
    expect(relevant({ event, state: "done" })).toBe(false);
});
it("破壊的な依頼は送らない", async () => {
  const { j, calls } = setup();
  await expect(j.start("bot", "git push")).rejects.toThrow();
  expect(calls.some((c) => c.cmd === "send")).toBe(false);
});
