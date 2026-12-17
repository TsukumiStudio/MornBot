import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { WebSocketServer } from "ws";
import { Runtime } from "./runtime";
import { relevant } from "./deck";
export const url = "http://127.0.0.1:47361/events";
export function webhook(rt: Runtime, port = 47361) {
  const server = createServer(
    { requestTimeout: 3000, headersTimeout: 3000 },
    (req, res) => {
      if (req.method !== "POST" || req.url !== "/events") {
        res.writeHead(404).end();
        return;
      }
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => {
        body += chunk;
        if (body.length > 256000) req.destroy();
      });
      req.on("end", () => {
        try {
          const e = JSON.parse(body);
          res.writeHead(200).end();
          if (
            relevant(e) &&
            typeof e.tab?.id === "string" &&
            (e.tab.owner == null || typeof e.tab.owner === "string")
          )
            void rt.event(e).catch(() => {});
        } catch {
          res.writeHead(400).end();
        }
      });
    },
  );
  server.on("error", () =>
    rt.s.add("MornBot", "【停止】通知ポートが使用中です。定期照会を続けます。"),
  );
  return server.listen(port, "127.0.0.1");
}
export function address() {
  for (const path of [
    "/usr/local/bin/tailscale",
    "/opt/homebrew/bin/tailscale",
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  ]) {
    try {
      const ip = execFileSync(path, ["ip", "-4"], {
        encoding: "utf8",
        timeout: 2500,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (
        /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(ip)
      )
        return ip;
    } catch {}
  }
}
export type Rpc = (
  method: string,
  b: string,
  arg: any,
  remote: boolean,
) => Promise<unknown>;
export async function listen(
  rpc: Rpc,
  approve: (code: string) => Promise<boolean>,
  host = address(),
  port = 47362,
) {
  if (!host) throw Error();
  const server = new WebSocketServer({
    host,
    port,
    maxPayload: 1550000,
    verifyClient: ({ origin }: { origin: string }) =>
      !origin ||
      [
        "null",
        "file://",
        "capacitor://localhost",
        "https://localhost",
      ].includes(origin),
  });
  await new Promise<void>((ok, fail) => {
    server.once("listening", ok);
    server.once("error", fail);
  });
  const approved = new Set<any>();
  let pending = false;
  server.on("connection", async (socket) => {
    socket.on("error", () => socket.terminate());
    if (pending || server.clients.size > 8) return socket.close();
    const code = String(randomInt(100000, 1000000));
    pending = true;
    socket.send(JSON.stringify({ code }));
    const timeout = setTimeout(() => socket.terminate(), 60000);
    const yes = await approve(code).catch(() => false);
    clearTimeout(timeout);
    pending = false;
    if (!yes || socket.readyState !== 1) return socket.close();
    approved.add(socket);
    socket.on("close", () => approved.delete(socket));
    socket.on("message", async (buf) => {
      let id;
      try {
        const req = JSON.parse(buf.toString());
        id = req.id;
        if (!Number.isInteger(id)) throw Error();
        const result = await rpc(req.method, req.bot, req.arg, true);
        socket.send(JSON.stringify({ id, result }));
      } catch {
        socket.send(JSON.stringify({ id, failed: true }));
      }
    });
    socket.send(JSON.stringify({ ready: true }));
  });
  return {
    host,
    port: (server.address() as { port: number }).port,
    changed() {
      for (const ws of approved) ws.send(JSON.stringify({ changed: true }));
    },
    close() {
      for (const ws of server.clients) ws.terminate();
      server.close();
    },
  };
}
