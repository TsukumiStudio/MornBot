import { it, expect, vi } from "vitest";
import { once } from "node:events";
import { WebSocket } from "ws";
import { listen, webhook } from "./network";
import type { Runtime } from "./runtime";
it("受付対象外の HTTP 通知は200で破棄", async () => {
  const event = vi.fn().mockResolvedValue(undefined);
  const server = webhook({ event } as unknown as Runtime, 0);
  try {
    await once(server, "listening");
    const addr = server.address() as { port: number };
    for (const type of ["test", "server_started", "auto_yes", "choices"]) {
      const res = await fetch("http://127.0.0.1:" + addr.port + "/events", {
        method: "POST",
        body: JSON.stringify({ event: type, tab: { id: "id", owner: "bot" } }),
      });
      expect(res.status).toBe(200);
    }
    expect(event).toHaveBeenCalledTimes(1);
  } finally {
    server.close();
  }
});
it("未承認の端末には履歴を渡さず、承認後のみ通信", async () => {
  const rpc = vi.fn().mockResolvedValue({ bots: ["A"] });
  for (const allowed of [false, true]) {
    const server = await listen(rpc, async () => allowed, "127.0.0.1", 0);
    const socket = new WebSocket("ws://127.0.0.1:" + server.port, {
      origin: "capacitor://localhost",
    });
    const result: any[] = [];
    try {
      const closed = once(socket, "close");
      socket.on("message", (buf) => {
        const data = JSON.parse(buf.toString());
        if (data.ready)
          socket.send(JSON.stringify({ id: 1, method: "load", bot: "A" }));
        if (data.result) {
          result.push(data.result);
          socket.close();
        }
      });
      await closed;
      expect(result.length).toBe(allowed ? 1 : 0);
    } finally {
      server.close();
    }
  }
  expect(rpc).toHaveBeenCalledTimes(1);
});
