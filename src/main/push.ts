import { connect } from "node:http2";
import { sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
const config = join(homedir(), ".mornAI", "mornbot-apns.json");
const devices = join(homedir(), ".mornAI", "mornbot-devices.json");
function tokens(): string[] {
  try {
    return JSON.parse(readFileSync(devices, "utf8"));
  } catch {
    return [];
  }
}
export function register(token: string) {
  if (!/^[a-f0-9]{64,200}$/i.test(token)) throw Error();
  readFileSync(config);
  writeFileSync(
    devices,
    JSON.stringify([...new Set([...tokens(), token])].slice(-10)),
    { mode: 0o600 },
  );
}
const encode = (obj: unknown) =>
  Buffer.from(JSON.stringify(obj)).toString("base64url");
export function push(count: number) {
  try {
    const list = tokens();
    if (!list.length) return;
    const { teamId, keyId, privateKey, production } = JSON.parse(
      readFileSync(config, "utf8"),
    );
    const header =
      encode({ alg: "ES256", kid: keyId }) +
      "." +
      encode({ iss: teamId, iat: Math.floor(Date.now() / 1000) });
    const jwt =
      header +
      "." +
      sign("sha256", Buffer.from(header), {
        key: privateKey,
        dsaEncoding: "ieee-p1363",
      }).toString("base64url");
    const client = connect(
      production
        ? "https://api.push.apple.com"
        : "https://api.sandbox.push.apple.com",
    );
    client.on("error", () => client.destroy());
    client.setTimeout(8000, () => client.destroy());
    for (const token of list) {
      const req = client.request({
        ":method": "POST",
        ":path": "/3/device/" + token,
        authorization: "bearer " + jwt,
        "apns-topic": "com.tsukumistudio.mornbot",
        "apns-push-type": "alert",
      });
      req.on("error", () => {});
      req.resume();
      req.end(
        JSON.stringify({
          aps: {
            alert: "MornBot に新しいお知らせがあります",
            badge: count,
            sound: "default",
          },
        }),
      );
    }
    client.close();
  } catch {}
}
