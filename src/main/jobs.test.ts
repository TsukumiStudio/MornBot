import { expect, it } from "vitest";
import { Jobs } from "./jobs";
import { Deck, relevant, SendRefused } from "./deck";
import { Store } from "./store";
function setup() {
  const s = new Store(":memory:");
  s.run("INSERT INTO bindings VALUES('bot','tab','bot','tab')");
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
it("別件だけ初期化し、待機復帰後に依頼する", async () => {
  const { j, tab, calls } = setup();
  tab.state = "done";
  const before = j.d.call;
  j.d.call = async (cmd, a) => {
    if (a?.text === "/clear") tab.state = "idle";
    return before(cmd, a);
  };
  await j.start("bot", "調査", true);
  const sends = calls.filter((c) => c.cmd === "send");
  expect(sends).toHaveLength(2);
  expect(sends[0].text).toBe("/clear");
  expect(sends[1].text).toContain("通知は完了と質問のみ");
  expect(sends[1].request_id).not.toBe(sends[0].request_id);
  expect(sends[1].force).not.toBe(true);
});
it("作業中のタブを初期化しない", async () => {
  const { j, tab, calls, s } = setup();
  tab.state = "working";
  await expect(j.start("bot", "調査", true)).rejects.toThrow();
  expect(s.one("SELECT count(*) n FROM jobs").n).toBe(0);
  expect(calls.some((c) => c.cmd === "send")).toBe(false);
});
it("停止は該当タブの Esc に限定", async () => {
  const { j, calls } = setup();
  await j.start("bot", "調査");
  await j.stop("bot");
  expect(calls.filter((c) => c.cmd === "press_keys")).toEqual([
    { cmd: "press_keys", tab: "tab", keys: "\u001b" },
  ]);
});
it("送信後に応答が欠落した場合は同じタブへの再送を止める", async () => {
  const { j, s } = setup();
  const call = j.d.call;
  j.d.call = async (cmd, a) => {
    if (cmd === "send") throw Error();
    return call(cmd, a);
  };
  await j.start("bot", "調査");
  expect(s.one("SELECT state FROM jobs").state).toBe("unknown");
  await expect(j.start("bot", "再送")).rejects.toThrow();
});
it("更新済みの質問と認証待ちから古い回答欄を除く", async () => {
  const { j, s, r } = setup();
  await j.start("bot", "調査");
  Object.assign(r, { state: "waiting", options: [{ label: "A", n: 1 }] });
  await j.poll("bot");
  r.options[0].label = "B";
  await j.poll("bot");
  const pending = () =>
    s.rows("SELECT options FROM cards WHERE answer IS NULL");
  expect(pending()).toEqual([{ options: '["B"]' }]);
  r.state = "auth_required";
  await j.poll("bot");
  expect(pending()).toEqual([]);
});

it("待機確認の直後に mdeck が拒否したら、再試行を妨げる追跡を残さない", async () => {
  const { j, s } = setup();
  const call = j.d.call;
  j.d.call = async (cmd, a) => {
    if (cmd === "send") throw new SendRefused("作業中");
    return call(cmd, a);
  };
  await expect(j.start("bot", "調査")).rejects.toThrow("作業中");
  expect(s.one("SELECT count(*) n FROM jobs").n).toBe(0);
  expect(s.history("bot")).toEqual([]);
  j.d.call = call;
  await j.start("bot", "調査");
  expect(s.one("SELECT state FROM jobs").state).toBe("working");
});
