import { ref } from "vue";
import { Capacitor } from "@capacitor/core";
import { NativeBiometric } from "@capgo/capacitor-native-biometric";
import type { Api, Snapshot } from "../api";
export const mobile = Capacitor.isNativePlatform();
export const clientOnly = !window.morn || window.morn.clientOnly === true;
export const client = ref(clientOnly || localStorage.remote === "1");
export const connected = ref(!client.value);
export const code = ref(""),
  locked = ref(mobile),
  offline = ref(false);
export const host = ref(localStorage.host ?? "");
let socket: WebSocket | undefined,
  seq = 0;
const waiting = new Map<number, (v: any) => void>();
let refresh = () => {};
export async function unlock() {
  try {
    const result = await NativeBiometric.isAvailable({ useFallback: cached() });
    if (result.isAvailable)
      await NativeBiometric.verifyIdentity({
        reason: "MornBot を開く",
        useFallback: true,
      });
    locked.value = false;
  } catch {
    locked.value = true;
  }
}
export function connect() {
  if (
    !/^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(
      host.value,
    )
  ) {
    code.value = "Tailscale の IPv4 を入力してください";
    return;
  }
  socket?.close();
  code.value = "接続中";
  const ws = (socket = new WebSocket("ws://" + host.value + ":47362"));
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.code) code.value = "Mac と番号を照合　" + m.code;
    if (m.ready) {
      localStorage.host = host.value;
      offline.value = false;
      connected.value = true;
      code.value = "";
      refresh();
    }
    if (m.changed) refresh();
    if (m.id) waiting.get(m.id)?.(m);
  };
  ws.onclose = () => {
    if (socket !== ws) return;
    connected.value = false;
    code.value = "切断されました";
    for (const done of waiting.values()) done({ failed: true });
  };
}
function rpc(method: string, bot: string, arg: any): Promise<any> {
  return new Promise((resolve, reject) => {
    if (socket?.readyState !== 1) return reject();
    const id = ++seq;
    const timeout = setTimeout(
      () => waiting.get(id)?.({ failed: true }),
      120000,
    );
    waiting.set(id, (m) => {
      waiting.delete(id);
      clearTimeout(timeout);
      m.failed ? reject() : resolve(m.result);
    });
    socket.send(JSON.stringify({ method, bot, id, arg }));
  });
}
export const api: Api = client.value
  ? {
      changed(fn) {
        refresh = fn;
      },
      async load(b) {
        const name = "snapshot:" + host.value + ":" + b;
        if (offline.value)
          return (
            JSON.parse(localStorage.getItem(name) ?? "null") ?? {
              ...JSON.parse(
                localStorage.getItem("snapshot:" + host.value + ":MornBot") ??
                  "{}",
              ),
              messages: [],
              cards: [],
            }
          );
        const result: Snapshot = await rpc("load", b, null);
        try {
          localStorage.setItem(
            name,
            JSON.stringify({ ...result, messages: result.messages.slice(-30) }),
          );
        } catch {}
        return result;
      },
      act: (b, a) => rpc("act", b, a),
    }
  : window.morn;
export function switchMode() {
  localStorage.remote = client.value ? "0" : "1";
  location.reload();
}
export function cached() {
  return !!localStorage.getItem("snapshot:" + host.value + ":MornBot");
}
