import { app, BrowserWindow, ipcMain, dialog } from "electron";
import { DatabaseSync } from "node:sqlite";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { GoogleGenAI } from "@google/genai";
import { mask, cost, allowed } from "./policy";
import type { Message } from "../api";
const model = "gemini-3.5-flash-lite";
function key() {
  try {
    return readFileSync(
      join(app.getPath("home"), ".mornAI", "gemini-api-key"),
      "utf8",
    ).trim();
  } catch {
    return "";
  }
}
async function tabs(): Promise<string[] | null> {
  try {
    const { stdout } = await promisify(execFile)(
      process.platform === "darwin" ? "/opt/homebrew/bin/mdeck" : "mdeck",
      ["api", '{"cmd":"list_tabs"}'],
      { timeout: 3000 },
    );
    return JSON.parse(stdout).tabs.map((t: { owner: string }) => t.owner);
  } catch {
    return null;
  }
}
if (!app.requestSingleInstanceLock()) app.quit();
else
  app.whenReady().then(() => {
    app.setName("MornBot");
    const db = new DatabaseSync(join(app.getPath("userData"), "morn.sqlite"));
    db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS bots(name TEXT PRIMARY KEY);
 INSERT OR IGNORE INTO bots VALUES ('MornBot');
 CREATE TABLE IF NOT EXISTS messages(bot TEXT,role TEXT,text TEXT,time INTEGER);
 CREATE TABLE IF NOT EXISTS usage(bot TEXT,time INTEGER,model TEXT,input INTEGER,output INTEGER,amount INTEGER);`);
    const history = (bot: string) =>
      db
        .prepare(
          "SELECT role,text,time FROM messages WHERE bot=? ORDER BY rowid DESC LIMIT 100",
        )
        .all(bot)
        .reverse() as unknown as Message[];
    function totals(bot: string) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      return db
        .prepare(
          "SELECT coalesce(sum(amount),0) month,count(*) calls,coalesce(sum(amount) filter(where time>=?),0) day,count(*) filter(where time>=?) daily,count(*) filter(where time>=? and bot=?) recent FROM usage WHERE time>=?",
        )
        .get(
          +today,
          +today,
          Date.now() - 60000,
          bot,
          today.setDate(1),
        ) as Record<string, number>;
    }
    ipcMain.handle("load", async (_, bot: string, owners = false) => {
      const list = await tabs();
      if (owners)
        for (const name of list ?? [])
          if (
            typeof name === "string" &&
            name.trim() &&
            name.length <= 64 &&
            mask(name) === name
          )
            db.prepare("INSERT OR IGNORE INTO bots VALUES (?)").run(name);
      return {
        bots: db
          .prepare("SELECT name FROM bots ORDER BY rowid")
          .all()
          .map((r) => r.name),
        messages: history(bot),
        tabs: list?.length ?? null,
        key: !!key(),
        ...totals(bot),
      };
    });
    let busy = false,
      consent = false;
    ipcMain.handle("send", async (_, bot: string, raw: string) => {
      if (
        busy ||
        typeof raw !== "string" ||
        !raw.trim() ||
        raw.length > 4000 ||
        !db.prepare("SELECT 1 FROM bots WHERE name=?").get(bot)
      )
        return "送信できません。入力と送信状態を確認してください。";
      const apiKey = key();
      if (!apiKey) return "Gemini API キーがありません";
      busy = true;
      try {
        if (!consent) {
          const result = await dialog.showMessageBox({
            type: "question",
            message: "有料の Gemini API を使いますか？",
            detail:
              "この起動中、送信する本文と同じチャットの直近の履歴を Google に送ります。月の上限は全 bot 合計で70ドルです。",
            buttons: ["キャンセル", "有料 API を使う"],
            defaultId: 0,
            cancelId: 0,
          });
          if (result.response !== 1) return "送信を取り消しました";
          consent = true;
        }
        const text = mask(raw.replaceAll(apiKey, "[非表示]"));
        const contents = [{ role: "user", parts: [{ text }] }];
        let size = Buffer.byteLength(text);
        if (size > 7000) return "本文を短くしてください";
        for (const msg of history(bot).reverse().slice(0, 12)) {
          size += Buffer.byteLength(msg.text) + 32;
          if (size > 7000) break;
          contents.unshift({ role: msg.role, parts: [{ text: msg.text }] });
        }
        if (contents[0].role === "model") contents.shift();
        const { day, month, daily, calls, recent } = totals(bot);
        if (!allowed(day, month, daily, calls, recent))
          return "利用上限に達したため送信を停止しました";
        const now = Date.now();
        const id = db
          .prepare("INSERT INTO usage VALUES(?,?,?,NULL,NULL,6000)")
          .run(bot, now, model).lastInsertRowid;
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { timeout: 45000, retryOptions: { attempts: 1 } },
        });
        const res = await ai.models.generateContent({
          model,
          contents,
          config: {
            maxOutputTokens: 1024,
            systemInstruction:
              "あなたはMornBotの受付です。日本語で短く応答し、依頼内容を整理してください。操作権限はありません。実行したと偽らないでください。",
          },
        });
        const u = res.usageMetadata;
        if (u?.totalTokenCount && u.promptTokenCount) {
          const output = Math.max(0, u.totalTokenCount - u.promptTokenCount);
          db.prepare(
            "UPDATE usage SET input=?,output=?,amount=? WHERE rowid=?",
          ).run(
            u.promptTokenCount,
            output,
            cost(u.promptTokenCount, output),
            id,
          );
        }
        if (!res.text) return "応答が空です";
        const save = db.prepare("INSERT INTO messages VALUES(?,?,?,?)");
        db.exec("BEGIN");
        try {
          save.run(bot, "user", text, now);
          save.run(
            bot,
            "model",
            mask(res.text.replaceAll(apiKey, "[非表示]")),
            Date.now(),
          );
          db.exec("COMMIT");
        } catch {
          db.exec("ROLLBACK");
          return "履歴を保存できませんでした";
        }
        return "";
      } catch {
        return "応答を取得できませんでした。料金が不明な場合は予約額を残します。";
      } finally {
        busy = false;
      }
    });
    const win = new BrowserWindow({
      width: 1100,
      height: 740,
      minWidth: 740,
      minHeight: 520,
      title: "MornBot",
      webPreferences: {
        preload: join(import.meta.dirname, "../preload/index.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    if (process.env.ELECTRON_RENDERER_URL)
      win.loadURL(process.env.ELECTRON_RENDERER_URL);
    else win.loadFile(join(import.meta.dirname, "../renderer/index.html"));
  });
app.on("window-all-closed", () => app.quit());
