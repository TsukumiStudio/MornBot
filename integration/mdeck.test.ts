import { it, expect } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { once } from "node:events";
import { Deck, socketWire } from "../src/main/deck";
import { Runtime } from "../src/main/runtime";
import { Store } from "../src/main/store";
import { webhook } from "../src/main/network";

it.skipIf(
  process.platform !== "darwin" || !existsSync("/opt/homebrew/bin/mdeck"),
)(
  "隔離サーバーでタブ依頼から完了 Webhook まで往復",
  async () => {
    const root = mkdtempSync("/tmp/mornbot-");
    const sock = join(root, "test.sock");
    const call = socketWire(sock);
    const server = spawn("/opt/homebrew/bin/mdeck", ["server"], {
      cwd: root,
      stdio: "ignore",
      env: {
        HOME: root,
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        MDECK_SOCK: sock,
        SHELL: "/bin/sh",
        TERM: "xterm-256color",
      },
    });
    const db = new Store(":memory:");
    const rt = new Runtime(db, root, new Deck(call));
    const listener = webhook(rt, 0);
    try {
      await once(listener, "listening");
      await expect.poll(() => existsSync(sock), { timeout: 5000 }).toBe(true);
      const owner = "MornBot";
      const { tab } = await call("open_tab", {
        cwd: root,
        owner,
        name: owner,
        run: "exec /usr/bin/tee >/dev/null",
        wait: false,
      });
      const hook = (event: string) =>
        call("hook", {
          agent: "claude",
          tab: tab.id,
          payload: {
            hook_event_name: event,
            session_id: "isolated",
            last_assistant_message: "検証完了",
          },
        });
      await hook("SessionStart");
      const { port } = listener.address() as { port: number };
      await call("add_webhook", {
        owner,
        url: "http://127.0.0.1:" + port + "/events",
      });
      await rt.act(owner, { kind: "bindTab", tab: tab.id, version: "" });
      const t = await rt.deck.owned(owner);
      expect(t.state).toBe("idle");
      await rt.act(owner, {
        kind: "dispatch",
        tab: tab.id,
        text: "接続を確認",
      });
      expect(db.one("select seq from jobs")?.seq).toBe(1);
      await expect(
        call("send", { tab: tab.id, text: "割り込み", wait: false }),
      ).rejects.toThrow("作業中");
      await hook("Stop");
      await expect
        .poll(() => db.history(owner).at(-1)?.text, { timeout: 5000 })
        .toBe("【完了】検証完了");
      expect(db.one("select count(*) n from jobs").n).toBe(0);
      rt.enabled = true;
      await rt.tool(
        owner,
        {
          name: "mdeck_send",
          args: { text: "配色を調整", fresh: true },
        },
        0,
      );
      const card = db.one("SELECT id FROM cards WHERE answer IS NULL");
      await rt.act(owner, { kind: "answer", id: card.id, n: 0 });
      expect(db.one("SELECT tab, seq FROM jobs")).toMatchObject({
        tab: tab.id,
        seq: 2,
      });
      await hook("Stop");
      await expect.poll(() => db.one("SELECT count(*) n FROM jobs").n).toBe(0);
      const { inputs } = await call("list_inputs", { tab: tab.id });
      expect(
        inputs
          .filter((x: { kind: string }) => x.kind === "send")
          .map((x: { text: string }) => x.text),
      ).toEqual([
        expect.stringContaining("接続を確認"),
        expect.stringContaining("配色を調整"),
      ]);
      expect(db.totals(owner).calls).toBe(0);
    } finally {
      listener.close();
      server.kill("SIGTERM");
      if (server.exitCode === null && server.signalCode === null)
        await Promise.race([
          once(server, "exit"),
          new Promise((resolve) => setTimeout(resolve, 800)),
        ]);
      if (server.exitCode === null && server.signalCode === null)
        server.kill("SIGKILL");
      db.db.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
  15000,
);
