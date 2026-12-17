import { afterEach, it, expect, vi } from "vitest";
import {
  writeFileSync,
  statSync,
  readFileSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { Store } from "./store";
import { Deck } from "./deck";
import { Runtime } from "./runtime";
import { key, saveKey, charge, flash, pro, declarations } from "./agent";
const roots: string[] = [];
function setup() {
  const root = mkdtempSync(join(tmpdir(), "morn-test-"));
  roots.push(root);
  const db = new Store(":memory:");
  const call = vi.fn(async (cmd: string, _args?: any): Promise<any> =>
    cmd === "list_tabs" ? { tabs: [] } : { inputs: [] },
  );
  const rt = new Runtime(db, root, new Deck(call));
  rt.enabled = true;
  db.run("INSERT INTO bots VALUES('B')");
  return { db, rt, call, root };
}
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
it("ツール数と価格を固定", () => {
  expect(declarations).toHaveLength(17);
  expect(charge(flash, 8000, 400, 6000)).toBe(1780);
  expect(charge(pro, 8000, 400, 0, true)).toBe(7500);
});
it("同じ bot の連続実行と全体停止で予約を拒否", () => {
  const { rt } = setup();
  for (let i = 0; i < 10; i++) rt.ai.reserve("B", flash);
  expect(() => rt.ai.reserve("B", flash)).toThrow();
  rt.s.set("paused", "1");
  expect(() => rt.ai.reserve("MornBot", flash)).toThrow();
});
it("定時処理は無変化時に起動せず、未回答があれば再掲", async () => {
  const { rt, db } = setup();
  const infer = vi.spyOn(rt, "infer").mockResolvedValue();
  db.run(
    "INSERT INTO routines(bot,cron,prompt) VALUES('B','0 8,20 * * *','報告')",
  );
  await rt.tick(1);
  await rt.tick(1);
  expect(infer).not.toHaveBeenCalled();
  db.add("B", "依頼", "user");
  await rt.tick(1);
  await rt.tick(1);
  expect(infer).toHaveBeenCalledTimes(1);
  db.ask("B", "chat", "質問", ["A"]);
  await rt.tick(1);
  expect(infer).toHaveBeenCalledTimes(2);
});
it("記録は担当内に限り他者からは読取のみ", async () => {
  const { rt, root } = setup();
  await rt.tool(
    "B",
    {
      name: "write_record",
      args: { filename: "notes.md", content: "決定", bot_name: "MornBot" },
    },
    0,
  );
  expect(rt.record("B", "notes.md")).toContain("決定");
  expect(() => rt.record("B", "../notes.md")).toThrow();
  symlinkSync(root, join(root, "bot-records", "B", "bad.md"));
  expect(() => rt.record("B", "bad.md", "追記")).toThrow();
});
it("別担当や重複イベントは無視し本文はタブから取得", async () => {
  const { db, rt, call } = setup();
  db.run("INSERT INTO bindings VALUES('B','x','B','tab')");
  db.run("INSERT INTO jobs VALUES('B','x','req',2,'working')");
  const tab = { owner: "B", id: "x", agent: "codex" };
  const event = { event: "state", state: "done", tab, answer: "偽" };
  call.mockImplementation(async (cmd) =>
    cmd === "list_tabs"
      ? { tabs: [tab] }
      : { tab, state: "done", seq: 2, answer: "正" },
  );
  await rt.event({ ...event, tab: { ...tab, owner: "C" } });
  expect(call).not.toHaveBeenCalled();
  await Promise.all([rt.event(event), rt.event(event)]);
  expect(db.history("B").map((m) => m.text)).toEqual(["【完了】正"]);
});
it("保留連絡と即時連絡を分け、連鎖上限を設ける", async () => {
  const { rt } = setup();
  const fn = vi.spyOn(rt, "infer").mockResolvedValue();
  const args = { target_bot_id: "B", message: "共有", priority: false };
  await rt.tool("MornBot", { name: "send_to_agent", args }, 1);
  expect(fn).not.toHaveBeenCalled();
  args.priority = true;
  await rt.tool("MornBot", { name: "send_to_agent", args }, 1);
  expect(fn).toHaveBeenCalledTimes(1);
  await expect(
    rt.tool("MornBot", { name: "send_to_agent", args }, 5),
  ).rejects.toThrow();
});
it("共有キャッシュを再利用し、チャットから依頼承認カードまでつなぐ", async () => {
  const { rt, call, db } = setup();
  rt.ai.credential = () => "test-only";
  const create = vi.fn().mockResolvedValue({
    name: "cachedContents/test",
    usageMetadata: { totalTokenCount: 2000 },
  });
  const generateContent = vi.fn().mockResolvedValue({
    candidates: [{ content: { role: "model" } }],
    functionCalls: [{ name: "mdeck_send", args: { text: "状況を調査" } }],
    usageMetadata: {
      totalTokenCount: 3200,
      promptTokenCount: 3000,
      cachedContentTokenCount: 2000,
    },
  });
  rt.ai.client = () =>
    ({
      models: {
        generateContent,
        countTokens: async () => ({ totalTokens: 3500 }),
      },
      caches: { create },
    }) as any;
  db.run("INSERT INTO bindings VALUES('B','x','B','tab')");
  await rt.act("B", { kind: "chat", text: "調査を依頼" });
  await rt.act("MornBot", { kind: "chat", text: "調査を依頼" });
  expect(create).toHaveBeenCalledTimes(1);
  expect(generateContent).toHaveBeenCalledTimes(2);
  expect(call).not.toHaveBeenCalled();
  const card = db.one("SELECT id FROM cards WHERE bot='B'");
  const tab = { owner: "B", id: "x", state: "idle", agent: "codex" };
  call.mockImplementation(async (cmd) =>
    cmd === "list_tabs"
      ? { tabs: [tab] }
      : cmd === "send"
        ? { expect_seq: 1 }
        : { tab, state: "done", seq: 1, answer: "調査済み" },
  );
  await rt.act("B", { kind: "answer", id: card.id, n: 0 });
  expect(db.history("B").at(-1)?.text).toBe("【完了】調査済み");
  await expect(
    rt.act("B", { kind: "answer", id: card.id, n: 0 }),
  ).rejects.toThrow();
  expect(call.mock.calls.filter(([c]) => c === "send")).toHaveLength(1);
});
it.each([401, 402, 403, 404, 429])(
  "キャッシュの HTTP %i で通常推論を呼ばず、保留連絡を残す",
  async (status) => {
    const { rt, db } = setup();
    db.run(
      "INSERT INTO inbox(bot,text,priority,depth) VALUES('B','未処理',1,1)",
    );
    db.set("paid", "1");
    const countTokens = vi.fn(),
      generateContent = vi.fn();
    rt.ai.credential = () => "test-only";
    rt.ai.client = () =>
      ({
        caches: { create: vi.fn().mockRejectedValue({ status }) },
        models: { countTokens, generateContent },
      }) as any;
    await rt.infer("B", "試験");
    expect(countTokens).not.toHaveBeenCalled();
    expect(generateContent).not.toHaveBeenCalled();
    expect(db.totals("B").month).toBe(0);
    expect(db.one("SELECT priority FROM inbox").priority).toBe(0);
    expect(db.history("B").at(-1)?.text).toContain("【停止】");
    if ([401, 402, 403].includes(status)) {
      expect(rt.enabled).toBe(false);
      expect(db.get("paid")).toBe("0");
    }
  },
);
it("共通キャッシュに全ツールの用途と制限を含める", () => {
  expect(declarations.every((d) => d.description?.trim())).toBe(true);
  expect(new Set(declarations.map((d) => d.description)).size).toBe(
    declarations.length,
  );
});

it("キーを所有者限定で保存し、不正な入力では変更しない", () => {
  const { root } = setup();
  const path = join(root, "mornbot-gemini-api-key");
  const shared = join(root, "gemini-api-key");
  writeFileSync(shared, "y".repeat(39));
  expect(key(root)).toBe("");
  const sample = "x".repeat(39);
  saveKey(" " + sample + " ", root);
  expect(() => saveKey("invalid", root)).toThrow();
  expect(key(root)).toBe(sample);
  expect(readFileSync(shared, "utf8")).toBe("y".repeat(39));
  if (process.platform !== "win32")
    expect(statSync(path).mode & 0o777).toBe(0o600);
});

it("挨拶だけなら作業予告もタブへの転送も行わない", async () => {
  const { rt, db, call } = setup();
  const turn = vi.spyOn(rt.ai, "turn").mockResolvedValue();
  await rt.act("B", { kind: "chat", text: "こんにちは" });
  expect(db.history("B").map((m) => m.text)).toEqual([
    "こんにちは",
    "こんにちは！",
  ]);
  expect(turn).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
  await rt.act("B", { kind: "chat", text: "こんにちは、調査して" });
  expect(turn).toHaveBeenCalledOnce();
  await rt.tool(
    "B",
    { name: "send_message", args: { text: "どういたしまして" } },
    0,
  );
  expect(db.history("B").at(-1)?.text).toBe("どういたしまして");
});
it("担当別の指示は次の会話へ反映し、他の担当と共有キャッシュには混ぜない", async () => {
  const { rt, root, db } = setup();
  const p = rt.prompt("B");
  expect(rt.savePrompt("B", "大阪弁で話す", p.version, "user")).toBe("");
  expect(rt.savePrompt("B", "競合", p.version, "user")).toContain("最新版");
  expect(rt.prompt("MornBot").text).toBe("");
  expect(new Runtime(db, root).prompt("B").text).toBe("大阪弁で話す");
  rt.ai.credential = () => "test-only";
  const create = vi.fn().mockResolvedValue({
    name: "cachedContents/sample",
    usageMetadata: { totalTokenCount: 1500 },
  });
  const generateContent = vi.fn().mockResolvedValue({
    text: "こんにちは！",
    usageMetadata: { totalTokenCount: 2100, promptTokenCount: 2000 },
  });
  rt.ai.client = () =>
    ({
      models: {
        generateContent,
        countTokens: async () => ({ totalTokens: 2500 }),
      },
      caches: { create },
    }) as any;
  await rt.act("B", { kind: "chat", text: "こんにちは" });
  expect(JSON.stringify(create.mock.calls)).not.toContain("大阪弁");
  expect(JSON.stringify(generateContent.mock.calls)).toContain("大阪弁");
  expect(db.history("B").at(-1)?.text).toBe("こんにちは！");
});
it("自己編集は本人との会話で自分の指示に限り、以前の内容を残す", async () => {
  const { rt } = setup();
  rt.definitions.set("B", { name: "B", role: "短く答える" });
  const p = rt.prompt("B");
  const change = {
    name: "update_self_prompt",
    args: { content: "短く丁寧に答える" },
  };
  await expect(rt.tool("B", change, 0)).rejects.toThrow();
  await expect(rt.tool("B", change, 1, p.version)).rejects.toThrow();
  await expect(
    rt.tool(
      "B",
      { ...change, args: { ...change.args, target_bot_id: "MornBot" } },
      0,
      p.version,
    ),
  ).rejects.toThrow();
  await rt.tool("B", change, 0, p.version);
  expect(rt.prompt("B")).toMatchObject({
    source: "agent",
    previous: p.text,
    text: change.args.content,
  });
  await expect(rt.tool("B", change, 0, p.version)).rejects.toThrow();
  const version = rt.prompt("B").version;
  expect(rt.savePrompt("B", "x".repeat(2001), version, "user")).toBeTruthy();
  expect(rt.savePrompt("B", "token=example", version, "user")).toBeTruthy();
  expect(rt.savePrompt("B", p.text, version, "user")).toBe("");
  expect(rt.prompt("B").text).toBe(p.text);
});
it("エージェントはタブ無しで作成し、任意の1タブを排他的に割り当てて解除できる", async () => {
  const { rt, db, call } = setup();
  expect(rt.createAgent("編集担当")).toBe("");
  expect(rt.createAgent("編集担当")).toBeTruthy();
  const b = "編集担当";
  db.add(b, "履歴");
  rt.savePrompt(b, "編集する", rt.prompt(b).version, "user");
  expect((await rt.load(b)).connected).toBe(false);
  expect(call).not.toHaveBeenCalled();
  const tabs = [
    { id: "x", owner: "他", name: "別の名前", agent: "codex", state: "idle" },
    { id: "y", owner: b, name: b, agent: "codex", state: "idle" },
  ];
  call.mockImplementation(async (cmd) => (cmd === "list_tabs" ? { tabs } : {}));
  await expect(rt.deck.owned(b)).rejects.toThrow();
  expect((await rt.load(b, true)).availableTabs).toHaveLength(2);
  const bind = { kind: "bindTab", tab: "x", version: "" };
  await rt.act(b, bind);
  expect((await rt.deck.owned(b)).id).toBe("x");
  await expect(
    rt.act(b, { kind: "dispatch", text: "調査", tab: "y" }),
  ).rejects.toThrow();
  await expect(rt.act("B", bind)).rejects.toThrow();
  await expect(rt.act(b, { ...bind, tab: "y" })).rejects.toThrow();
  await rt.tool(b, { name: "mdeck_send", args: { text: "調査" } }, 0);
  await rt.act(b, { ...bind, version: "x", tab: "" });
  expect((await rt.load(b)).cards[0].answer).toBeTruthy();
  expect(db.history(b)[0].text).toBe("履歴");
  expect(rt.prompt(b).text).toBe("編集する");
  expect(call.mock.calls.every(([c]) => c === "list_tabs")).toBe(true);
});
it("新規タブは返された ID を割り当て、作業中の付け替えを拒否", async () => {
  const { rt, db, call, root } = setup();
  const tab = {
    id: "new",
    owner: "B",
    name: "開発",
    agent: "codex",
    state: "idle",
  };
  call.mockResolvedValue({ tab, tabs: [tab] });
  await rt.act("B", {
    kind: "createTab",
    text: "開発",
    version: "",
    cwd: root,
    agent: "codex",
  });
  expect(call).toHaveBeenCalledWith("open_tab", {
    owner: "B",
    name: "開発",
    agent: "codex",
    cwd: root,
    auto_yes: true,
    wait: false,
  });
  expect((await rt.load("B")).binding?.tab).toBe("new");
  db.run("INSERT INTO jobs VALUES('B','new','req',1,'working')");
  await expect(
    rt.act("B", { kind: "bindTab", version: "new", tab: "" }),
  ).rejects.toThrow();
  expect(db.binding("B")?.tab).toBe("new");
});

it("承認では旧版の別件指定があっても担当タブの会話を消さない", async () => {
  const { rt, db, call } = setup();
  db.run("INSERT INTO bindings VALUES('B','x','B','tab')");
  const tab = { owner: "B", id: "x", state: "done", agent: "codex" };
  call.mockImplementation(async (cmd, args) => {
    if (cmd === "list_tabs") return { tabs: [tab] };
    if (args?.text === "/clear") throw Error("初期化は禁止");
    if (cmd === "send") return { expect_seq: 3 };
    return { tab, state: "working", seq: 2 };
  });
  const text = "タブ選択画面の配色を tsukumistudio.com に合わせて";
  await rt.tool("B", { name: "mdeck_send", args: { text, fresh: true } }, 0);
  const card = db.one("SELECT id,data FROM cards");
  expect(JSON.parse(card.data)).toEqual({ text });
  db.run("UPDATE cards SET data=?", JSON.stringify({ text, fresh: true }));
  await rt.act("B", { kind: "answer", id: card.id, n: 0 });
  expect(call.mock.calls.filter(([cmd]) => cmd === "send")).toEqual([
    [
      "send",
      expect.objectContaining({
        tab: "x",
        text: expect.stringContaining(text),
      }),
    ],
  ]);
  expect(db.one("SELECT seq FROM jobs").seq).toBe(3);
  expect(db.history("B").map((m) => m.text)).toEqual([
    "mdeck に依頼しますか？\n" + text,
    "依頼する",
  ]);
});

it("作業中の依頼は理由を示して保留し、同じ承認から一度だけ送れる", async () => {
  const { rt, db, call } = setup();
  db.run("INSERT INTO bindings VALUES('B','x','B','tab')");
  const tab = { owner: "B", id: "x", state: "working", agent: "codex" };
  call.mockImplementation(async (cmd) =>
    cmd === "list_tabs"
      ? { tabs: [tab] }
      : cmd === "send"
        ? { expect_seq: 3 }
        : { tab, state: "working", seq: 2 },
  );
  await rt.tool("B", { name: "mdeck_send", args: { text: "調査" } }, 0);
  const action = {
    kind: "answer",
    id: db.one("SELECT id FROM cards").id,
    n: 0,
  };
  await expect(rt.act("B", action)).rejects.toThrow("作業中");
  expect(db.one("SELECT answer FROM cards").answer).toBeNull();
  expect(call.mock.calls.every(([cmd]) => cmd === "list_tabs")).toBe(true);
  tab.state = "done";
  await rt.act("B", action);
  await expect(rt.act("B", action)).rejects.toThrow("回答済み");
  expect(call.mock.calls.filter(([cmd]) => cmd === "send")).toHaveLength(1);
});

it("選択回答と自由回答を質問の後ろに残し、続きの推論に渡す", async () => {
  const { rt, db } = setup();
  const infer = vi.spyOn(rt, "infer").mockResolvedValue();
  db.add("B", "仕様を決めたい", "user");
  const ask = () => db.ask("B", "chat", "配色は？", ["緑", "白"]);
  ask();
  ask();
  const { messages, cards } = await rt.load("B");
  expect(messages.map((m) => m.text)).toEqual(["仕様を決めたい", "配色は？"]);
  expect(cards).toHaveLength(1);
  expect(cards[0].messageId).toBeGreaterThan(0);
  expect(cards[0].messageId).toBe(messages[1].id);
  await rt.act("B", { kind: "answer", id: cards[0].id, n: 0 });
  db.ask("B", "chat", "背景は？", []);
  const next = (await rt.load("B")).cards[0];
  await rt.act("B", { kind: "answer", id: next.id, n: -1, text: "生成り" });
  expect(infer).toHaveBeenLastCalledWith("B", "背景は？\n回答 生成り");
  expect(db.history("B").map((m) => [m.role, m.text])).toEqual([
    ["user", "仕様を決めたい"],
    ["model", "配色は？"],
    ["user", "緑"],
    ["model", "背景は？"],
    ["user", "生成り"],
  ]);
  expect((await rt.load("B")).pending).toEqual([]);
});

it("mdeck の質問には元のタブで回答し、チャットに両方を残す", async () => {
  const { rt, db, call } = setup();
  db.run("INSERT INTO bindings VALUES('B','x','B','tab')");
  db.run("INSERT INTO jobs VALUES('B','x','req',2,'working')");
  const tab = { owner: "B", id: "x", agent: "codex", state: "waiting" };
  const r = {
    tab,
    state: "waiting",
    seq: 1,
    question: "どちら？",
    options: [{ n: 2, label: "右" }],
  };
  call.mockImplementation(async (cmd) =>
    cmd === "list_tabs" ? { tabs: [tab] } : r,
  );
  await rt.poll("B");
  await rt.poll("B");
  const card = (await rt.load("B")).cards[0];
  expect(card.canReply).toBe(false);
  await rt.act("B", { kind: "answer", id: card.id, n: 0 });
  expect(call).toHaveBeenCalledWith("choose", { tab: "x", n: 2, wait: false });
  expect(db.history("B").map((m) => m.text)).toEqual(["どちら？", "右"]);
  r.options = [];
  r.question = "補足は？";
  await rt.poll("B");
  const next = (await rt.load("B")).cards[0];
  expect(next.canReply).toBe(true);
  await rt.act("B", { kind: "answer", id: next.id, n: -1, text: "余白を広く" });
  expect(
    call.mock.calls
      .filter(([cmd]) => cmd === "press_keys")
      .map(([, args]) => args),
  ).toEqual([
    { tab: "x", keys: "余白を広く" },
    { tab: "x", keys: "\r" },
  ]);
  expect(db.history("B").map((m) => m.text)).toEqual([
    "どちら？",
    "右",
    "補足は？",
    "余白を広く",
  ]);
});

it("旧版の未回答を保ち、再起動しても新しい質問は履歴と一対一でつながる", () => {
  const { root } = setup();
  const path = join(root, "旧版.sqlite");
  const legacy = new DatabaseSync(path);
  legacy.exec(`
    CREATE TABLE cards(id INTEGER PRIMARY KEY,bot TEXT,kind TEXT,prompt TEXT,options TEXT,data TEXT,answer TEXT);
    INSERT INTO cards VALUES(1,'MornBot','chat','旧質問','[]','{}',NULL);
  `);
  legacy.close();
  const db = new Store(path);
  db.ask("MornBot", "chat", "新質問", ["A"]);
  db.db.close();
  const reopened = new Store(path);
  const messages = reopened.history("MornBot");
  expect(messages.map((m) => m.text)).toEqual(["新質問"]);
  expect(
    reopened.rows(
      "SELECT prompt,messageId FROM cards WHERE answer IS NULL ORDER BY id",
    ),
  ).toEqual([
    { prompt: "旧質問", messageId: null },
    { prompt: "新質問", messageId: messages[0].id },
  ]);
  reopened.db.close();
});

it("受付不明のときだけ、確認した依頼の追跡を停止や再送なしで解除できる", async () => {
  const { rt, db, call } = setup();
  db.run("INSERT INTO bindings VALUES('B','x','B','tab')");
  const tab = { id: "x", owner: "B", state: "idle", agent: "codex" };
  call.mockImplementation(async (cmd) => {
    if (cmd === "send") throw Error("通信切断");
    return { tabs: [tab] };
  });
  await rt.tool("B", { name: "mdeck_send", args: { text: "確認" } }, 0);
  const card = (await rt.load("B")).cards[0];
  await rt.act("B", { kind: "answer", id: card.id, n: 0 });
  const { unconfirmed } = await rt.load("B");
  expect(unconfirmed).toBeTruthy();
  await expect(
    rt.act("B", { kind: "release", version: "別件" }),
  ).rejects.toThrow();
  await rt.act("B", { kind: "release", version: unconfirmed });
  expect((await rt.load("B")).running).toBe(false);
  db.run("INSERT INTO jobs VALUES('B','x','new',1,'working')");
  await expect(
    rt.act("B", { kind: "release", version: unconfirmed }),
  ).rejects.toThrow();
  await expect(
    rt.act("B", { kind: "release", version: "new" }),
  ).rejects.toThrow();
  expect((await rt.load("B")).running).toBe(true);
  expect(
    call.mock.calls.filter(([cmd]) => cmd !== "list_tabs").map(([cmd]) => cmd),
  ).toEqual(["send"]);
});
