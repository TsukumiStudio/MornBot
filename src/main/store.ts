import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { mask } from "./policy";
import type { Message } from "../api";
export class Store {
  db: DatabaseSync;
  constructor(
    path: string,
    public notify: (bot: string, alert?: boolean) => void = () => {},
  ) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS bots(name TEXT PRIMARY KEY);
 INSERT OR IGNORE INTO bots VALUES ('MornBot');
 CREATE TABLE IF NOT EXISTS messages(bot TEXT,role TEXT,text TEXT,time INTEGER);
 CREATE TABLE IF NOT EXISTS usage(bot TEXT,time INTEGER,model TEXT,input INTEGER,output INTEGER,amount INTEGER);
 CREATE INDEX IF NOT EXISTS history ON messages(bot,time);
 CREATE INDEX IF NOT EXISTS meter ON usage(time);
 CREATE TABLE IF NOT EXISTS jobs(bot TEXT PRIMARY KEY,tab TEXT,rid TEXT,seq INTEGER,state TEXT);
 CREATE TABLE IF NOT EXISTS cards(id INTEGER PRIMARY KEY,bot TEXT,kind TEXT,prompt TEXT,options TEXT,data TEXT,answer TEXT);
 CREATE TABLE IF NOT EXISTS routines(id INTEGER PRIMARY KEY,bot TEXT,cron TEXT,prompt TEXT,paused INTEGER DEFAULT 0,stamp TEXT DEFAULT '',since INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS inbox(id INTEGER PRIMARY KEY,bot TEXT,text TEXT,depth INTEGER,priority INTEGER);
 CREATE TABLE IF NOT EXISTS batches(name TEXT PRIMARY KEY,bot TEXT,meter INTEGER,model TEXT);
 CREATE TABLE IF NOT EXISTS bindings(bot TEXT PRIMARY KEY,tab TEXT UNIQUE NOT NULL,owner TEXT NOT NULL,name TEXT NOT NULL);
 INSERT OR IGNORE INTO bindings SELECT bot,tab,bot,bot FROM jobs WHERE tab IS NOT NULL;
 CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY,value TEXT);`);
    if (
      !this.one(
        "SELECT 1 FROM pragma_table_info('cards') WHERE name='messageId'",
      )
    )
      this.db.exec("ALTER TABLE cards ADD COLUMN messageId INTEGER");
  }
  run(q: string, ...a: SQLInputValue[]) {
    return this.db.prepare(q).run(...a);
  }
  rows(q: string, ...a: SQLInputValue[]): any[] {
    return this.db.prepare(q).all(...a);
  }
  one(q: string, ...a: SQLInputValue[]) {
    return this.rows(q, ...a)[0];
  }
  get(k: string): string {
    return this.one("SELECT value FROM kv WHERE key=?", k)?.value ?? "";
  }
  set(k: string, v: string) {
    this.run("INSERT OR REPLACE INTO kv VALUES(?,?)", k, v);
  }
  binding(
    bot: string,
  ): { tab: string; owner: string; name: string } | undefined {
    return this.one("SELECT tab,owner,name FROM bindings WHERE bot=?", bot);
  }
  bots(): string[] {
    return this.rows("SELECT name FROM bots ORDER BY rowid").map((r) => r.name);
  }
  history(b: string, n = 100): Message[] {
    return this.rows(
      "SELECT rowid AS id,role,text,time FROM messages WHERE bot=? ORDER BY rowid DESC LIMIT ?",
      b,
      n,
    ).reverse();
  }
  private insertMessage(b: string, text: string, role: string) {
    return this.run(
      "INSERT INTO messages VALUES(?,?,?,?)",
      b,
      role,
      mask(text).slice(0, 32000),
      Date.now(),
    ).lastInsertRowid;
  }
  add(b: string, text: string, role = "model") {
    this.insertMessage(b, text, role);
    this.notify(b, role === "model" && /^【(完了|質問|停止)】/.test(text));
  }
  ask(
    b: string,
    kind: string,
    prompt: string,
    options: string[],
    data: unknown = {},
  ) {
    const serialized = JSON.stringify(data);
    if (
      this.one(
        "SELECT id FROM cards WHERE bot=? AND kind=? AND data=? AND prompt=? AND answer IS NULL",
        b,
        kind,
        serialized,
        mask(prompt),
      )
    )
      return;
    this.db.exec("BEGIN");
    try {
      const messageId = this.insertMessage(b, prompt, "model");
      this.run(
        "INSERT INTO cards(bot,kind,prompt,options,data,messageId) VALUES(?,?,?,?,?,?)",
        b,
        kind,
        mask(prompt),
        JSON.stringify(options.map(mask)),
        serialized,
        messageId,
      );
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
    this.notify(b, true);
  }
  totals(b: string) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const day = +today,
      month = today.setDate(1);
    const usage = this.rows(
      "SELECT bot,model,sum(amount) month,coalesce(sum(amount) filter(where time>=?),0) day,coalesce(sum(input+output),0) tokens FROM usage WHERE time>=? GROUP BY bot,model",
      day,
      month,
    );
    return {
      ...this.one(
        "SELECT coalesce(sum(amount),0) month,count(*) calls,coalesce(sum(amount) filter(where time>=?),0) day,count(*) filter(where time>=?) daily FROM usage WHERE time>=?",
        day,
        day,
        month,
      ),
      recent: this.one(
        "SELECT count(*) n FROM usage WHERE time>=? AND bot=?",
        Date.now() - 60000,
        b,
      ).n,
      usage,
    };
  }
}
