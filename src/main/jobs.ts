import { randomUUID } from "node:crypto";
import { Deck, DeckError, SendRefused, question, safe } from "./deck";
import { Store } from "./store";
export class Jobs {
  locks = new Set<string>();
  constructor(
    public s: Store,
    public d: Deck,
  ) {
    d.binding = (b) => s.binding(b);
  }
  async exclusive(b: string, fn: () => Promise<void>) {
    if (this.locks.has(b))
      throw new DeckError(
        "担当タブの処理中です。少し待ってからもう一度お試しください。",
      );
    this.locks.add(b);
    try {
      await fn();
    } finally {
      this.locks.delete(b);
    }
  }
  async start(b: string, text: string, fresh = false, historyText = text) {
    const t = await this.d.owned(b);
    if (!safe(text))
      throw new DeckError("機密情報や危険な操作を含むため送れません。");
    if (this.s.one("SELECT bot FROM jobs WHERE bot=?", b))
      throw new DeckError(
        "前の依頼が作業中です。完了後にもう一度お試しください。",
      );
    const rid = randomUUID();
    let sent = false;
    try {
      const seq = await this.d.dispatch(b, t.id, text, rid, fresh, () => {
        this.s.run(
          "INSERT INTO jobs VALUES(?,?,?,NULL,'sending')",
          b,
          t.id,
          rid,
        );
        sent = true;
      });
      this.s.run("UPDATE jobs SET seq=?,state='working' WHERE bot=?", seq, b);
      this.s.add(b, historyText, "user");
      await this.poll(b, 400).catch(() => {});
    } catch (e) {
      if (!sent) throw e;
      if (e instanceof SendRefused) {
        this.s.run("DELETE FROM jobs WHERE bot=? AND rid=?", b, rid);
        throw e;
      }
      this.s.run("UPDATE jobs SET state='unknown' WHERE bot=?", b);
      this.s.add(
        b,
        "【停止】受付を確認できません。タブを確認し、追跡を解除してください。",
      );
    }
  }
  async poll(b: string, timeout?: number) {
    const j = this.s.one("SELECT * FROM jobs WHERE bot=?", b);
    if (!j?.seq) return;
    const assigned = await this.d.owned(b, j.tab);
    const r = await this.d.call("get_answer", {
      tab: j.tab,
      timeout_ms: timeout,
    });
    if (r.tab?.id !== j.tab || (r.tab?.owner ?? "") !== (assigned.owner ?? ""))
      return;
    if (r.seq > j.seq) {
      this.finish(b, "【停止】回答番号が変わったため転記を中止しました");
      return;
    }
    const needsChoice =
      r.state !== "auth_required" &&
      (r.options?.length || ["waiting", "blocked"].includes(r.state));
    const q = needsChoice ? question(r) : undefined;
    const current = q ? JSON.stringify({ rid: j.rid, ...q }) : "";
    const closed = this.s.run(
      "UPDATE cards SET answer='受付終了' WHERE bot=? AND kind='choice' AND answer IS NULL AND data<>?",
      b,
      current,
    );
    if (closed.changes) this.s.notify(b);
    if (r.state === "auth_required") {
      if (j.state !== r.state)
        this.s.add(
          b,
          "【質問】mdeck 側でログインしてください。認証情報は入力しないでください。",
        );
    } else if (q) {
      this.s.ask(b, "choice", q.prompt, q.options, { rid: j.rid, ...q });
    } else if (r.state === "done" && r.seq === j.seq) {
      this.finish(b, "【完了】" + (r.answer || "完了しました"));
      return;
    }
    this.s.run("UPDATE jobs SET state=? WHERE bot=?", r.state ?? "working", b);
  }
  finish(b: string, msg: string) {
    this.s.run("DELETE FROM jobs WHERE bot=?", b);
    this.s.run(
      "UPDATE cards SET answer='終了' WHERE bot=? AND kind='choice' AND answer IS NULL",
      b,
    );
    this.s.add(b, msg);
  }
  async stop(b: string) {
    const j = this.s.one("SELECT * FROM jobs WHERE bot=?", b);
    if (!j?.seq) throw Error();
    const tab = await this.d.owned(b, j.tab);
    const r = await this.d.call("get_answer", { tab: tab.id });
    if (
      r.seq !== j.seq - 1 ||
      !["working", "waiting", "blocked"].includes(r.state)
    )
      throw Error();
    await this.d.call("press_keys", { tab: tab.id, keys: "\u001b" });
    this.finish(b, "【停止】対象タブに Esc を送りました");
  }
  async choose(b: string, data: any, n: number, text: string) {
    const j = this.s.one("SELECT * FROM jobs WHERE bot=?", b);
    if (!j || j.rid !== data.rid)
      throw new DeckError("この質問の受付は終了しました。");
    const { id: tab } = await this.d.owned(b, j.tab);
    const r = await this.d.call("get_answer", { tab });
    const q = question(r);
    if (
      r.seq !== j.seq - 1 ||
      JSON.stringify({ rid: j.rid, ...q }) !== JSON.stringify(data) ||
      !["waiting", "blocked"].includes(r.state)
    )
      throw new DeckError(
        "担当タブの質問が変わりました。最新の内容を確認してください。",
      );
    if (n >= 0 && Number.isInteger(q.numbers[n]))
      await this.d.call("choose", { tab, n: q.numbers[n], wait: false });
    else if (
      n === -1 &&
      safe(text) &&
      !/[\r\n]/.test(text) &&
      !q.options.length &&
      r.state === "waiting"
    ) {
      await this.d.call("press_keys", { tab, keys: text });
      await this.d.call("press_keys", { tab, keys: "\r" });
    } else
      throw new DeckError(
        "この回答は送れません。選択肢か、機密情報や危険な操作を含まない1行で回答してください。",
      );
  }
}
