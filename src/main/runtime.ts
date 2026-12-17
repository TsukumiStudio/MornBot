import { homedir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  lstatSync,
  openSync,
  closeSync,
  constants,
} from "node:fs";
import { join, isAbsolute } from "node:path";
import { load } from "js-yaml";
import cron, { type ScheduledTask } from "node-cron";
import type { FunctionCall } from "@google/genai";
import type { Action, Snapshot, AgentPrompt } from "../api";
import { Agent, flash, pro, key } from "./agent";
import { Deck, DeckError, eligible, safe, relevant } from "./deck";
import { Jobs } from "./jobs";
import { Store } from "./store";
import { mask } from "./policy";
const valid = (s: string) =>
  typeof s === "string" && /^[\p{L}\p{N}_-]{1,64}$/u.test(s) && s === mask(s);
const modes = ["standard", "flex", "batch"];
type Bot = {
  name: string;
  model?: string;
  mode?: string;
  role?: string;
};
export class Runtime {
  jobs: Jobs;
  ai: Agent;
  definitions = new Map<string, Bot>();
  timers: ScheduledTask[] = [];
  active = new Set<string>();
  remote = false;
  enabled = false;
  rules = "";
  constructor(
    public s: Store,
    public root: string,
    public deck = new Deck(),
  ) {
    this.jobs = new Jobs(s, deck);
    this.ai = new Agent(
      s,
      this.tool.bind(this),
      () => this.enabled && !this.paused,
      () => this.rules,
    );
    try {
      this.configure();
    } catch {
      this.s.add("MornBot", "【停止】bots.yaml の形式を確認してください");
    }
  }
  get paused() {
    return this.s.get("paused") === "1";
  }
  configure() {
    const file = join(this.root, "bots.yaml");
    let cfg: any;
    try {
      cfg = load(readFileSync(file, "utf8"));
    } catch (e: any) {
      if (e.code === "ENOENT") return;
      throw e;
    }
    if (
      !Array.isArray(cfg.bots) ||
      !cfg.bots.every(
        (b: Bot) =>
          valid(b.name) &&
          (b.role === undefined || typeof b.role === "string") &&
          (!b.model || [flash, pro].includes(b.model)),
      )
    )
      throw Error();
    this.rules = mask(String(cfg.rules ?? "")).slice(0, 2500);
    this.definitions.clear();
    for (const b of cfg.bots) {
      this.s.run("INSERT OR IGNORE INTO bots VALUES(?)", b.name);
      this.definitions.set(b.name, b);
    }
  }
  prompt(b: string): AgentPrompt {
    const saved = this.s.get("prompt:" + b);
    if (saved) return JSON.parse(saved);
    const text = mask(this.definitions.get(b)?.role ?? "");
    return {
      text,
      version: createHash("sha256").update(text).digest("hex"),
      source: "definition",
    };
  }
  savePrompt(
    b: string,
    text: unknown,
    version: unknown,
    source: "user" | "agent",
  ) {
    if (!this.s.bots().includes(b)) throw Error();
    const current = this.prompt(b);
    if (current.version !== version)
      return "別の編集が保存されました。最新版を確認してください";
    if (
      typeof text !== "string" ||
      text.length > 2000 ||
      text !== mask(text) ||
      text.includes("[非表示]")
    )
      return "2000文字以内で、URL や秘密情報を含めずに入力してください";
    if (source === "agent" && !text.trim()) return "空の指示には変更できません";
    if (text.trim() === current.text) return "";
    this.s.set(
      "prompt:" + b,
      JSON.stringify({
        version: randomUUID(),
        source,
        text: text.trim(),
        previous: current.text,
      }),
    );
    this.s.notify(b);
    return "";
  }
  createAgent(name: unknown) {
    if (
      typeof name !== "string" ||
      !valid(name) ||
      ["__proto__", "constructor", "prototype"].includes(name)
    )
      return "名前は64文字以内の文字・数字・ハイフン・下線で指定してください";
    if (this.s.bots().includes(name)) return "同じ名前のエージェントがいます";
    this.s.run("INSERT INTO bots VALUES(?)", name);
    this.s.notify(name);
    return "";
  }
  async bind(b: string, a: Action) {
    await this.jobs.exclusive(b, async () => {
      if (
        !this.s.bots().includes(b) ||
        this.active.has(b) ||
        (this.s.binding(b)?.tab ?? "") !== a.version ||
        this.s.one("SELECT bot FROM jobs WHERE bot=?", b)
      )
        throw Error();
      let t;
      if (a.kind === "createTab") {
        const name = a.text?.trim() ?? "";
        const dir = a.cwd?.trim() || "~";
        const cwd =
          dir === "~"
            ? homedir()
            : dir.startsWith("~/")
              ? join(homedir(), dir.slice(2))
              : dir;
        if (
          !valid(name) ||
          [...name].length > 32 ||
          /^\d+$/.test(name) ||
          !isAbsolute(cwd) ||
          !lstatSync(cwd).isDirectory() ||
          !["codex", "claude"].includes(a.agent ?? "")
        )
          throw Error();
        const owner = [...b].length <= 32 && !/^\d+$/.test(b) ? b : name;
        t = (
          await this.deck.call("open_tab", {
            name,
            owner,
            cwd,
            agent: a.agent,
            auto_yes: true,
            wait: false,
          })
        ).tab;
        if (!t?.id || t.owner !== owner) throw Error();
      } else if (a.kind === "bindTab" && a.tab) {
        t = (await this.deck.list()).find((t) => t.id === a.tab);
        if (!t || !eligible(t)) throw Error();
      } else if (a.kind !== "bindTab" || a.tab !== "") throw Error();
      if (t)
        this.s.run(
          "INSERT INTO bindings VALUES(?,?,?,?) ON CONFLICT(bot) DO UPDATE SET tab=excluded.tab,owner=excluded.owner,name=excluded.name",
          b,
          t.id,
          t.owner ?? "",
          mask(t.name || t.id),
        );
      else this.s.run("DELETE FROM bindings WHERE bot=?", b);
      this.s.run(
        "UPDATE cards SET answer='割り当て変更' WHERE bot=? AND answer IS NULL AND (kind='dispatch' OR (kind='operation' AND json_extract(data,'$.name') LIKE 'mdeck_%'))",
        b,
      );
      this.s.notify(b);
    });
  }
  async load(b: string, listTabs = false): Promise<Snapshot> {
    if (!this.s.bots().includes(b)) throw Error();
    const binding = this.s.binding(b);
    const tabs =
      listTabs || binding ? await this.deck.list().catch(() => null) : null;
    const match = tabs?.find(
      (t) =>
        t.id === binding?.tab &&
        (t.owner ?? "") === binding?.owner &&
        eligible(t),
    );
    const used = new Set(
      this.s
        .rows("SELECT tab FROM bindings WHERE bot<>?", b)
        .map((row) => row.tab),
    );
    const job = this.s.one("SELECT rid,seq,state FROM jobs WHERE bot=?", b);
    const cards = this.s
      .rows(
        "SELECT id,bot,prompt,options,kind,answer,messageId FROM cards WHERE bot=? ORDER BY answer IS NULL DESC,id DESC",
        b,
      )
      .map((c) => {
        const options = JSON.parse(c.options);
        return {
          ...c,
          options,
          canReply:
            c.kind !== "choice" ||
            (!options.length && job?.state === "waiting"),
        };
      });
    return {
      agentPrompt: this.prompt(b),
      bots: this.s.bots(),
      tabs: tabs?.length ?? null,
      key: !!key(),
      messages: this.s.history(b),
      ...this.s.totals(b),
      cards,
      routines: this.routines(b),
      running: !!job,
      unconfirmed:
        job?.seq === null && !this.jobs.locks.has(b) ? job.rid : undefined,
      thinking: this.active.has(b),
      paused: this.paused,
      binding: binding && {
        tab: binding.tab,
        name: mask(match?.name || binding.name),
      },
      availableTabs: listTabs
        ? tabs
            ?.filter((t) => eligible(t) && !used.has(t.id))
            .map((t) => ({
              id: t.id,
              name: mask(t.name || t.id),
              agent: t.agent,
              state: t.state,
            }))
        : undefined,
      connected: !!match,
      remote: this.remote,
      enabled: this.enabled,
      model: this.definitions.get(b)?.model ?? flash,
      pending: this.s
        .rows("SELECT DISTINCT bot FROM cards WHERE answer IS NULL")
        .map((c) => c.bot),
    };
  }
  routines(b: string) {
    return this.s.rows(
      "SELECT id,cron,prompt,paused FROM routines WHERE bot=?",
      b,
    );
  }
  record(b: string, file: string, content?: string) {
    if (
      !valid(b) ||
      !this.s.bots().includes(b) ||
      typeof file !== "string" ||
      !file.endsWith(".md") ||
      !valid(file.slice(0, -3))
    )
      throw Error();
    let dir = this.root;
    for (const part of ["bot-records", b]) {
      dir = join(dir, part);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (!lstatSync(dir).isDirectory()) throw Error();
    }
    const path = join(dir, file);
    if (content !== undefined) {
      if (typeof content !== "string" || content.length > 32000) throw Error();
      const fd = openSync(
        path,
        constants.O_APPEND |
          constants.O_WRONLY |
          constants.O_CREAT |
          constants.O_NOFOLLOW,
        0o600,
      );
      try {
        writeFileSync(fd, mask(content) + "\n");
      } finally {
        closeSync(fd);
      }
      return "記録済み";
    }
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 1000000) throw Error();
    return mask(readFileSync(path, "utf8").slice(-2400));
  }
  async tool(
    b: string,
    call: FunctionCall,
    depth: number,
    editVersion?: string,
  ): Promise<unknown> {
    const a: any = call.args ?? {},
      name = call.name ?? "",
      target = a.target_bot_id;
    const text = mask(String(a.text ?? "")).slice(0, 4000);
    if (this.paused || !this.enabled) throw Error();
    switch (name) {
      case "update_self_prompt": {
        if (
          !editVersion ||
          depth ||
          Object.keys(a).some((k) => k !== "content")
        )
          throw Error();
        const failure = this.savePrompt(b, a.content, editVersion, "agent");
        if (failure) throw Error(failure);
        return "自分の個別プロンプトを保存しました。次回から反映します。";
      }
      case "send_message":
        this.s.add(
          b,
          (["【作業中】", "【完了】", "【質問】"].includes(a.prefix)
            ? a.prefix
            : "") + text,
        );
        break;
      case "ask_question":
        this.s.ask(
          b,
          "chat",
          String(a.prompt),
          a.options.slice(0, 10).map(String),
        );
        break;
      case "mdeck_list_tabs":
        if (!this.s.binding(b)) return [];
        return [await this.deck.owned(b)].map((t) => ({
          state: t.state,
          agent: t.agent,
        }));
      case "mdeck_get_answer":
        await this.poll(b);
        return this.s.history(b, 1);
      case "mdeck_list_inputs":
        return (
          await this.deck.call("list_inputs", {
            tab: (await this.deck.owned(b)).id,
            since: a.since,
            limit: Math.min(20, Math.max(1, a.limit || 5)),
          })
        ).inputs.map((x: any) => ({ time: x.time, kind: x.kind }));
      case "read_agent_history":
        if (!this.s.bots().includes(target)) throw Error();
        return this.s
          .history(target, Math.min(10, Math.max(1, a.limit || 3)))
          .map((m) => m.text.slice(0, 400));
      case "send_to_agent":
        if (
          depth >= 5 ||
          target === b ||
          !this.s.bots().includes(target) ||
          !safe(a.message)
        )
          throw Error();
        this.s.run(
          "INSERT INTO inbox(bot,text,depth,priority) VALUES(?,?,?,?)",
          target,
          mask(b + " からの連絡 " + a.message).slice(0, 2000),
          depth + 1,
          a.priority ? 1 : 0,
        );
        if (a.priority) this.drain(target);
        break;
      case "read_record":
        return this.record(a.bot_name, a.filename);
      case "write_record":
        return this.record(b, a.filename, a.content);
      case "list_routines":
        return this.routines(b);
      case "mdeck_send":
        if (!this.s.binding(b)) {
          this.s.add(
            b,
            "このエージェントに mdeck のタブを割り当ててください。",
          );
          return "未割り当て";
        }
        if (!safe(a.text)) throw Error();
        this.s.ask(
          b,
          "dispatch",
          "mdeck に依頼しますか？\n" + text,
          ["依頼する", "取り消す"],
          { text },
        );
        return "承認待ち";
      case "mdeck_choose":
        await this.poll(b);
        return "本人の回答待ち";
      case "mdeck_press_keys":
        if (a.keys !== "Esc" && a.keys !== "\u001b") throw Error();

      case "upsert_routine":
      case "pause_routine":
      case "delete_routine":
        this.s.ask(
          b,
          "operation",
          name + " " + mask(JSON.stringify(a)),
          ["実行", "取り消す"],
          {
            name,
            id: a.id,
            cron: a.cron,
            prompt: mask(String(a.prompt ?? "")),
          },
        );
        return "承認待ち";
      default:
        throw Error();
    }
    return "完了";
  }
  async infer(
    b: string,
    text: string,
    mode?: string,
    image?: string,
    direct = false,
  ) {
    if (this.active.has(b) || !this.enabled || this.paused) throw Error();
    this.active.add(b);
    const mail = this.s.rows(
      "SELECT * FROM inbox WHERE bot=? ORDER BY priority DESC,id LIMIT 5",
      b,
    );
    const bot = this.definitions.get(b);
    try {
      const prompt = this.prompt(b);
      const task = [
        ...mail.map((m) => "他の担当からの資料 " + JSON.stringify(m.text)),
        text,
      ]
        .filter(Boolean)
        .join("\n");
      await this.ai.turn(
        b,
        task,
        mode === "pro" ? pro : (bot?.model ?? flash),
        modes.includes(mode ?? "") ? mode! : (bot?.mode ?? "standard"),
        Math.max(0, ...mail.map((m) => m.depth)),
        image,
        prompt.text,
        direct && !mail.length ? prompt.version : undefined,
        !!this.s.binding(b),
      );
      for (const m of mail) this.s.run("DELETE FROM inbox WHERE id=?", m.id);
    } catch (e: any) {
      for (const m of mail)
        this.s.run("UPDATE inbox SET priority=0 WHERE id=?", m.id);
      if ([401, 402, 403].includes(e.status)) {
        this.enabled = false;
        this.s.set("paid", "0");
        this.s.add(
          b,
          e.status === 402
            ? "【停止】Google が課金を拒否しました。残高と支出上限を確認後、設定から Gemini を再度有効にしてください。"
            : "【停止】Gemini API の認証または権限を確認してください。",
        );
        return;
      }
      if (e.message === "cache" || e.status === 429) {
        this.s.add(
          b,
          e.status === 429
            ? "【停止】Gemini API の利用枠を超えました。"
            : "【停止】共有キャッシュを作成できないため推論を見送りました。",
        );
        return;
      }
      this.s.add(
        b,
        e.message === "limit"
          ? "【停止】料金・回数・連続実行の上限に達しました"
          : e.message === "context"
            ? "【停止】入力が長すぎます"
            : "【停止】Gemini の応答を取得できません。料金不明分は予約額を残します。",
      );
    } finally {
      this.active.delete(b);
      this.s.notify(b);
      this.drain(b);
    }
  }
  drain(b: string) {
    if (!this.enabled || this.paused || this.active.has(b)) return;
    if (this.s.one("SELECT id FROM inbox WHERE bot=? AND priority=1", b))
      void this.infer(b, "届いた連絡を処理してください").catch(() => {});
  }
  async operation(b: string, a: any) {
    if (a.name === "mdeck_press_keys") return this.jobs.stop(b);
    if (a.name === "upsert_routine") {
      if (
        !cron.validate(a.cron) ||
        a.cron.trim().split(/\s+/).length !== 5 ||
        !a.prompt?.trim()
      )
        throw Error();
      if (a.id)
        this.s.run(
          "UPDATE routines SET cron=?,prompt=?,paused=0 WHERE bot=? AND id=?",
          a.cron,
          mask(a.prompt),
          b,
          a.id,
        );
      else
        this.s.run(
          "INSERT INTO routines(bot,cron,prompt) VALUES(?,?,?)",
          b,
          a.cron,
          mask(a.prompt),
        );
    } else if (a.name === "pause_routine")
      this.s.run("UPDATE routines SET paused=1 WHERE bot=? AND id=?", b, a.id);
    else if (a.name === "delete_routine")
      this.s.run("DELETE FROM routines WHERE bot=? AND id=?", b, a.id);
    else throw Error();
    this.schedule();
  }
  schedule() {
    this.timers.forEach((t) => t.destroy());
    this.timers = [];
    for (const r of this.s.rows("SELECT * FROM routines WHERE paused=0"))
      this.timers.push(
        cron.schedule(r.cron, () => this.tick(r.id).catch(() => {}), {
          timezone: "Asia/Tokyo",
          noOverlap: true,
        }),
      );
  }
  async tick(id: number) {
    const r = this.s.one("SELECT * FROM routines WHERE id=? AND paused=0", id);
    if (!r || this.paused || !this.enabled || this.active.has(r.bot)) return;
    const b = r.bot,
      now = Date.now() / 1000;
    const assigned = this.s.binding(b) ? await this.deck.owned(b) : undefined;
    const tab = assigned ? [assigned.id, assigned.state] : [];
    const changed = assigned
      ? (
          await this.deck.call("list_inputs", {
            tab: assigned.id,
            since: r.since,
            limit: 1,
          })
        ).inputs.length
      : 0;
    const chat = this.s.one(
      "SELECT max(rowid) n FROM messages WHERE bot=? AND role='user'",
      b,
    ).n;
    const stamp = JSON.stringify([tab, chat]);
    const pending = this.s.rows(
      "SELECT prompt FROM cards WHERE bot=? AND answer IS NULL",
      b,
    );
    this.s.run(
      "UPDATE routines SET since=?,stamp=? WHERE id=?",
      now,
      stamp,
      id,
    );
    if (!changed && !pending.length && (!r.stamp || stamp === r.stamp)) return;
    if (pending.length) this.s.notify(b, true);
    await this.infer(
      b,
      r.prompt + "\n未回答 " + pending.map((p) => p.prompt).join("、"),
    );
  }
  async poll(b: string) {
    if (!this.jobs.locks.has(b))
      await this.jobs.exclusive(b, () => this.jobs.poll(b));
  }
  async event(e: any) {
    if (
      !relevant(e) ||
      typeof e.tab?.id !== "string" ||
      (e.tab.owner != null && typeof e.tab.owner !== "string")
    )
      return;
    const j = this.s.one(
      "SELECT j.bot FROM jobs j JOIN bindings x ON j.bot=x.bot AND j.tab=x.tab WHERE j.tab=? AND x.owner=?",
      e.tab.id,
      e.tab.owner ?? "",
    );
    if (j) await this.poll(j.bot);
  }
  async act(b: string, a: Action) {
    if (!this.s.bots().includes(b)) throw Error();
    const text = mask(String(a.text ?? ""))
      .trim()
      .slice(0, 4000);
    if (a.kind === "bindTab" || a.kind === "createTab") return this.bind(b, a);
    if (a.kind === "resume" && this.paused) {
      this.s.set("paused", "0");
      this.s.notify(b);
      return;
    }
    if (a.kind === "stop")
      return this.jobs.exclusive(b, () => this.jobs.stop(b));
    if (a.kind === "release")
      return this.jobs.exclusive(b, async () => {
        if (
          !a.version ||
          !this.s.one(
            "SELECT 1 FROM jobs WHERE bot=? AND rid=? AND seq IS NULL",
            b,
            a.version,
          )
        )
          throw new DeckError(
            "依頼の状態が変わりました。最新の内容を確認してください。",
          );
        this.jobs.finish(
          b,
          "追跡を解除しました。タブには停止指示も再送もしていません。",
        );
      });
    if (a.kind === "reload") {
      this.configure();
      return;
    }
    if (this.paused)
      throw new DeckError("停止中です。設定から推論を再開してください。");
    if (a.kind === "chat" && text && this.enabled && !this.active.has(b)) {
      if (
        a.image &&
        (typeof a.image !== "string" ||
          a.image.length > 1500000 ||
          !/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/.test(
            a.image,
          ))
      )
        throw Error();
      this.s.add(b, (a.image ? "［画像添付］ " : "") + text, "user");
      if (
        !a.image &&
        !this.prompt(b).text &&
        /^(こんにちは|こんばんは|おはよう(?:ございます)?|はじめまして)[！!。〜～]*$/.test(
          text,
        )
      ) {
        this.s.add(b, text.replace(/[！!。〜～]*$/, "！"));
        return;
      }
      return this.infer(b, text, a.mode, a.image, true);
    }
    return this.jobs.exclusive(b, async () => {
      if (
        a.kind === "dispatch" &&
        a.tab === this.s.binding(b)?.tab &&
        safe(a.text ?? "") &&
        a.text!.length <= 4000
      )
        return this.jobs.start(b, text, a.fresh);
      if (
        ["upsert_routine", "delete_routine", "pause_routine"].includes(a.kind)
      )
        return this.operation(b, { ...a, name: a.kind, prompt: text });
      if (a.kind !== "answer" || !a.id) throw Error();
      const c = this.s.one(
        "SELECT * FROM cards WHERE bot=? AND id=? AND answer IS NULL",
        b,
        a.id,
      );
      if (!c) throw new DeckError("回答済みか、受付が終了しています。");
      const opts = JSON.parse(c.options),
        data = JSON.parse(c.data),
        n = a.n ?? -1;
      if (!Number.isInteger(n)) throw Error();
      const answer = n === -1 ? text : opts[n];
      if (typeof answer !== "string" || !answer) throw Error();
      const delegate = c.kind === "dispatch" && n === 0;
      const followUp = c.kind === "chat" || (c.kind !== "choice" && n === -1);
      if (followUp && (!this.enabled || this.active.has(b)))
        throw new DeckError(
          this.enabled
            ? "返信を待ってから回答してください。"
            : "ホストで Gemini を有効にしてください。",
        );
      if (c.kind === "choice") await this.jobs.choose(b, data, n, text);
      else if (delegate) await this.jobs.start(b, data.text, false, answer);
      else if (c.kind === "operation" && n === 0) await this.operation(b, data);
      this.s.run("UPDATE cards SET answer=? WHERE id=?", answer, c.id);
      if (!delegate) this.s.add(b, answer, "user");
      else this.s.notify(b);
      if (followUp) void this.infer(b, c.prompt + "\n回答 " + answer);
    });
  }
}
