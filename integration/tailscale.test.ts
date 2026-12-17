import { it, expect } from "vitest";
import { once } from "node:events";
import { WebSocket } from "ws";
import { address, listen } from "../src/main/network";
import { Store } from "../src/main/store";
import { Runtime } from "../src/main/runtime";
import { Deck } from "../src/main/deck";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

it.skipIf(process.env.MORNBOT_TAILSCALE_TEST !== "1")(
  "Tailscale 上で承認済み端末だけに履歴を配信",
  async () => {
    const host = address();
    if (!host) throw Error("Tailscale 未接続");
    const root = mkdtempSync(join(tmpdir(), "morn-net-"));
    const db = new Store(":memory:");
    const rt = new Runtime(db, root, new Deck(async () => ({ tabs: [] })));
    db.add("MornBot", "接続試験");
    let approve: (value: string) => void = () => {};
    const seen = new Promise<string>((resolve) => {
      approve = resolve;
    });
    const server = await listen(
      async (method, bot) => {
        if (method !== "load" || bot !== "MornBot") throw Error();
        return rt.load(bot);
      },
      async (code) => code === (await seen),
      host,
      0,
    );
    try {
      const ws = new WebSocket("ws://" + host + ":" + server.port, {
        origin: "capacitor://localhost",
      });
      const closed = once(ws, "close");
      const replies: string[] = [];
      ws.on("message", (buf) => {
        const m = JSON.parse(buf.toString());
        if (m.code) approve(m.code);
        if (m.ready)
          ws.send(JSON.stringify({ id: 1, method: "load", bot: "MornBot" }));
        if (m.result) {
          replies.push(m.result.messages[0].text);
          ws.close();
        }
      });
      await closed;
      expect(replies).toEqual(["接続試験"]);
    } finally {
      server.close();
      db.db.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);
