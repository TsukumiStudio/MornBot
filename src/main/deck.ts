import { connect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { mask } from "./policy";
// 外部から届くエラー本文は画面に出さない。
export class DeckError extends Error {}
export class SendRefused extends DeckError {}
function refusal(code: unknown) {
  switch (code) {
    case "busy":
      return new SendRefused(
        "担当タブが作業中です。完了後にもう一度お試しください。",
      );
    case "not_ready":
      return new SendRefused(
        "担当タブを起動中です。起動後にもう一度お試しください。",
      );
    case "tab_waiting":
      return new SendRefused(
        "担当タブが回答待ちです。先に質問に回答してください。",
      );
    case "no_such_tab":
      return new DeckError(
        "担当タブが見つかりません。割り当てを確認してください。",
      );
    default:
      return new DeckError("mdeck が操作を拒否しました。");
  }
}
export interface Tab {
  id: string;
  owner: string;
  name: string;
  state: string;
  busy: boolean;
  agent: string;
  auto_yes: boolean;
  yolo: boolean;
  self?: boolean;
}
export type Wire = (
  cmd: string,
  body?: Record<string, unknown>,
) => Promise<any>;
export function socketWire(path: string): Wire {
  return (cmd, body = {}) =>
    new Promise((resolve, reject) => {
      const socket = connect(path);
      let data = "";
      socket.setEncoding("utf8");
      socket.setTimeout(8000, () => socket.destroy());
      socket.on("connect", () =>
        socket.write(JSON.stringify({ ...body, cmd }) + "\n"),
      );
      socket.on("error", () =>
        reject(
          new DeckError("mdeck に接続できません。ホストで起動してください。"),
        ),
      );
      socket.on("close", () =>
        reject(new DeckError("mdeck との接続が切れました。")),
      );
      socket.on("data", (chunk) => {
        data += chunk;
        if (data.length > 4000000) return socket.destroy();
        if (!data.includes("\n")) return;
        socket.destroy();
        try {
          const v = JSON.parse(data.split("\n")[0]);
          if (v.ok) resolve(v);
          else reject(refusal(v.error?.code));
        } catch {
          reject(new DeckError("mdeck の応答を読み取れません。"));
        }
      });
    });
}
export const wire = socketWire(join(homedir(), ".mdeck", "mdeck.sock"));
export function relevant(e: any) {
  return (
    e?.event === "choices" ||
    (e?.event === "state" && ["done", "auth_required"].includes(e.state))
  );
}
export function question(r: any) {
  const prompt =
    r.question?.input?.questions?.[0]?.question ??
    r.question?.questions?.[0]?.question ??
    r.question?.question ??
    (typeof r.question === "string" ? r.question : "タブで選択してください");
  return {
    prompt: mask(String(prompt)),
    options: (r.options ?? []).map((o: any) => mask(String(o.label))),
    numbers: (r.options ?? []).map((o: any) => o.n),
  };
}
export function safe(text: string) {
  return (
    typeof text === "string" &&
    !!text.trim() &&
    !text.includes("[非表示]") &&
    text === mask(text) &&
    !/[\u0000-\u0009\u000b-\u001f\u007f]/.test(text) &&
    !/(送信|投稿|購入|決済|支払|振込|課金|本番|デプロイ|削除|初期化|上書き|公開|配信|外部連絡|push|reset|clean\b|force|deploy|publish|delete|drop\b|send\b|purchase|payment|\brm\b|sudo|--hard|\/clear)/i.test(
      text,
    )
  );
}
export function request(bot: string, text: string) {
  if (!safe(text))
    throw Error("機密情報または要確認の操作を含むため送れません");
  return (
    "【状況説明】" +
    bot +
    " のチャットからの依頼。\n【依頼内容】" +
    text +
    "\n【報告方法】通知は完了と質問のみ。結果と未確認点を日本語で報告。外部送信・課金・公開・破壊的操作は実行せず質問する。"
  );
}
export function eligible(t: Tab) {
  return !!t.id && !t.self && !t.yolo && !!t.agent && t.agent !== "shell";
}
export class Deck {
  binding: (bot: string) => { tab: string; owner: string } | undefined = () =>
    undefined;
  constructor(public call: Wire = wire) {}
  async list(): Promise<Tab[]> {
    return (await this.call("list_tabs")).tabs;
  }
  async owned(bot: string, id?: string) {
    const binding = this.binding(bot);
    if (!binding || (id && binding.tab !== id))
      throw new DeckError("mdeck のタブを割り当ててください。");
    const matches = (await this.list()).filter((t) => t.id === binding.tab);
    const t = matches[0];
    if (
      matches.length !== 1 ||
      !eligible(t) ||
      (t.owner ?? "") !== binding.owner
    )
      throw new DeckError(
        "担当タブが見つからないか、所有者や権限が変わりました。割り当てを確認してください。",
      );
    return t;
  }
  async dispatch(
    bot: string,
    id: string,
    text: string,
    rid: string,
    fresh: boolean,
    beforeSend: () => void,
  ) {
    const payload = request(bot, text);
    const ready = async () => {
      const t = await this.owned(bot, id);
      if (t.state === "auth_required")
        throw new DeckError("mdeck の担当タブでログインしてください。");
      if (t.state === "waiting" || t.state === "blocked")
        throw refusal("tab_waiting");
      if (t.state === "starting") throw refusal("not_ready");
      if (t.busy || t.state === "working") throw refusal("busy");
      if (!["idle", "done"].includes(t.state))
        throw new DeckError(
          "担当タブの状態を確認できません。mdeck を確認してください。",
        );
      return t;
    };
    const tab = await ready();
    if (fresh && tab.state !== "idle") {
      await this.call("send", {
        tab: id,
        text: "/clear",
        wait: false,
        request_id: rid + "-clear",
      });
      for (let i = 0; i < 40; i++) {
        await delay(250);
        if ((await this.owned(bot, id)).state === "idle") break;
      }
      if ((await ready()).state !== "idle")
        throw new DeckError(
          "タブの初期化を確認できず、依頼を送りませんでした。",
        );
    }
    await ready();
    beforeSend();
    const r = await this.call("send", {
      tab: id,
      text: payload,
      wait: false,
      request_id: rid,
    });
    if (!Number.isInteger(r.expect_seq)) throw Error("受付番号がありません");
    return r.expect_seq as number;
  }
}
